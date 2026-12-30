import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import WebSocket from 'ws';
import { z } from 'zod';
import {
  OAUTH_SESSION_COOKIE,
  OAUTH_STATE_COOKIE,
  appendSetCookie,
  clearCookie,
  createStateToken,
  generatePkcePair,
  getCanonicalAppUrl,
  isOriginAllowedForCookieMutation,
  isSecureRequest,
  parseCookies,
  renderOAuthCallbackHtml,
  safeEqualStrings,
  serializeCookie,
  validateExternalHttpsUrl,
  verifyStateToken,
} from '../services/oauthHelpers.ts';
import { generateId, hashPassword, signToken, verifyToken } from '../services/crypto.ts';
import { store } from '../services/store.ts';

export const ssoRouter = Router();

export type SsoProviderId = 'trade_deriv_oidc' | 'deriv_oauth';

interface VerifiedExternalIdentity {
  provider: SsoProviderId;
  externalUserId: string;
  email: string;
  fullName: string;
}

const DEFAULT_DERIV_APP_ID = '1089';
const DEFAULT_DERIV_WS_URL = 'wss://ws.derivws.com/websockets/v3';
const SESSION_TTL_SECONDS = 60 * 60 * 24;

function getDerivAppId(): string {
  const raw = process.env.DERIV_APP_ID?.trim();
  if (raw && /^[0-9]+$/.test(raw)) return raw;
  return DEFAULT_DERIV_APP_ID;
}

function getDerivWsUrl(): string {
  const configured = process.env.DERIV_WS_URL?.trim();
  if (configured && /^wss:\/\//i.test(configured)) {
    return `${configured}${configured.includes('?') ? '&' : '?'}app_id=${encodeURIComponent(getDerivAppId())}`;
  }
  return `${DEFAULT_DERIV_WS_URL}?app_id=${encodeURIComponent(getDerivAppId())}`;
}

export function getOidcConfig() {
  const authorizeUrl = validateExternalHttpsUrl(process.env.TRADE_DERIV_OAUTH_AUTHORIZE_URL);
  const tokenUrl = validateExternalHttpsUrl(process.env.TRADE_DERIV_OAUTH_TOKEN_URL);
  const userInfoUrl = validateExternalHttpsUrl(process.env.TRADE_DERIV_OAUTH_USERINFO_URL);
  const clientId = process.env.TRADE_DERIV_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.TRADE_DERIV_CLIENT_SECRET?.trim() || '';
  const scopes = process.env.TRADE_DERIV_SCOPES?.trim() || 'openid email profile';
  const configured = Boolean(authorizeUrl && tokenUrl && userInfoUrl && clientId);
  return { configured, authorizeUrl, tokenUrl, userInfoUrl, clientId, clientSecret, scopes };
}

export function getDefaultSsoProvider(requested?: string): SsoProviderId {
  const oidc = getOidcConfig();
  if (requested === 'trade_deriv_oidc' && oidc.configured) return 'trade_deriv_oidc';
  if (requested === 'deriv_oauth') return 'deriv_oauth';
  if (oidc.configured) return 'trade_deriv_oidc';
  return 'deriv_oauth';
}

function buildRedirectUri(): string | null {
  const appUrl = getCanonicalAppUrl();
  if (!appUrl) return null;
  return `${appUrl}/auth/callback`;
}

function sanitizeUser(user: any) {
  const { passwordHash: _ph, ...safe } = user;
  return safe;
}

/**
 * Identity-ONLY verification against Deriv WebSocket API.
 * Strictly reads ONLY user_id, email, and fullname from the authorize response,
 * then IMMEDIATELY closes the socket and discards the token.
 * NEVER reads balances, statements, transactions, or executes trades.
 */
