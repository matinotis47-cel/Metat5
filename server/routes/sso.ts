import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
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
  resolveSessionCookieAttributes,
  safeEqualStrings,
  serializeCookie,
  sha256Hex,
  validateExternalHttpsUrl,
  verifyStateToken,
} from '../services/oauthHelpers.ts';
import { resolveSsoConfig } from '../services/configValidation.ts';
import { generateId, hashPassword, signToken, verifyToken } from '../services/crypto.ts';
import { AccountOwnershipMismatchError, store } from '../services/store.ts';
import { tradeDerivClient, type AuthoritativeCfdAccountSnapshot } from '../services/tradeDerivClient.ts';
import { tradeDerivWsClient } from '../services/tradeDerivWsClient.ts';
import { tradeDerivCfdAdapter } from '../brokers/tradeDerivCfdAdapter.ts';

export const ssoRouter = Router();

/**
 * Revokes any pre-existing oauth_session cookie in the DB, stops the prior user's
 * TradeDeriv WS stream when switching users, and clears old session/handoff cookies
 * before issuing a fresh session for the incoming user.
 */
export async function revokePreviousSessionAndClearCookies(
  req: Request,
  res: Response,
  incomingExternalUserId?: string | null
): Promise<boolean> {
  const cookies = parseCookies(req.headers.cookie);
  const existingToken = cookies[OAUTH_SESSION_COOKIE];
  if (existingToken) {
    const payload = verifyToken(existingToken);
    if (payload?.jti) {
      await store.revokeSession(payload.jti).catch(() => {});
    }
    if (payload?.sub) {
      const prevUser = await store.getUserById(payload.sub).catch(() => undefined);
      if (
        prevUser?.externalUserId &&
        prevUser.externalUserId !== (incomingExternalUserId ?? null)
      ) {
        tradeDerivWsClient.stopUserStream(prevUser.externalUserId);
      }
    }
  }
  if (cookies.metat5_sso_handoff) {
    clearCookie(res, 'metat5_sso_handoff', '/', isSecureRequest(req), req);
  }
  return Boolean(existingToken);
}

export type SsoProviderId = 'trade_deriv_oidc';

interface VerifiedExternalIdentity {
  provider: SsoProviderId;
  externalUserId: string;
  email: string;
  fullName: string;
  currency?: string;
  leverage?: number;
  accountRef?: string;
  metat5AccountRef?: string;
  cfdAccountId?: string;
  accountNumber?: string;
  accountName?: string;
  serverName?: string;
  serverRegion?: string;
  marginMode?: string;
  isVirtual?: boolean;
  initialBalance?: number;
  equity?: number;
  margin?: number;
  freeMargin?: number;
  marginLevel?: number;
  withdrawableAmount?: number;
  marginReserved?: number;
  accounts?: AuthoritativeCfdAccountSnapshot[];
}

const SESSION_TTL_SECONDS = 60 * 60 * 24;
export const MAX_SSO_TICKET_TTL_SECONDS = 120;
const CLOCK_SKEW_LEEWAY_SECONDS = 30;

function isStrictSsoMode(): boolean {
  return resolveSsoConfig().strictMode;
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

function buildRedirectUri(): string | null {
  const appUrl = getCanonicalAppUrl();
  if (!appUrl) return null;
  return `${appUrl}/auth/callback`;
}

function sanitizeUser(user: any) {
  const { passwordHash: _ph, ...safe } = user;
  return safe;
}

async function exchangeOidcCodeForIdentity(params: {
  code: string;
  redirectUri: string;
  codeVerifier?: string;
}): Promise<VerifiedExternalIdentity> {
  const cfg = getOidcConfig();
  if (!cfg.configured || !cfg.tokenUrl || !cfg.userInfoUrl) {
    throw new Error('DERIV SVG LLC OIDC provider is not configured.');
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
    throw new Error('DERIV SVG LLC authorization code exchange failed.');
  }
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token || typeof tokenJson.access_token !== 'string') {
    throw new Error('DERIV SVG LLC token endpoint did not return an access token.');
  }

  const infoRes = await fetch(cfg.userInfoUrl, {
    headers: {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: 'application/json',
    },
  });
  if (!infoRes.ok) {
    throw new Error('Failed to fetch user identity from DERIV SVG LLC.');
  }
  const profile = (await infoRes.json()) as {
    sub?: string | number;
    id?: string | number;
    email?: string;
    name?: string;
    fullName?: string;
    preferred_username?: string;
    currency?: string;
  };
  const externalUserId = String(profile.sub ?? profile.id ?? '').trim();
  const email = String(profile.email ?? '').trim().toLowerCase();
  if (!externalUserId || !email) {
    throw new Error('DERIV SVG LLC identity profile missing required sub/email fields.');
  }
  const fullName =
    String(profile.name ?? profile.fullName ?? profile.preferred_username ?? '').trim() ||
    email.split('@')[0] ||
    'DERIV SVG LLC Trader';

  return {
    provider: 'trade_deriv_oidc',
    externalUserId,
    email,
    fullName,
    currency: typeof profile.currency === 'string' ? profile.currency : undefined,
  };
}

export type SsoAssertionVerificationResult =
  | {
      valid: true;
      identity: VerifiedExternalIdentity;
      jti: string;
      issuer: string | null;
      audience: string | null;
      expiresAt: string;
      ticketHash: string;
    }
  | {
      valid: false;
      code: 'unconfigured' | 'invalid_format' | 'invalid_signature' | 'expired' | 'invalid_claims';
      reason: string;
    };

/**
 * Verifies a signed HS256 JWT SSO ticket issued by TRADE DERIV.
 * Fails closed on missing secret, missing/mismatched iss or aud (mandatory in strict/production mode),
 * missing jti or iat, expired tokens, future nbf/iat, or ticket lifetimes exceeding 120 seconds.
 */
