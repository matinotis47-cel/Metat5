import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { validateBody } from '../middleware/validate.ts';
import { generateId, hashPassword, signToken, verifyPassword } from '../services/crypto.ts';
import {
  OAUTH_SESSION_COOKIE,
  appendSetCookie,
  clearCookie,
  isSecureRequest,
  resolveSessionCookieAttributes,
  serializeCookie,
} from '../services/oauthHelpers.ts';
import { AccountOwnershipMismatchError, store } from '../services/store.ts';
import { tradeDerivClient } from '../services/tradeDerivClient.ts';
import { tradeDerivWsClient } from '../services/tradeDerivWsClient.ts';
import { provisionSsoUserAndSession, revokePreviousSessionAndClearCookies } from './sso.ts';

export const authRouter = Router();

const registerSchema = z.object({
  email: z.string().email().max(255),
  fullName: z.string().min(2).max(120),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
  accountRef: z.string().min(1).max(128).optional(),
  isVirtual: z.boolean().optional(),
});

const prefsSchema = z.object({
  watchlistSymbols: z.array(z.string().min(2).max(40)).max(50).optional(),
  preferences: z
    .object({
      theme: z.enum(['light', 'dark', 'system', 'pure_black']).optional(),
      chartColorScheme: z
        .enum(['color_on_white', 'black_on_white', 'green_on_black', 'custom'])
        .optional(),
      chartType: z.enum(['candlesticks', 'bars', 'line']).optional(),
      showOhlc: z.boolean().optional(),
      showAskLine: z.boolean().optional(),
      showTradeLevels: z.boolean().optional(),
      showVolumes: z.boolean().optional(),
      oneClickTrading: z.boolean().optional(),
      defaultLotSize: z.number().min(0.01).max(100).optional(),
      defaultDeviation: z.number().int().min(0).max(500).optional(),
      confirmOrders: z.boolean().optional(),
      confirmChartTrades: z.boolean().optional(),
      quoteSounds: z.boolean().optional(),
      vibration: z.boolean().optional(),
      advancedQuotes: z.boolean().optional(),
      symbolLogos: z.boolean().optional(),
      accountInfoInBottomMenu: z.boolean().optional(),
      enableNews: z.boolean().optional(),
      tabletInterface: z.boolean().optional(),
      alwaysOnDisplay: z.boolean().optional(),
      lockScreen: z.boolean().optional(),
      mql5Login: z.string().max(80).nullable().optional(),
      eulaAcceptedVersion: z.string().min(1).max(64).nullable().optional(),
      eulaAcceptedAt: z.string().max(64).nullable().optional(),
    })
    .optional(),
});

const consentSchema = z.object({
  version: z.string().min(1).max(64),
  accepted: z.literal(true),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128),
});

function sanitizeUser(user: any) {
  const { passwordHash: _ph, ...safe } = user;
  return safe;
}