async function verifyDerivIdentityOnly(derivToken: string): Promise<VerifiedExternalIdentity> {
  const trimmed = derivToken.trim();
  if (!trimmed || trimmed.length < 8 || trimmed.length > 512) {
    throw new Error('Invalid Deriv authorization token format.');
  }

  return new Promise<VerifiedExternalIdentity>((resolve, reject) => {
    let settled = false;
    let ws: WebSocket | null = null;
    const finish = (err: Error | null, identity?: VerifiedExternalIdentity) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
      if (err || !identity) {
        reject(err ?? new Error('Unable to verify identity with Deriv.'));
      } else {
        resolve(identity);
      }
    };

    const timer = setTimeout(() => finish(new Error('Deriv identity verification timed out.')), 7000);

    try {
      ws = new WebSocket(getDerivWsUrl());
      ws.on('open', () => {
        ws?.send(JSON.stringify({ authorize: trimmed }));
      });
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            msg_type?: string;
            error?: { message?: string };
            authorize?: {
              user_id?: number | string;
              email?: string;
              fullname?: string;
              loginid?: string;
            };
          };
          if (msg.error) {
            finish(new Error('Deriv rejected the identity verification token.'));
            return;
          }
          if (msg.msg_type === 'authorize' && msg.authorize) {
            const rawUserId = msg.authorize.user_id ?? msg.authorize.loginid;
            const externalUserId = rawUserId !== undefined ? String(rawUserId).trim() : '';
            const email = (msg.authorize.email || '').trim().toLowerCase();
            if (!externalUserId || !email) {
              finish(new Error('Deriv did not return required identity fields (user_id, email).'));
              return;
            }
            const fullName =
              (msg.authorize.fullname || '').trim() ||
              email.split('@')[0] ||
              `Deriv Trader ${externalUserId}`;

            // Token is deliberately discarded immediately; never returned, cached, or stored.
            finish(null, {
              provider: 'deriv_oauth',
              externalUserId,
              email,
              fullName,
            });
          }
        } catch {
          finish(new Error('Invalid identity response from Deriv.'));
        }
      });
      ws.on('error', () => finish(new Error('Failed to reach Deriv identity service.')));
      ws.on('close', () => {
        if (!settled) finish(new Error('Deriv identity connection closed unexpectedly.'));
      });
    } catch {
      finish(new Error('Could not open Deriv identity connection.'));
    }
  });
}

async function exchangeOidcCodeForIdentity(params: {
  code: string;
  redirectUri: string;
  codeVerifier?: string;
}): Promise<VerifiedExternalIdentity> {
  const cfg = getOidcConfig();
  if (!cfg.configured || !cfg.tokenUrl || !cfg.userInfoUrl) {
    throw new Error('TRADE DERIV OIDC provider is not configured.');
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: cfg.clientId,
  });
  if (cfg.clientSecret) form.set('client_secret', cfg.clientSecret);
  if (params.codeVerifier) form.set('code_verifier', params.codeVerifier);

  const tokenRes = await fetch(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
  });
  if (!tokenRes.ok) {
    throw new Error('TRADE DERIV authorization code exchange failed.');
  }
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token || typeof tokenJson.access_token !== 'string') {
    throw new Error('TRADE DERIV token endpoint did not return an access token.');
  }

  const infoRes = await fetch(cfg.userInfoUrl, {
    headers: {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: 'application/json',
    },
  });
  if (!infoRes.ok) {
    throw new Error('Failed to fetch user identity from TRADE DERIV.');
  }
  const profile = (await infoRes.json()) as {
    sub?: string | number;
    id?: string | number;
    email?: string;
    name?: string;
    fullName?: string;
    preferred_username?: string;
  };
  const externalUserId = String(profile.sub ?? profile.id ?? '').trim();
  const email = String(profile.email ?? '').trim().toLowerCase();
  if (!externalUserId || !email) {
    throw new Error('TRADE DERIV identity profile missing required sub/email fields.');
  }
  const fullName =
    String(profile.name ?? profile.fullName ?? profile.preferred_username ?? '').trim() ||
    email.split('@')[0] ||
    'TRADE DERIV Trader';

  return {
    provider: 'trade_deriv_oidc',
    externalUserId,
    email,
    fullName,
  };
}