function verifySignedSsoAssertionDetailed(jwtToken: string): SsoAssertionVerificationResult {
  const ssoCfg = resolveSsoConfig();
  const secret = ssoCfg.sharedSecret;
  if (!secret || secret.length < 16) {
    return {
      valid: false,
      code: 'unconfigured',
      reason: 'Signed SSO ticket validation secret (METAT5_SSO_SHARED_SECRET) is not configured.',
    };
  }

  const strict = ssoCfg.strictMode;
  const expectedIssuer = ssoCfg.issuer || undefined;
  const expectedAudience = ssoCfg.audience || undefined;

  if (strict && (!expectedIssuer || !expectedAudience)) {
    return {
      valid: false,
      code: 'unconfigured',
      reason:
        'METAT5_SSO_ISSUER and METAT5_SSO_AUDIENCE must both be configured in strict/production SSO mode.',
    };
  }

  const trimmed = jwtToken.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { valid: false, code: 'invalid_format', reason: 'Malformed SSO ticket.' };
  }
  const [headerB64, bodyB64, sigB64] = parts;
  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
    };
    if (header.alg !== 'HS256') {
      return {
        valid: false,
        code: 'invalid_signature',
        reason: 'Unsupported SSO ticket signing algorithm.',
      };
    }

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${headerB64}.${bodyB64}`)
      .digest('base64url');
    if (!safeEqualStrings(sigB64, expectedSig)) {
      return {
        valid: false,
        code: 'invalid_signature',
        reason: 'Invalid SSO ticket signature.',
      };
    }

    const claims = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as Record<string, unknown>;

    const jti = typeof claims.jti === 'string' ? claims.jti.trim() : '';
    if (!jti || jti.length < 8 || jti.length > 256) {
      return {
        valid: false,
        code: 'invalid_claims',
        reason: 'SSO ticket missing required unique jti claim (min 8 chars).',
      };
    }
    if (typeof claims.iat !== 'number' || !Number.isFinite(claims.iat)) {
      return { valid: false, code: 'invalid_claims', reason: 'SSO ticket missing required iat timestamp.' };
    }
    if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) {
      return { valid: false, code: 'invalid_claims', reason: 'SSO ticket missing required exp timestamp.' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (claims.exp <= nowSec) {
      return { valid: false, code: 'expired', reason: 'SSO ticket has expired.' };
    }
    if (claims.iat > nowSec + CLOCK_SKEW_LEEWAY_SECONDS) {
      return { valid: false, code: 'invalid_claims', reason: 'SSO ticket iat is in the future.' };
    }
    if (claims.nbf !== undefined) {
      if (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf)) {
        return { valid: false, code: 'invalid_claims', reason: 'SSO ticket nbf is invalid.' };
      }
      if (claims.nbf > nowSec + CLOCK_SKEW_LEEWAY_SECONDS) {
        return { valid: false, code: 'invalid_claims', reason: 'SSO ticket is not yet valid.' };
      }
    }
    const lifetimeSeconds = claims.exp - claims.iat;
    if (lifetimeSeconds <= 0 || lifetimeSeconds > MAX_SSO_TICKET_TTL_SECONDS) {
      return {
        valid: false,
        code: 'invalid_claims',
        reason: `SSO ticket lifetime (${lifetimeSeconds}s) exceeds maximum allowed ${MAX_SSO_TICKET_TTL_SECONDS}s.`,
      };
    }

    const claimIssuer = typeof claims.iss === 'string' ? claims.iss.trim() : '';
    if (expectedIssuer && (!claimIssuer || !safeEqualStrings(claimIssuer, expectedIssuer))) {
      return { valid: false, code: 'invalid_claims', reason: 'SSO ticket issuer mismatch.' };
    }

    const audList = Array.isArray(claims.aud)
      ? claims.aud.filter((v): v is string => typeof v === 'string').map((v) => v.trim())
      : typeof claims.aud === 'string' && claims.aud.trim()
        ? [claims.aud.trim()]
        : [];
    if (expectedAudience && !audList.some((a) => safeEqualStrings(a, expectedAudience))) {
      return { valid: false, code: 'invalid_claims', reason: 'SSO ticket audience mismatch.' };
    }

    const externalUserId = String(claims.sub ?? '').trim();
    const email = String(claims.email ?? '').trim().toLowerCase();
    if (!externalUserId || !email) {
      return { valid: false, code: 'invalid_claims', reason: 'SSO ticket missing required sub or email claim.' };
    }

    const claimStr = (...keys: string[]): string | undefined => {
      for (const k of keys) {
        const v = claims[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      return undefined;
    };
    const claimNum = (...keys: string[]): number | undefined => {
      for (const k of keys) {
        const v = claims[k];
        if (v === null || v === undefined || v === '') continue;
        const n = Number(v);
        if (Number.isFinite(n)) return Number(n.toFixed(2));
      }
      return undefined;
    };
    const claimIsVirtual =
      typeof claims.isVirtual === 'boolean'
        ? claims.isVirtual
        : typeof claims.is_virtual === 'boolean'
          ? claims.is_virtual
          : undefined;
    const claimRef = claimStr('metat5AccountRef', 'metat5_account_ref', 'accountRef', 'account_ref');

    return {
      valid: true,
      identity: {
        provider: 'trade_deriv_oidc',
        externalUserId,
        email,
        fullName: String(claims.name ?? '').trim() || email.split('@')[0] || 'DERIV SVG LLC Trader',
        currency: typeof claims.currency === 'string' ? claims.currency.trim().toUpperCase().slice(0, 8) : undefined,
        leverage: typeof claims.leverage === 'number' && Number.isFinite(claims.leverage) ? claims.leverage : undefined,
        accountRef: claimRef,
        metat5AccountRef: claimRef,
        cfdAccountId: claimStr('cfdAccountId', 'cfd_account_id'),
        accountNumber: claimStr('accountNumber', 'account_number'),
        serverName: claimStr('serverName', 'server_name', 'server'),
        serverRegion: claimStr('serverRegion', 'server_region', 'region'),
        marginMode: claimStr('marginMode', 'margin_mode'),
        isVirtual: claimIsVirtual,
        initialBalance: claimNum('allocatedBalance', 'allocated_balance', 'cfdBalance', 'cfd_balance', 'balance'),
        equity: claimNum('equity'),
        margin: claimNum('usedMargin', 'used_margin', 'margin'),
        freeMargin: claimNum('freeMargin', 'free_margin'),
        marginLevel: claimNum('marginLevel', 'margin_level'),
        withdrawableAmount: claimNum('withdrawableAmount', 'withdrawable_amount', 'availableBalance', 'available_balance'),
        marginReserved: claimNum('reservedMargin', 'reserved_margin', 'marginReserved'),
      },
      jti,
      issuer: claimIssuer || null,
      audience: audList.length > 0 ? audList.join(',') : null,
      expiresAt: new Date(claims.exp * 1000).toISOString(),
      ticketHash: sha256Hex(trimmed),
    };
  } catch {
    return { valid: false, code: 'invalid_format', reason: 'Malformed SSO ticket payload.' };
  }
}

function verifySignedSsoAssertion(jwtToken: string): VerifiedExternalIdentity | null {
  const result = verifySignedSsoAssertionDetailed(jwtToken);
  return result.valid ? result.identity : null;
}

async function redeemSingleUseSsoTicket(rawTicket: string): Promise<
  | { ok: true; identity: VerifiedExternalIdentity; jti: string }
  | { ok: false; status: number; error: string }
> {
  const check = verifySignedSsoAssertionDetailed(rawTicket);
  if (!check.valid) {
    const status = check.code === 'unconfigured' ? 503 : 401;
    return { ok: false, status, error: check.reason };
  }

  const consumed = await store.consumeSsoTicket({
    ticketHash: check.ticketHash,
    jti: check.jti,
    provider: check.identity.provider,
    issuer: check.issuer,
    audience: check.audience,
    externalUserId: check.identity.externalUserId,
    expiresAt: check.expiresAt,
  });

  if (!consumed) {
    return { ok: false, status: 401, error: 'SSO ticket has already been consumed.' };
  }

  return { ok: true, identity: check.identity, jti: check.jti };
}

function sanitizeSafeReturnPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  if (/^\/[a-z]+:/i.test(trimmed)) return '/';
  try {
    const parsed = new URL(trimmed, 'http://local.invalid');
    parsed.searchParams.delete('sso_code');
    parsed.searchParams.delete('state');
    parsed.searchParams.delete('ticket');
    parsed.searchParams.delete('assertion');
    parsed.searchParams.delete('token');
    parsed.searchParams.delete('token1');
    return `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
  } catch {
    return '/';
  }
}