authRouter.post('/register', validateBody(registerSchema), async (req, res) => {
  try {
    const adminSettings = await store.getAdminSettings();
    if (!adminSettings.allowNewRegistrations) {
      res.status(403).json({ error: 'New registrations are currently disabled by the administrator.' });
      return;
    }

    const { email, fullName, password } = req.body as z.infer<typeof registerSchema>;
    const existing = await store.getUserByEmail(email);
    if (existing) {
      if (existing.authProvider === 'trade_deriv_oidc' || existing.externalUserId) {
        res.status(409).json({
          error: 'This email is managed by DERIV SVG LLC. Sign in via DERIV SVG LLC SSO instead of creating a separate password.',
        });
        return;
      }
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const user = await store.createUser({
      email,
      fullName,
      passwordHash: hashPassword(password),
      roleName: 'trader',
      status: 'active',
    });

    await revokePreviousSessionAndClearCookies(req, res, null);
    const jti = generateId();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString();
    await store.createSession({
      userId: user.id,
      tokenJti: jti,
      isAdminSession: false,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      expiresAt,
    });
    await store.updateUser(user.id, { lastLoginAt: new Date().toISOString() });
    await store.recordLoginActivity({
      userId: user.id,
      email: user.email,
      eventType: 'register',
      success: true,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      failureReason: null,
    });
    await store.createJournalLog({
      userId: user.id,
      accountId: null,
      source: 'Terminal',
      level: 'info',
      message: `Native library initialized`,
    });
    const welcomeMail = [
      { title: 'Risk warning', body: 'Trading leveraged CFDs and Forex carries high risk and may result in loss of capital.' },
      { title: 'Rent high-speed hosting for 24/7 automated trading', body: 'Run your trading robots and signal subscriptions continuously with low-latency VPS hosting.' },
      { title: 'Order your own robot according to your strategy', body: 'Commission custom Expert Advisors and technical indicators from experienced MQL5 developers.' },
      { title: 'Robots and indicators can improve your trading', body: 'Explore built-in oscillators, trend overlays, and automated strategies directly in the terminal.' },
      { title: 'Copy signals of successful traders', body: 'Monitor verified trading performance and subscribe to real-time execution signals.' },
      { title: 'Create your own trading app', body: 'Build custom indicators and trading utilities using MQL5 development tools.' },
      { title: 'Welcome to the trading platform', body: 'Your trading terminal profile is ready. Connect a broker server to begin monitoring markets and placing orders.' },
    ];
    for (const item of welcomeMail) {
      await store.createNotification({
        userId: user.id,
        title: item.title,
        body: item.body,
        category: 'system',
      });
    }

    const token = signToken(
      { sub: user.id, email: user.email, role: user.roleName, jti, isAdmin: false },
      60 * 60 * 24
    );
    const cookieAttrs = resolveSessionCookieAttributes(req);
    appendSetCookie(
      res,
      serializeCookie(OAUTH_SESSION_COOKIE, token, {
        maxAgeSeconds: 60 * 60 * 24,
        path: '/',
        httpOnly: true,
        ...cookieAttrs,
      })
    );
    res.status(201).json({ token, user: sanitizeUser(user) });
  } catch (err: any) {
    console.error('[Auth] Register error:', err);
    if (err?.code === '23505') {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const detail = err?.code === '42P01'
      ? 'Database tables are not initialized yet.'
      : err?.message
        ? String(err.message).slice(0, 140)
        : 'Registration failed';
    res.status(500).json({ error: `Registration failed: ${detail}` });
  }
});

authRouter.post('/login', validateBody(loginSchema), async (req, res) => {
  try {
    const { email, password, accountRef, isVirtual } = req.body as z.infer<typeof loginSchema>;

    // Authoritative broker-federated login when TRADEDERIV_AUTH_LOGIN_PATH is configured.
    // Never stores TRADE DERIV passwords and never falls back to local password DB on failure.
    if (tradeDerivClient.isDirectLoginConfigured()) {
      const authRes = await tradeDerivClient.verifyCustomerCredentials({
        email,
        password,
        ...(accountRef ? { accountRef } : {}),
        isVirtual: isVirtual ?? false,
      });

      if (!authRes.ok) {
        await store.recordLoginActivity({
          userId: null,
          email,
          eventType: 'login',
          success: false,
          ipAddress: req.ip ?? null,
          userAgent: req.headers['user-agent'] ?? null,
          failureReason: `DERIV SVG LLC auth rejected (${authRes.status})`,
        });
        res.status(authRes.status).json({ error: authRes.error });
        return;
      }

      await revokePreviousSessionAndClearCookies(req, res, authRes.externalUserId);
      const pa = authRes.primaryAccount;
      const { token, user, cfdAccount } = await provisionSsoUserAndSession({
        identity: {
          provider: 'trade_deriv_oidc',
          externalUserId: authRes.externalUserId,
          email: authRes.email,
          fullName: authRes.fullName,
          currency: pa?.currency ?? authRes.currency,
          leverage: pa?.leverage ?? authRes.leverage,
          accountRef: authRes.accountRef ?? pa?.accountRef,
          metat5AccountRef: authRes.accountRef ?? pa?.accountRef,
          cfdAccountId: authRes.cfdAccountId ?? pa?.cfdAccountId,
          accountNumber: authRes.accountNumber ?? pa?.accountNumber,
          serverName: pa?.server ?? undefined,
          isVirtual: typeof pa?.isVirtual === 'boolean' ? pa.isVirtual : (isVirtual ?? false),
          initialBalance: typeof pa?.balance === 'number' && Number.isFinite(pa.balance) ? pa.balance : undefined,
        },
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
      });

      const cookieAttrs = resolveSessionCookieAttributes(req);
      appendSetCookie(
        res,
        serializeCookie(OAUTH_SESSION_COOKIE, token, {
          maxAgeSeconds: 60 * 60 * 24,
          path: '/',
          httpOnly: true,
          ...cookieAttrs,
        })
      );

      // Open account-scoped broker event stream server-side (never expose stream JWT to browser)
      if (authRes.stream?.token || process.env.TRADEDERIV_WS_URL?.trim()) {
        tradeDerivWsClient.ensureUserStream({
          externalUserId: authRes.externalUserId,
          accountRef:
            authRes.accountRef ??
            pa?.accountRef ??
            cfdAccount.metat5AccountRef ??
            undefined,
          cfdAccountId: authRes.cfdAccountId ?? pa?.cfdAccountId ?? cfdAccount.cfdAccountId ?? undefined,
          accountNumber: authRes.accountNumber ?? pa?.accountNumber ?? cfdAccount.accountNumber,
          initialToken: authRes.stream?.token,
          expiresAt: authRes.stream?.expiresAt,
          expiresInSeconds: authRes.stream?.expiresInSeconds,
          wsUrl: authRes.stream?.wsUrl,
        });
      }

      const adminSettings = await store.getAdminSettings();
      res.json({
        token,
        user: sanitizeUser(user),
        account: store.sanitizeAccountForUser(cfdAccount, adminSettings.accountClassificationVisibility),
        brokerAuthority: 'trade_deriv',
        authMode: 'broker_federated',
      });
      return;
    }

    const user = await store.getUserByEmail(email);
    if (user && (user.authProvider === 'trade_deriv_oidc' || user.externalUserId)) {
      await store.recordLoginActivity({
        userId: user.id,
        email,
        eventType: 'login',
        success: false,
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
        failureReason: 'Direct login disabled for DERIV SVG LLC identity',
      });
      res.status(503).json({
        error:
          'Direct credential login federation to DERIV SVG LLC is not configured (set TRADEDERIV_BASE_URL and METAT5_HMAC_SECRET). Please sign in via DERIV SVG LLC SSO.',
      });
      return;
    }
    if (!user || !verifyPassword(password, user.passwordHash)) {
      await store.recordLoginActivity({
        userId: user?.id ?? null,
        email,
        eventType: 'login',
        success: false,
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
        failureReason: 'Invalid credentials',
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (user.status !== 'active') {
      await store.recordLoginActivity({
        userId: user.id,
        email: user.email,
        eventType: 'login',
        success: false,
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
        failureReason: `Account status: ${user.status}`,
      });
      res.status(403).json({ error: `Your account is ${user.status}. Contact support.` });
      return;
    }

    await revokePreviousSessionAndClearCookies(req, res, user.externalUserId ?? null);
    const jti = generateId();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString();
    await store.createSession({
      userId: user.id,
      tokenJti: jti,
      isAdminSession: false,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      expiresAt,
    });
    const now = new Date().toISOString();
    await store.updateUser(user.id, { lastLoginAt: now, lastActivityAt: now });
    await store.recordLoginActivity({
      userId: user.id,
      email: user.email,
      eventType: 'login',
      success: true,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      failureReason: null,
    });
    await store.createJournalLog({
      userId: user.id,
      accountId: null,
      source: 'Network',
      level: 'info',
      message: `Authorized session started for ${user.email}`,
    });

    const token = signToken(
      { sub: user.id, email: user.email, role: user.roleName, jti, isAdmin: false },
      60 * 60 * 24
    );
    const cookieAttrs = resolveSessionCookieAttributes(req);
    appendSetCookie(
      res,
      serializeCookie(OAUTH_SESSION_COOKIE, token, {
        maxAgeSeconds: 60 * 60 * 24,
        path: '/',
        httpOnly: true,
        ...cookieAttrs,
      })
    );
    res.json({ token, user: sanitizeUser(user) });
  } catch (err: any) {
    if (err instanceof AccountOwnershipMismatchError || err?.code === 'ACCOUNT_OWNERSHIP_MISMATCH') {
      res.status(403).json({
        error: err?.message || 'Account ownership mismatch.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
      return;
    }
    console.error('[Auth] Login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

authRouter.post('/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.auth?.jti) {
    await store.revokeSession(req.auth.jti);
  }
  if (req.auth?.sub) {
    const user = await store.getUserById(req.auth.sub);
    if (user?.externalUserId) {
      tradeDerivWsClient.stopUserStream(user.externalUserId);
    }
  }
  clearCookie(res, OAUTH_SESSION_COOKIE, '/', isSecureRequest(req), req);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = await store.getUserById(req.auth!.sub);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const adminSettings = await store.getAdminSettings();
  const sessions = await store.listSessions(user.id);
  res.json({
    user: sanitizeUser(user),
    accountClassificationVisibility: adminSettings.accountClassificationVisibility,
    activeSessions: sessions
      .filter((s) => !s.revokedAt && new Date(s.expiresAt).getTime() > Date.now())
      .map((s) => ({
        id: s.id,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        lastSeenAt: s.lastSeenAt,
        createdAt: s.createdAt,
      })),
  });
});

authRouter.patch(
  '/preferences',
  requireAuth,
  validateBody(prefsSchema),
  async (req: AuthenticatedRequest, res) => {
    const user = await store.getUserById(req.auth!.sub);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const body = req.body as z.infer<typeof prefsSchema>;
    const updated = await store.updateUser(user.id, {
      watchlistSymbols: body.watchlistSymbols ?? user.watchlistSymbols,
      preferences: body.preferences ? { ...user.preferences, ...body.preferences } : user.preferences,
    });
    res.json({ user: sanitizeUser(updated) });
  }
);

authRouter.post(
  '/consent',
  requireAuth,
  validateBody(consentSchema),
  async (req: AuthenticatedRequest, res) => {
    const user = await store.getUserById(req.auth!.sub);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const body = req.body as z.infer<typeof consentSchema>;
    const acceptedAt = new Date().toISOString();
    const updated = await store.updateUser(user.id, {
      preferences: {
        ...user.preferences,
        eulaAcceptedVersion: body.version,
        eulaAcceptedAt: acceptedAt,
      },
    });
    res.json({
      ok: true,
      eulaAcceptedVersion: body.version,
      eulaAcceptedAt: acceptedAt,
      user: sanitizeUser(updated ?? user),
    });
  }
);

authRouter.post(
  '/change-password',
  requireAuth,
  validateBody(changePasswordSchema),
  async (req: AuthenticatedRequest, res) => {
    const user = await store.getUserById(req.auth!.sub);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (user.authProvider === 'trade_deriv_oidc' || user.externalUserId) {
      res.status(403).json({
        error: 'Passwords for DERIV SVG LLC accounts are managed in DERIV SVG LLC and cannot be changed in METAT5.',
      });
      return;
    }
    const { currentPassword, newPassword } = req.body as z.infer<typeof changePasswordSchema>;
    if (!verifyPassword(currentPassword, user.passwordHash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    await store.updateUser(user.id, { passwordHash: hashPassword(newPassword) });
    await store.createJournalLog({
      userId: user.id,
      accountId: null,
      source: 'Security',
      level: 'info',
      message: 'Account password updated successfully.',
    });
    res.json({ ok: true });
  }
);