/**
 * Verifies a signed HS256 JWT assertion for backend-to-backend / direct TRADE DERIV SSO handoff.
 * Unsigned tokens are always rejected.
 */
function verifySignedSsoAssertion(jwtToken: string): VerifiedExternalIdentity | null {
  const secret = process.env.TRADE_DERIV_SSO_JWT_SECRET?.trim();
  if (!secret || secret.length < 16) return null;

  const expectedIssuer = process.env.TRADE_DERIV_SSO_ISSUER?.trim() || undefined;
  const expectedAudience = process.env.TRADE_DERIV_SSO_AUDIENCE?.trim() || undefined;

  const parts = jwtToken.trim().split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
    };
    if (header.alg !== 'HS256') return null;

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${headerB64}.${bodyB64}`)
      .digest('base64url');
    if (!safeEqualStrings(sigB64, expectedSig)) return null;

    const claims = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as {
      sub?: string;
      email?: string;
      name?: string;
      iss?: string;
      aud?: string | string[];
      exp?: number;
      nbf?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (!claims.exp || claims.exp < nowSec) return null;
    if (claims.nbf && claims.nbf > nowSec + 30) return null;
    if (expectedIssuer && claims.iss !== expectedIssuer) return null;
    if (expectedAudience) {
      const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (!auds.includes(expectedAudience)) return null;
    }
    const externalUserId = String(claims.sub ?? '').trim();
    const email = String(claims.email ?? '').trim().toLowerCase();
    if (!externalUserId || !email) return null;

    return {
      provider: 'trade_deriv_oidc',
      externalUserId,
      email,
      fullName: String(claims.name ?? '').trim() || email.split('@')[0] || 'TRADE DERIV Trader',
    };
  } catch {
    return null;
  }
}

export async function provisionSsoUserAndSession(params: {
  identity: VerifiedExternalIdentity;
  ipAddress: string | null;
  userAgent: string | null;
}) {
  const { identity } = params;
  const now = new Date().toISOString();

  // 1. Lookup strictly by (provider, externalUserId) first
  let user = await store.getUserByExternalIdentity(identity.provider, identity.externalUserId);

  // 2. Link existing email account safely if not yet linked to another external identity
  if (!user) {
    const byEmail = await store.getUserByEmail(identity.email);
    if (byEmail) {
      if (
        byEmail.externalUserId &&
        byEmail.authProvider === identity.provider &&
        byEmail.externalUserId !== identity.externalUserId
      ) {
        throw new Error('This email address is already linked to a different external identity.');
      }
      user =
        (await store.updateUser(byEmail.id, {
          authProvider: identity.provider,
          externalUserId: identity.externalUserId,
          externalEmail: identity.email,
          ssoLinkedAt: now,
        })) ?? byEmail;
    }
  }

  // 3. Auto-provision brand new METAT5 user if allowed
  if (!user) {
    const adminSettings = await store.getAdminSettings();
    if (!adminSettings.allowNewRegistrations) {
      throw new Error('New registrations are currently disabled by the administrator.');
    }
    // Generate unusable high-entropy random password hash for SSO-only accounts
    const randomPass = crypto.randomBytes(48).toString('base64url');
    user = await store.createUser({
      email: identity.email,
      fullName: identity.fullName,
      passwordHash: hashPassword(randomPass),
      roleName: 'trader',
      status: 'active',
      authProvider: identity.provider,
      externalUserId: identity.externalUserId,
      externalEmail: identity.email,
      ssoLinkedAt: now,
    });
    await store.createNotification({
      userId: user.id,
      title: 'Welcome to METAT5 Paper Trading',
      body: 'Your TRADE DERIV identity is verified. An independent virtual paper-trading account has been provisioned using live Deriv market prices. No real-money trades or balances are accessed.',
      category: 'system',
    });
  }

  if (user.status !== 'active') {
    throw new Error(`Your account is ${user.status}. Contact support.`);
  }

  // 4. Always guarantee an isolated virtual paper-trading account ($10,000 default, configurable)
  const virtualAccount = await store.ensureVirtualPaperAccountForUser(user.id, user.fullName);

  // 5. Create independent server-side METAT5 session (zero Deriv token storage)
  const jti = generateId();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  await store.createSession({
    userId: user.id,
    tokenJti: jti,
    isAdminSession: false,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    expiresAt,
  });

  await store.updateUser(user.id, { lastLoginAt: now, lastActivityAt: now });
  await store.recordLoginActivity({
    userId: user.id,
    email: user.email,
    eventType: `sso:${identity.provider}`,
    success: true,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    failureReason: null,
  });
  await store.createJournalLog({
    userId: user.id,
    accountId: virtualAccount.id,
    source: 'SSO',
    level: 'info',
    message: `Verified ${identity.provider} identity for ${user.email}; virtual paper account #${virtualAccount.accountNumber} ready ($${virtualAccount.balance.toFixed(2)}).`,
  });

  const token = signToken(
    {
      sub: user.id,
      email: user.email,
      role: user.roleName,
      jti,
      isAdmin: false,
    },
    SESSION_TTL_SECONDS
  );

  return { token, user, virtualAccount };
}