/**
 * Provisions / links a TRADE DERIV identity and guarantees an authoritative TRADE-DERIV-CFD account.
 * CRITICAL: NEVER grants fabricated $10,000 demo capital. Account starts at 0.00 unless synced from
 * the TRADE DERIV S2S wallet endpoint.
 */
export async function provisionSsoUserAndSession(params: {
  identity: VerifiedExternalIdentity;
  ipAddress: string | null;
  userAgent: string | null;
}) {
  const { identity } = params;
  const now = new Date().toISOString();

  let user =
    (await store.getUserByExternalIdentity(identity.provider, identity.externalUserId)) ??
    (await store.getUserByExternalIdentity('trade_deriv', identity.externalUserId));

  if (!user) {
    const byEmail = await store.getUserByEmail(identity.email);
    if (byEmail) {
      if (
        byEmail.externalUserId &&
        byEmail.externalUserId !== identity.externalUserId
      ) {
        throw new AccountOwnershipMismatchError(
          'This email address is already linked to a different DERIV SVG LLC identity.'
        );
      }
      user =
        (await store.updateUser(byEmail.id, {
          authProvider: identity.provider,
          externalUserId: identity.externalUserId,
          externalEmail: identity.email,
          ssoLinkedAt: now,
        })) ?? byEmail;
    }
  } else if (user.externalUserId && user.externalUserId !== identity.externalUserId) {
    throw new AccountOwnershipMismatchError(
      'Matched user profile is already linked to a different DERIV SVG LLC identity.'
    );
  }

  if (!user) {
    const adminSettings = await store.getAdminSettings();
    if (!adminSettings.allowNewRegistrations) {
      throw new Error('New registrations are currently disabled by the administrator.');
    }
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
      title: 'Welcome to METAT5 Trading Terminal',
      body: 'Your DERIV SVG LLC identity is verified. Your CFD account balance reflects funds allocated to CFDs in DERIV SVG LLC. Official Deriv account access is disabled; public Deriv data is used strictly for live market prices.',
      category: 'system',
    });
  }

  if (user && (identity.fullName || identity.email)) {
    const profilePatch: Partial<{ fullName: string; externalEmail: string; email: string }> = {};
    if (identity.fullName?.trim() && identity.fullName.trim() !== user.fullName) {
      profilePatch.fullName = identity.fullName.trim();
    }
    if (identity.email?.trim() && identity.email.trim().toLowerCase() !== (user.externalEmail || '').toLowerCase()) {
      profilePatch.externalEmail = identity.email.trim().toLowerCase();
    }
    if (identity.email?.trim() && identity.email.trim().toLowerCase() !== user.email.toLowerCase()) {
      const conflict = await store.getUserByEmail(identity.email.trim().toLowerCase());
      if (!conflict || conflict.id === user.id) {
        profilePatch.email = identity.email.trim().toLowerCase();
      }
    }
    if (Object.keys(profilePatch).length > 0) {
      user = (await store.updateUser(user.id, profilePatch)) ?? user;
    }
  }

  if (user.status !== 'active') {
    throw new Error(`Your account is ${user.status}. Contact support.`);
  }

  // Provision authoritative Deriv SVG LLC / TRADE DERIV CFD account persisting real broker refs.
  const { account: baseCfdAccount } = await store.ensureTradeDerivCfdAccountForUser({
    userId: user.id,
    externalUserId: identity.externalUserId,
    displayName: user.fullName,
    currency: identity.currency ?? 'USD',
    leverage: identity.leverage,
    accountRef: identity.accountRef,
    metat5AccountRef: identity.metat5AccountRef ?? identity.accountRef,
    cfdAccountId: identity.cfdAccountId,
    accountNumber: identity.accountNumber,
    serverName: identity.serverName,
    serverRegion: identity.serverRegion,
    marginMode: identity.marginMode,
    isVirtual: identity.isVirtual,
    initialBalance: identity.initialBalance,
    equity: identity.equity,
    margin: identity.margin,
    freeMargin: identity.freeMargin,
    marginLevel: identity.marginLevel,
    withdrawableAmount: identity.withdrawableAmount,
    marginReserved: identity.marginReserved,
  });

  let cfdAccount = baseCfdAccount;
  const resolvePreferredRefFromList = (list: AuthoritativeCfdAccountSnapshot[]): string | undefined => {
    const explicit =
      identity.metat5AccountRef ?? identity.accountRef ?? identity.cfdAccountId ?? undefined;
    if (explicit) return explicit;
    if (typeof identity.isVirtual === 'boolean') {
      const envMatch = list.find((s) => {
        const isDemo = s.isVirtual === true || s.accountEnv === 'demo' || /demo/i.test(s.serverName || '');
        return isDemo === identity.isVirtual;
      });
      if (envMatch) {
        return envMatch.metat5AccountRef ?? envMatch.accountRef ?? envMatch.cfdAccountId ?? envMatch.accountNumber;
      }
    }
    if (identity.serverName?.trim()) {
      const targetSrv = identity.serverName.trim().toLowerCase();
      const srvMatch = list.find((s) => (s.serverName || '').trim().toLowerCase() === targetSrv);
      if (srvMatch) {
        return srvMatch.metat5AccountRef ?? srvMatch.accountRef ?? srvMatch.cfdAccountId ?? srvMatch.accountNumber;
      }
    }
    return baseCfdAccount.metat5AccountRef ?? undefined;
  };

  const preferredAccountEnv: 'real' | 'demo' | undefined =
    identity.isVirtual === true
      ? 'demo'
      : identity.isVirtual === false
        ? 'real'
        : identity.serverName && /demo/i.test(identity.serverName)
          ? 'demo'
          : undefined;
  const explicitIncomingRef =
    identity.metat5AccountRef ?? identity.accountRef ?? identity.cfdAccountId ?? undefined;

  const snapMatchesExplicitRefOrEnv = (s: AuthoritativeCfdAccountSnapshot): boolean => {
    if (explicitIncomingRef) {
      return (
        s.metat5AccountRef === explicitIncomingRef ||
        s.accountRef === explicitIncomingRef ||
        s.cfdAccountId === explicitIncomingRef ||
        s.accountNumber === explicitIncomingRef
      );
    }
    if (preferredAccountEnv) {
      const isDemo = s.isVirtual === true || s.accountEnv === 'demo' || /demo/i.test(s.serverName || '');
      return isDemo === (preferredAccountEnv === 'demo');
    }
    return true;
  };

  // First hydrate any multi-account list returned directly by SSO redemption
  if (Array.isArray(identity.accounts) && identity.accounts.length > 0) {
    const multiSso = await store.syncTradeDerivAccountsForUser({
      userId: user.id,
      externalUserId: identity.externalUserId,
      displayName: user.fullName,
      snapshots: identity.accounts,
      preferredAccountRef: resolvePreferredRefFromList(identity.accounts),
      preferredAccountEnv,
      preferredServerName: identity.serverName ?? null,
      reconciliationStatus: 'reconciled',
    });
    const chosenSso = multiSso.selectedAccount ?? multiSso.primaryAccount;
    const ssoMatchesRequested =
      !chosenSso ||
      (!preferredAccountEnv && !explicitIncomingRef) ||
      (explicitIncomingRef
        ? chosenSso.metat5AccountRef === explicitIncomingRef ||
          chosenSso.cfdAccountId === explicitIncomingRef ||
          chosenSso.accountNumber === explicitIncomingRef
        : (chosenSso.actualAccountType === 'demo') === (preferredAccountEnv === 'demo'));
    if (chosenSso && ssoMatchesRequested) {
      cfdAccount = await tradeDerivCfdAdapter.recalculateAccount(chosenSso);
    }
  }

  if (tradeDerivClient.isConfigured()) {
    const preferredRef =
      explicitIncomingRef ??
      (Array.isArray(identity.accounts) && identity.accounts.length > 0
        ? resolvePreferredRefFromList(identity.accounts)
        : undefined) ??
      cfdAccount.metat5AccountRef ??
      cfdAccount.cfdAccountId ??
      undefined;
    const remoteMulti = await tradeDerivClient.fetchAuthoritativeCfdAccounts(
      identity.externalUserId,
      preferredRef
    );
    if (remoteMulti.ok && remoteMulti.accounts.length > 0) {
      const finalPreferredRef =
        explicitIncomingRef ??
        resolvePreferredRefFromList(remoteMulti.accounts) ??
        preferredRef;
      const syncedMulti = await store.syncTradeDerivAccountsForUser({
        userId: user.id,
        externalUserId: identity.externalUserId,
        displayName: user.fullName,
        snapshots: remoteMulti.accounts,
        preferredAccountRef: finalPreferredRef,
        preferredAccountEnv,
        preferredServerName: identity.serverName ?? null,
        reconciliationStatus: 'reconciled',
      });
      const remoteHasRequested = remoteMulti.accounts.some(snapMatchesExplicitRefOrEnv);
      const chosenRemote = syncedMulti.selectedAccount ?? syncedMulti.primaryAccount;
      // Only update selected terminal account if remote list actually included the requested account/env
      if (chosenRemote && remoteHasRequested) {
        cfdAccount = await tradeDerivCfdAdapter.recalculateAccount(chosenRemote);
      }
      // Also align profile fullName/email if TradeDeriv account snapshot includes fresher metadata
      const metaSnap = remoteMulti.primary;
      const metaPatch: Partial<{ fullName: string; externalEmail: string }> = {};
      if (metaSnap.fullName?.trim() && metaSnap.fullName.trim() !== user.fullName) {
        metaPatch.fullName = metaSnap.fullName.trim();
      }
      if (metaSnap.email?.trim() && metaSnap.email.trim().toLowerCase() !== (user.externalEmail || '').toLowerCase()) {
        metaPatch.externalEmail = metaSnap.email.trim().toLowerCase();
      }
      if (Object.keys(metaPatch).length > 0) {
        user = (await store.updateUser(user.id, metaPatch)) ?? user;
      }
    } else if (cfdAccount.connectionStatus === 'connecting' && !cfdAccount.walletSyncedAt) {
      cfdAccount =
        (await store.updateAccount(cfdAccount.id, { connectionStatus: 'error' })) ?? cfdAccount;
    }
  }

  await store.selectAccount(user.id, cfdAccount.id);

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
    accountId: cfdAccount.id,
    source: 'SSO',
    level: 'info',
    message: `Verified DERIV SVG LLC identity for ${user.email}; CFD account #${cfdAccount.accountNumber} ready (${cfdAccount.balance.toFixed(2)} ${cfdAccount.currency}).`,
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

  return { token, user, cfdAccount, virtualAccount: cfdAccount };
}

function buildOidcAuthorizeUrl(state: string, pkceChallenge: string): string {
  const cfg = getOidcConfig();
  if (!cfg.configured || !cfg.authorizeUrl) {
    throw new Error('DERIV SVG LLC OIDC provider is not configured.');
  }
  const redirectUri = buildRedirectUri();
  if (!redirectUri) {
    throw new Error('APP_URL must be configured before initiating DERIV SVG LLC OIDC sign-in.');
  }
  const url = new URL(cfg.authorizeUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', cfg.scopes);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', pkceChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

// Public SSO capability metadata (no secrets exposed)
ssoRouter.get('/status', (_req, res) => {
  const oidc = getOidcConfig();
  const ssoCfg = resolveSsoConfig();
  res.json({
    enabled: true,
    brokerAuthority: 'trade_deriv',
    defaultProvider: 'trade_deriv_oidc',
    providers: [
      { id: 'trade_deriv_oidc', label: 'DERIV SVG LLC SSO / OIDC', configured: oidc.configured },
    ],
    officialDerivAccountAuthEnabled: false,
    officialDerivTradingEnabled: false,
    officialDerivBalanceAccessEnabled: false,
    autoGrantDefaultCapital: false,
    defaultVirtualCapital: null,
    marketDataSource: 'deriv_public_ws_only',
    jwtAssertionConfigured: ssoCfg.sharedSecretConfigured,
    ssoCodeRedeemConfigured: tradeDerivClient.isSsoRedeemConfigured(),
    strictSsoMode: ssoCfg.strictMode,
    issuerConfigured: Boolean(ssoCfg.issuer),
    audienceConfigured: Boolean(ssoCfg.audience),
    maxTicketTtlSeconds: ssoCfg.ticketTtlSeconds,
    redeemPath: '/api/auth/sso/redeem',
    handoffPath: '/api/auth/sso/handoff',
    callbackPath: '/auth/callback',
  });
});

// Returns TRADE DERIV OIDC authorization URL; strictly rejects deprecated official Deriv OAuth
ssoRouter.get('/url', (req: Request, res: Response) => {
  const requested = typeof req.query.provider === 'string' ? req.query.provider.trim() : '';
  if (requested === 'deriv_oauth') {
    res.status(410).json({
      error:
        'Official Deriv OAuth authentication is disabled. Authenticate exclusively through DERIV SVG LLC SSO.',
    });
    return;
  }
  try {
    const pkce = generatePkcePair();
    const { state, cookiePayload } = createStateToken('trade_deriv_oidc', pkce.verifier);
    const url = buildOidcAuthorizeUrl(state, pkce.challenge);
    appendSetCookie(
      res,
      serializeCookie(OAUTH_STATE_COOKIE, cookiePayload, {
        maxAgeSeconds: 600,
        path: '/auth/callback',
        httpOnly: true,
        ...resolveSessionCookieAttributes(req),
      })
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ url, provider: 'trade_deriv_oidc', state });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'DERIV SVG LLC OIDC is not configured.' });
  }
});