function buildProviderAuthorizeUrl(params: {
  provider: SsoProviderId;
  state: string;
  pkceChallenge?: string;
}): string {
  if (params.provider === 'trade_deriv_oidc') {
    const cfg = getOidcConfig();
    if (!cfg.configured || !cfg.authorizeUrl) {
      throw new Error('TRADE DERIV OIDC provider is not configured.');
    }
    const redirectUri = buildRedirectUri();
    if (!redirectUri) {
      throw new Error('APP_URL must be configured before initiating OIDC sign-in.');
    }
    const url = new URL(cfg.authorizeUrl);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', cfg.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', cfg.scopes);
    url.searchParams.set('state', params.state);
    if (params.pkceChallenge) {
      url.searchParams.set('code_challenge', params.pkceChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
    }
    return url.toString();
  }

  // Deriv Official OAuth 2.0 (identity verification ONLY; token is discarded on callback)
  const url = new URL('https://oauth.deriv.com/oauth2/authorize');
  url.searchParams.set('app_id', getDerivAppId());
  url.searchParams.set('l', 'EN');
  url.searchParams.set('brand', 'deriv');
  url.searchParams.set('state', params.state);
  return url.toString();
}

// Public SSO capability metadata (no secrets exposed)
ssoRouter.get('/status', async (_req, res) => {
  const oidc = getOidcConfig();
  const paperConfig = await store.getPaperTradingConfig();
  res.json({
    enabled: true,
    defaultProvider: getDefaultSsoProvider(),
    providers: [
      { id: 'deriv_oauth', label: 'Deriv OAuth (Identity Only)', configured: true },
      { id: 'trade_deriv_oidc', label: 'TRADE DERIV OIDC / OAuth 2.0', configured: oidc.configured },
    ],
    jwtAssertionConfigured: Boolean(
      process.env.TRADE_DERIV_SSO_JWT_SECRET?.trim() &&
        process.env.TRADE_DERIV_SSO_JWT_SECRET.trim().length >= 16
    ),
    defaultVirtualCapital: paperConfig.defaultVirtualCapital,
    realTradingEnabled: false,
    realBalanceAccessEnabled: false,
    callbackPath: '/auth/callback',
  });
});

// Returns authorization URL and binds browser-specific state cookie
ssoRouter.get('/url', (req: Request, res: Response) => {
  try {
    const requested = typeof req.query.provider === 'string' ? req.query.provider : undefined;
    const provider = getDefaultSsoProvider(requested);
    const usePkce = provider === 'trade_deriv_oidc';
    const pkce = usePkce ? generatePkcePair() : undefined;
    const { state, cookiePayload } = createStateToken(provider, pkce?.verifier);
    const url = buildProviderAuthorizeUrl({
      provider,
      state,
      pkceChallenge: pkce?.challenge,
    });

    appendSetCookie(
      res,
      serializeCookie(OAUTH_STATE_COOKIE, cookiePayload, {
        maxAgeSeconds: 600,
        path: '/auth/callback',
        httpOnly: true,
        secure: isSecureRequest(req),
        sameSite: isSecureRequest(req) ? 'None' : 'Lax',
      })
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ url, provider, state });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Unable to generate SSO authorization URL.' });
  }
});