// Direct redirect helper for TRADE DERIV OIDC sign-in
ssoRouter.get('/login', (req: Request, res: Response) => {
  const requested = typeof req.query.provider === 'string' ? req.query.provider.trim() : '';
  if (requested === 'deriv_oauth') {
    res.status(410).json({
      error:
        'Official Deriv OAuth authentication is disabled. Authenticate exclusively through DERIV SVG LLC SSO.',
    });
    return;
  }
  try {
    const pkce = generatePkcePair();
    const { state, cookiePayload } = createStateToken('trade_deriv_oidc', pkce.verifier);
    const url = buildOidcAuthorizeUrl(state, pkce.challenge);
    appendSetCookie(
      res,
      serializeCookie(OAUTH_STATE_COOKIE, cookiePayload, {
        maxAgeSeconds: 600,
        path: '/auth/callback',
        httpOnly: true,
        ...resolveSessionCookieAttributes(req),
      })
    );
    res.redirect(302, url);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'DERIV SVG LLC OIDC is not configured.' });
  }
});

// Exchanges HttpOnly oauth_session cookie into in-memory METAT5 JWT session with sliding renewal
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
    clearCookie(res, OAUTH_SESSION_COOKIE, '/', isSecureRequest(req), req);
    res.json({ authenticated: false, token: null, user: null });
    return;
  }

  try {
    const session = await store.getSessionByJti(payload.jti);
    const nowMs = Date.now();
    const expiresMs = session ? new Date(session.expiresAt).getTime() : 0;
    if (!session || session.revokedAt || expiresMs <= nowMs) {
      clearCookie(res, OAUTH_SESSION_COOKIE, '/', isSecureRequest(req), req);
      res.json({ authenticated: false, token: null, user: null });
      return;
    }

    const user = await store.getUserById(payload.sub);
    if (!user || user.status !== 'active') {
      clearCookie(res, OAUTH_SESSION_COOKIE, '/', isSecureRequest(req), req);
      res.json({ authenticated: false, token: null, user: null });
      return;
    }

    // Sliding session renewal: when less than half the TTL remains, extend DB row & re-issue token/cookie
    let activeToken = cookieToken;
    const remainingMs = expiresMs - nowMs;
    if (remainingMs < (SESSION_TTL_SECONDS * 1000) / 2) {
      const nextExpiresAt = new Date(nowMs + SESSION_TTL_SECONDS * 1000).toISOString();
      await store.extendSessionExpiry(session.id, nextExpiresAt);
      activeToken = signToken(
        {
          sub: user.id,
          email: user.email,
          role: user.roleName,
          jti: session.tokenJti,
          isAdmin: session.isAdminSession,
        },
        SESSION_TTL_SECONDS
      );
      appendSetCookie(
        res,
        serializeCookie(OAUTH_SESSION_COOKIE, activeToken, {
          maxAgeSeconds: SESSION_TTL_SECONDS,
          path: '/',
          httpOnly: true,
          ...resolveSessionCookieAttributes(req),
        })
      );
    }

    const isSsoHandoff = cookies.metat5_sso_handoff === '1' || user.authProvider === 'trade_deriv_oidc';
    const userAccounts = await store.listAccountsByUser(user.id);
    const selectedAccount =
      userAccounts.find((a) => a.isSelected && a.isActive) ??
      userAccounts.find((a) => a.isActive) ??
      null;

    res.json({
      authenticated: true,
      token: activeToken,
      user: sanitizeUser(user),
      provider: user.authProvider ?? 'local',
      ssoHandoff: isSsoHandoff,
      selectedAccountId: selectedAccount?.id ?? null,
    });
  } catch (err) {
    console.error('[SSO] Transient session hydration error:', err);
    // Preserve cookie on transient DB outage so users are not unexpectedly signed out
    res.status(503).json({
      authenticated: false,
      transientError: true,
      error: 'Session service temporarily unavailable. Please retry.',
    });
  }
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
    if (payload?.sub) {
      const user = await store.getUserById(payload.sub);
      if (user?.externalUserId) {
        tradeDerivWsClient.stopUserStream(user.externalUserId);
      }
    }
  }
  clearCookie(res, OAUTH_SESSION_COOKIE, '/', isSecureRequest(req), req);
  res.json({ ok: true });
});

const exchangeAssertionSchema = z.object({
  assertion: z.string().min(20).max(4096),
});

// Single-use signed HS256 JWT assertion exchange for backend-issued TRADE DERIV SSO tickets
ssoRouter.post('/exchange', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const parsed = exchangeAssertionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Signed SSO assertion is required.' });
    return;
  }

  const redeemed = await redeemSingleUseSsoTicket(parsed.data.assertion);
  if (!redeemed.ok) {
    res.status(redeemed.status).json({ error: redeemed.error });
    return;
  }

  try {
    await revokePreviousSessionAndClearCookies(req, res, redeemed.identity.externalUserId);
    const { token, user, cfdAccount } = await provisionSsoUserAndSession({
      identity: redeemed.identity,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
    });
    if (process.env.TRADEDERIV_WS_URL?.trim()) {
      tradeDerivWsClient.ensureUserStream({
        externalUserId: redeemed.identity.externalUserId,
        accountRef: cfdAccount.metat5AccountRef ?? undefined,
        cfdAccountId: cfdAccount.cfdAccountId ?? undefined,
        accountNumber: cfdAccount.accountNumber,
      });
    }
    const adminSettings = await store.getAdminSettings();
    appendSetCookie(
      res,
      serializeCookie(OAUTH_SESSION_COOKIE, token, {
        maxAgeSeconds: SESSION_TTL_SECONDS,
        path: '/',
        httpOnly: true,
        ...resolveSessionCookieAttributes(req),
      })
    );
    res.status(200).json({
      token,
      user: sanitizeUser(user),
      account: store.sanitizeAccountForUser(cfdAccount, adminSettings.accountClassificationVisibility),
      brokerAuthority: 'trade_deriv',
      officialDerivTradingEnabled: false,
    });
  } catch (err: any) {
    if (err instanceof AccountOwnershipMismatchError || err?.code === 'ACCOUNT_OWNERSHIP_MISMATCH') {
      res.status(403).json({
        error: err?.message || 'Account ownership mismatch.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
      return;
    }
    res.status(403).json({ error: err?.message || 'SSO login rejected.' });
  }
});

const redeemCodeSchema = z.object({
  sso_code: z.string().min(6).max(1024).optional(),
  ssoCode: z.string().min(6).max(1024).optional(),
  state: z.string().min(1).max(512).optional().nullable(),
});

async function redeemTradeDerivSsoCodeAtomic(params: {
  ssoCode: string;
  state?: string | null;
}): Promise<
  | { ok: true; identity: VerifiedExternalIdentity }
  | { ok: false; status: number; error: string }