// Direct redirect helper for TRADE DERIV "Open METAT5" links
ssoRouter.get('/login', (req: Request, res: Response) => {
  try {
    const requested = typeof req.query.provider === 'string' ? req.query.provider : undefined;
    const provider = getDefaultSsoProvider(requested);
    const usePkce = provider === 'trade_deriv_oidc';
    const pkce = usePkce ? generatePkcePair() : undefined;
    const { state, cookiePayload } = createStateToken(provider, pkce?.verifier);
    const url = buildProviderAuthorizeUrl({
      provider,
      state,
      pkceChallenge: pkce?.challenge,
    });

    appendSetCookie(
      res,
      serializeCookie(OAUTH_STATE_COOKIE, cookiePayload, {
        maxAgeSeconds: 600,
        path: '/auth/callback',
        httpOnly: true,
        secure: isSecureRequest(req),
        sameSite: isSecureRequest(req) ? 'None' : 'Lax',
      })
    );
    res.redirect(302, url);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Unable to initiate SSO login.' });
  }
});

// Exchanges HttpOnly oauth_session cookie into in-memory METAT5 JWT session (no tokens in localStorage)
ssoRouter.get('/session', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[OAUTH_SESSION_COOKIE];
  if (!cookieToken) {
    res.json({ authenticated: false, token: null, user: null });
    return;
  }

  const payload = verifyToken(cookieToken);
  if (!payload) {
    clearCookie(res, OAUTH_SESSION_COOKIE, '/', isSecureRequest(req));
    res.json({ authenticated: false, token: null, user: null });
    return;
  }

  const session = await store.getSessionByJti(payload.jti);
  if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
    clearCookie(res, OAUTH_SESSION_COOKIE, '/', isSecureRequest(req));
    res.json({ authenticated: false, token: null, user: null });
    return;
  }

  const user = await store.getUserById(payload.sub);
  if (!user || user.status !== 'active') {
    clearCookie(res, OAUTH_SESSION_COOKIE, '/', isSecureRequest(req));
    res.json({ authenticated: false, token: null, user: null });
    return;
  }

  res.json({
    authenticated: true,
    token: cookieToken,
    user: sanitizeUser(user),
    provider: user.authProvider ?? 'local',
  });
});

// CSRF-protected cookie logout
ssoRouter.post('/logout', async (req: Request, res: Response) => {
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[OAUTH_SESSION_COOKIE];
  if (cookieToken && !isOriginAllowedForCookieMutation(req)) {
    res.status(403).json({ error: 'Invalid Origin for session logout.' });
    return;
  }

  if (cookieToken) {
    const payload = verifyToken(cookieToken);
    if (payload?.jti) {
      await store.revokeSession(payload.jti);
    }
  }
  clearCookie(res, OAUTH_SESSION_COOKIE, '/', isSecureRequest(req));
  res.json({ ok: true });
});

const exchangeAssertionSchema = z.object({
  assertion: z.string().min(20).max(4096),
});