> {
  const code = params.ssoCode.trim();
  const ssoCfg = resolveSsoConfig();
  if (ssoCfg.strictMode && !params.state?.trim()) {
    return { ok: false, status: 400, error: 'Missing required SSO state parameter.' };
  }

  const codeHash = sha256Hex(`sso_code:${code}`);
  const consumed = await store.consumeSsoTicket({
    ticketHash: codeHash,
    jti: `code:${codeHash.slice(0, 48)}`,
    provider: 'trade_deriv_oidc',
    issuer: ssoCfg.issuer,
    audience: ssoCfg.audience,
    externalUserId: 'pending_redemption',
    expiresAt: new Date(Date.now() + Math.max(300, ssoCfg.ticketTtlSeconds) * 1000).toISOString(),
  });
  if (!consumed) {
    return { ok: false, status: 401, error: 'SSO authorization code has already been used.' };
  }

  const redeemed = await tradeDerivClient.redeemSsoCode({
    ssoCode: code,
    state: params.state ?? null,
  });
  if (!redeemed.ok) {
    // Release local reservation strictly on transient upstream outage so a valid code isn't burned.
    // Never release on 401/403/400/200 rejections.
    if (redeemed.status === 502 || redeemed.status === 503 || redeemed.status === 504) {
      await store.releaseSsoTicket(codeHash);
    }
    return { ok: false, status: redeemed.status, error: redeemed.error };
  }

  return {
    ok: true,
    identity: {
      provider: 'trade_deriv_oidc',
      externalUserId: redeemed.externalUserId,
      email: redeemed.email,
      fullName: redeemed.fullName,
      currency: redeemed.currency,
      leverage: redeemed.leverage,
      accountRef: redeemed.accountRef,
      metat5AccountRef: redeemed.metat5AccountRef ?? redeemed.accountRef,
      cfdAccountId: redeemed.cfdAccountId,
      accountNumber: redeemed.accountNumber,
      accountName: redeemed.accountName,
      serverName: redeemed.serverName,
      serverRegion: redeemed.serverRegion,
      marginMode: redeemed.marginMode,
      isVirtual:
        redeemed.isVirtual !== undefined
          ? redeemed.isVirtual
          : redeemed.accountEnv === 'demo'
            ? true
            : redeemed.accountEnv === 'real'
              ? false
              : undefined,
      initialBalance: redeemed.allocatedBalance,
      equity: redeemed.equity,
      margin: redeemed.margin,
      freeMargin: redeemed.freeMargin,
      marginLevel: redeemed.marginLevel,
      withdrawableAmount: redeemed.withdrawableAmount,
      marginReserved: redeemed.marginReserved,
      accounts: redeemed.accounts,
    },
  };
}

// Redeems incoming TRADE DERIV single-use sso_code + state via canonical POST /api/integrations/metat5/sso/redeem
ssoRouter.post('/redeem', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const parsed = redeemCodeSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid SSO redemption payload.' });
    return;
  }
  const ssoCode = (parsed.data.sso_code || parsed.data.ssoCode || '').trim();
  if (!ssoCode) {
    res.status(400).json({ error: 'Missing required sso_code parameter.' });
    return;
  }

  const redeemed = await redeemTradeDerivSsoCodeAtomic({
    ssoCode,
    state: parsed.data.state ?? null,
  });
  if (!redeemed.ok) {
    const code =
      redeemed.status === 503
        ? 'SSO_NOT_CONFIGURED'
        : redeemed.status === 401
          ? 'SSO_CODE_INVALID_OR_EXPIRED'
          : redeemed.status === 409
            ? 'SSO_CODE_REPLAYED'
            : 'SSO_REDEEM_FAILED';
    console.warn(`[SSO] /redeem rejected status=${redeemed.status} code=${code}`);
    res.status(redeemed.status).json({ error: redeemed.error, code });
    return;
  }

  try {
    await revokePreviousSessionAndClearCookies(req, res, redeemed.identity.externalUserId);
    const { token, user, cfdAccount } = await provisionSsoUserAndSession({
      identity: redeemed.identity,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
    });
    if (process.env.TRADEDERIV_WS_URL?.trim()) {
      tradeDerivWsClient.ensureUserStream({
        externalUserId: redeemed.identity.externalUserId,
        accountRef: cfdAccount.metat5AccountRef ?? undefined,
        cfdAccountId: cfdAccount.cfdAccountId ?? undefined,
        accountNumber: cfdAccount.accountNumber,
      });
    }
    const adminSettings = await store.getAdminSettings();
    appendSetCookie(
      res,
      serializeCookie(OAUTH_SESSION_COOKIE, token, {
        maxAgeSeconds: SESSION_TTL_SECONDS,
        path: '/',
        httpOnly: true,
        ...resolveSessionCookieAttributes(req),
      })
    );
    res.status(200).json({
      token,
      user: sanitizeUser(user),
      account: store.sanitizeAccountForUser(cfdAccount, adminSettings.accountClassificationVisibility),
      brokerAuthority: 'trade_deriv',
      officialDerivTradingEnabled: false,
    });
  } catch (err: any) {
    if (err instanceof AccountOwnershipMismatchError || err?.code === 'ACCOUNT_OWNERSHIP_MISMATCH') {
      res.status(403).json({
        error: err?.message || 'Account ownership mismatch.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
      return;
    }
    res.status(403).json({ error: err?.message || 'SSO login rejected.' });
  }
});