// Optional signed HS256 JWT assertion exchange for backend-issued TRADE DERIV SSO tokens
ssoRouter.post('/exchange', async (req: Request, res: Response) => {
  const parsed = exchangeAssertionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Signed SSO assertion is required.' });
    return;
  }
  if (!process.env.TRADE_DERIV_SSO_JWT_SECRET?.trim()) {
    res.status(503).json({ error: 'Signed SSO assertion exchange is not configured.' });
    return;
  }

  const identity = verifySignedSsoAssertion(parsed.data.assertion);
  if (!identity) {
    res.status(401).json({ error: 'Invalid or expired SSO assertion.' });
    return;
  }

  try {
    const { token, user, virtualAccount } = await provisionSsoUserAndSession({
      identity,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
    });
    const adminSettings = await store.getAdminSettings();
    appendSetCookie(
      res,
      serializeCookie(OAUTH_SESSION_COOKIE, token, {
        maxAgeSeconds: SESSION_TTL_SECONDS,
        path: '/',
        httpOnly: true,
        secure: isSecureRequest(req),
        sameSite: isSecureRequest(req) ? 'None' : 'Lax',
      })
    );
    res.status(200).json({
      token,
      user: sanitizeUser(user),
      account: store.sanitizeAccountForUser(virtualAccount, adminSettings.accountClassificationVisibility),
      realTradingEnabled: false,
    });
  } catch (err: any) {
    res.status(403).json({ error: err?.message || 'SSO login rejected.' });
  }
});

/**
 * Shared OAuth callback handler mounted at BOTH /auth/callback and /auth/callback/.
 * Always avoids 502/503/504 responses and never emits tokens in postMessage.
 */
export async function handleOAuthCallback(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const secure = isSecureRequest(req);
  const cookies = parseCookies(req.headers.cookie);
  const stateCookie = cookies[OAUTH_STATE_COOKIE];

  // Single-use state cookie: clear immediately regardless of outcome
  clearCookie(res, OAUTH_STATE_COOKIE, '/auth/callback', secure);

  const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
  if (errorParam) {
    res.status(400).send(
      renderOAuthCallbackHtml({ ok: false, error: 'Authorization was cancelled or denied.' })
    );
    return;
  }

  const stateParam = typeof req.query.state === 'string' ? req.query.state : undefined;
  const stateCheck = verifyStateToken(stateParam, stateCookie);
  if (!stateCheck.valid || !stateCheck.provider) {
    res.status(400).send(
      renderOAuthCallbackHtml({
        ok: false,
        error: 'Security check failed (invalid or expired OAuth state). Please try again.',
      })
    );
    return;
  }

  try {
    let identity: VerifiedExternalIdentity;
    if (stateCheck.provider === 'trade_deriv_oidc') {
      const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
      const redirectUri = buildRedirectUri();
      if (!code || !redirectUri) {
        res.status(400).send(
          renderOAuthCallbackHtml({ ok: false, error: 'Missing authorization code or APP_URL.' })
        );
        return;
      }
      identity = await exchangeOidcCodeForIdentity({
        code,
        redirectUri,
        codeVerifier: stateCheck.codeVerifier,
      });
    } else {
      // Deriv official OAuth returns token1/acct1/cur1. Use token1 ONLY to verify identity, then discard immediately.
      const derivToken =
        typeof req.query.token1 === 'string'
          ? req.query.token1
          : typeof req.query.token2 === 'string'
            ? req.query.token2
            : '';
      if (!derivToken) {
        res.status(400).send(
          renderOAuthCallbackHtml({ ok: false, error: 'Missing Deriv authorization token.' })
        );
        return;
      }
      identity = await verifyDerivIdentityOnly(derivToken);
    }

    const { token } = await provisionSsoUserAndSession({
      identity,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
    });

    appendSetCookie(
      res,
      serializeCookie(OAUTH_SESSION_COOKIE, token, {
        maxAgeSeconds: SESSION_TTL_SECONDS,
        path: '/',
        httpOnly: true,
        secure,
        sameSite: secure ? 'None' : 'Lax',
      })
    );

    res.status(200).send(renderOAuthCallbackHtml({ ok: true, provider: identity.provider }));
  } catch (err: any) {
    console.error('[SSO Callback] Error:', err?.message || err);
    res.status(400).send(
      renderOAuthCallbackHtml({
        ok: false,
        error: err?.message ? String(err.message).slice(0, 140) : 'Unable to complete sign-in.',
      })
    );
  }
}

// Export test helper for unit testing without live external Deriv network
export { verifySignedSsoAssertion };