// Single-use browser redirect handoff from broker CFDs tab (supports sso_code+state, ticket, and assertion)
ssoRouter.get('/handoff', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const rawSsoCode = typeof req.query.sso_code === 'string' ? req.query.sso_code.trim() : '';
  const rawState = typeof req.query.state === 'string' ? req.query.state.trim() : null;
  const rawTicket =
    typeof req.query.ticket === 'string' && req.query.ticket.trim()
      ? req.query.ticket.trim()
      : typeof req.query.assertion === 'string'
        ? req.query.assertion.trim()
        : '';
  const returnTo = sanitizeSafeReturnPath(req.query.returnTo);

  if (!rawSsoCode && !rawTicket) {
    res.status(400).send(
      renderOAuthCallbackHtml({ ok: false, error: 'Missing single-use SSO handoff code or ticket.' })
    );
    return;
  }

  const redeemed = rawSsoCode
    ? await redeemTradeDerivSsoCodeAtomic({ ssoCode: rawSsoCode, state: rawState })
    : await redeemSingleUseSsoTicket(rawTicket);
  if (!redeemed.ok) {
    const code =
      redeemed.status === 503
        ? 'SSO_NOT_CONFIGURED'
        : redeemed.status === 401
          ? 'SSO_CODE_INVALID_OR_EXPIRED'
          : redeemed.status === 409
            ? 'SSO_CODE_REPLAYED'
            : 'SSO_HANDOFF_FAILED';
    console.warn(`[SSO] /handoff rejected status=${redeemed.status} code=${code}`);
    res.status(redeemed.status).send(
      renderOAuthCallbackHtml({ ok: false, error: redeemed.error })
    );
    return;
  }

  // Optional non-authoritative account selection hints from redirect URL (never override verified userId/balance)
  const hintRef =
    (typeof req.query.metat5_account_ref === 'string' && req.query.metat5_account_ref.trim()) ||
    (typeof req.query.account_ref === 'string' && req.query.account_ref.trim()) ||
    '';
  const hintEnv = String(req.query.account_env ?? req.query.accountEnv ?? '').trim().toLowerCase();
  const hintVirtualRaw = String(req.query.is_virtual ?? req.query.isVirtual ?? '').trim().toLowerCase();
  const hintServer =
    (typeof req.query.server_name === 'string' && req.query.server_name.trim()) ||
    (typeof req.query.serverName === 'string' && req.query.serverName.trim()) ||
    '';

  const identityWithHints: VerifiedExternalIdentity = {
    ...redeemed.identity,
    ...(!redeemed.identity.metat5AccountRef && hintRef ? { metat5AccountRef: hintRef, accountRef: hintRef } : {}),
    ...(redeemed.identity.isVirtual === undefined &&
    (hintEnv === 'demo' || hintEnv === 'virtual' || hintVirtualRaw === 'true' || hintVirtualRaw === '1')
      ? { isVirtual: true }
      : redeemed.identity.isVirtual === undefined &&
          (hintEnv === 'real' || hintEnv === 'live' || hintVirtualRaw === 'false' || hintVirtualRaw === '0')
        ? { isVirtual: false }
        : {}),
    ...(!redeemed.identity.serverName && hintServer ? { serverName: hintServer } : {}),
  };

  try {
    await revokePreviousSessionAndClearCookies(req, res, identityWithHints.externalUserId);
    const { token, cfdAccount } = await provisionSsoUserAndSession({
      identity: identityWithHints,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
    });
    if (process.env.TRADEDERIV_WS_URL?.trim()) {
      tradeDerivWsClient.ensureUserStream({
        externalUserId: identityWithHints.externalUserId,
        accountRef: cfdAccount.metat5AccountRef ?? undefined,
        cfdAccountId: cfdAccount.cfdAccountId ?? undefined,
        accountNumber: cfdAccount.accountNumber,
      });
    }
    const cookieAttrs = resolveSessionCookieAttributes(req);
    appendSetCookie(
      res,
      serializeCookie(OAUTH_SESSION_COOKIE, token, {
        maxAgeSeconds: SESSION_TTL_SECONDS,
        path: '/',
        httpOnly: true,
        ...cookieAttrs,
      })
    );
    appendSetCookie(
      res,
      serializeCookie('metat5_sso_handoff', '1', {
        maxAgeSeconds: 300,
        path: '/',
        httpOnly: true,
        ...cookieAttrs,
      })
    );
    res.redirect(302, returnTo);
  } catch (err: any) {
    res.status(403).send(
      renderOAuthCallbackHtml({
        ok: false,
        error: err?.message ? String(err.message).slice(0, 140) : 'SSO handoff rejected.',
      })
    );
  }
});

/**
 * Shared OAuth callback handler strictly for TRADE DERIV OIDC.
 * Official Deriv OAuth tokens (token1/token2) are strictly ignored/rejected.
 */
export async function handleOAuthCallback(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const cookieAttrs = resolveSessionCookieAttributes(req);
  const cookies = parseCookies(req.headers.cookie);
  const stateCookie = cookies[OAUTH_STATE_COOKIE];

  clearCookie(res, OAUTH_STATE_COOKIE, '/auth/callback', cookieAttrs.secure, req);

  const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
  if (errorParam) {
    res.status(400).send(
      renderOAuthCallbackHtml({ ok: false, error: 'Authorization was cancelled or denied.' })
    );
    return;
  }

  const stateParam = typeof req.query.state === 'string' ? req.query.state : undefined;
  const stateCheck = verifyStateToken(stateParam, stateCookie);
  if (!stateCheck.valid || stateCheck.provider !== 'trade_deriv_oidc') {
    res.status(400).send(
      renderOAuthCallbackHtml({
        ok: false,
        error: 'Security check failed (invalid or unsupported OAuth state). Use DERIV SVG LLC SSO.',
      })
    );
    return;
  }

  try {
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const redirectUri = buildRedirectUri();
    if (!code || !redirectUri) {
      res.status(400).send(
        renderOAuthCallbackHtml({ ok: false, error: 'Missing authorization code or APP_URL.' })
      );
      return;
    }
    const identity = await exchangeOidcCodeForIdentity({
      code,
      redirectUri,
      codeVerifier: stateCheck.codeVerifier,
    });
    await revokePreviousSessionAndClearCookies(req, res, identity.externalUserId);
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
        ...cookieAttrs,
      })
    );
    res.status(200).send(renderOAuthCallbackHtml({ ok: true, provider: identity.provider }));
  } catch (err: any) {
    console.error('[SSO Callback] Error:', err?.message || err);
    const isOwnershipErr =
      err instanceof AccountOwnershipMismatchError || err?.code === 'ACCOUNT_OWNERSHIP_MISMATCH';
    res.status(isOwnershipErr ? 403 : 400).send(
      renderOAuthCallbackHtml({
        ok: false,
        error: err?.message ? String(err.message).slice(0, 140) : 'Unable to complete sign-in.',
      })
    );
  }
}

export { verifySignedSsoAssertion, verifySignedSsoAssertionDetailed, sanitizeSafeReturnPath };
