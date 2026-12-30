import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getBrokerAdapter } from '../brokers/registry.ts';
import {
  requireAdmin,
  requirePermission,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  generateId,
  generateTicketNumber,
  hashPassword,
  signToken,
  verifyPassword,
} from '../services/crypto.ts';
import { marketData } from '../services/marketData.ts';
import { store } from '../services/store.ts';
import { wsHub } from '../ws/socketServer.ts';
import { adminEaRouter } from './adminEa.ts';

export const adminRouter = Router();

function safeCompareSecret(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const adminSetupSchema = z.object({
  email: z.string().email().max(255).optional().or(z.literal('')),
  fullName: z.string().min(2).max(120).optional().or(z.literal('')),
  password: z.string().min(10).max(128),
});

const adminLoginSchema = z.object({
  email: z.string().email().max(255).optional().or(z.literal('')),
  password: z.string().min(1).max(128),
});

// Check if initial admin setup is required (when ADMIN_PASSWORD env is unset and no super_admin exists)
adminRouter.get('/auth/status', async (_req, res) => {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  const hasAdmin = await store.hasAnyAdmin();
  res.json({
    setupRequired: !envPass && !hasAdmin,
    envAdminConfigured: Boolean(envPass),
  });
});

// One-time atomic bootstrap claim route when no admin exists and ADMIN_PASSWORD env var is unset
adminRouter.post('/auth/setup', validateBody(adminSetupSchema), async (req, res) => {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  const hasAdmin = await store.hasAnyAdmin();
  if (envPass || hasAdmin) {
    res.status(403).json({ error: 'Administrator account has already been initialized.' });
    return;
  }

  const body = req.body as z.infer<typeof adminSetupSchema>;
  const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const email = (body.email?.trim() || envEmail || 'admin@terminal.local').toLowerCase();
  const fullName = body.fullName?.trim() || 'Platform Administrator';
  const password = body.password;

  const existing = await store.getUserByEmail(email);
  let adminUser;
  if (existing) {
    adminUser = await store.updateUser(existing.id, {
      roleName: 'super_admin',
      passwordHash: hashPassword(password),
      status: 'active',
    });
  } else {
    adminUser = await store.createUser({
      email,
      fullName,
      passwordHash: hashPassword(password),
      roleName: 'super_admin',
      status: 'active',
    });
  }

  const jti = generateId();
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 8).toISOString();
  await store.createSession({
    userId: adminUser!.id,
    tokenJti: jti,
    isAdminSession: true,
    ipAddress: req.ip ?? null,
    userAgent: req.headers['user-agent'] ?? null,
    expiresAt,
  });

  await store.recordAuditLog({
    actorUserId: adminUser!.id,
    actorEmail: adminUser!.email,
    action: 'ADMIN_BOOTSTRAP_CLAIM',
    resourceType: 'user',
    resourceId: adminUser!.id,
    details: { method: 'first_run_claim' },
    ipAddress: req.ip ?? null,
  });

  const token = signToken(
    { sub: adminUser!.id, email: adminUser!.email, role: 'super_admin', jti, isAdmin: true },
    60 * 60 * 8
  );
  res.status(201).json({
    token,
    admin: {
      id: adminUser!.id,
      email: adminUser!.email,
      fullName: adminUser!.fullName,
      roleName: 'super_admin',
    },
  });
});

adminRouter.post('/auth/login', validateBody(adminLoginSchema), async (req, res) => {
  try {
    const { email, password } = req.body as z.infer<typeof adminLoginSchema>;
    const normalizedEmail = (email || '').trim().toLowerCase();
    const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const envPass = process.env.ADMIN_PASSWORD?.trim();

    let adminUser = normalizedEmail ? await store.getUserByEmail(normalizedEmail) : undefined;
    let authorized = false;
    let failureReason = 'Unauthorized admin login attempt';

    // 1. Check configured environment admin override first
    if (envPass && (!normalizedEmail || !envEmail || envEmail === normalizedEmail) && safeCompareSecret(password, envPass)) {
      authorized = true;
      const targetEmail = normalizedEmail || envEmail || 'admin@terminal.local';
      if (!adminUser) {
        adminUser = await store.getUserByEmail(targetEmail);
      }
      if (!adminUser) {
        adminUser = await store.createUser({
          email: targetEmail,
          fullName: 'Platform Administrator',
          passwordHash: hashPassword(envPass),
          roleName: 'super_admin',
          status: 'active',
        });
      } else if (adminUser.roleName !== 'super_admin') {
        adminUser = await store.updateUser(adminUser.id, { roleName: 'super_admin' });
      }
    }

    // 2. Otherwise verify DB admin password hash and admin role
    if (!authorized) {
      if (normalizedEmail && adminUser) {
        const isAdminRole =
          adminUser.roleName === 'super_admin' || adminUser.roleName === 'support_admin';
        if (isAdminRole && adminUser.status === 'active' && verifyPassword(password, adminUser.passwordHash)) {
          authorized = true;
        }
      } else if (!normalizedEmail) {
        const allUsers = await store.listUsers();
        const activeAdmins = allUsers.filter(
          (u) =>
            (u.roleName === 'super_admin' || u.roleName === 'support_admin') &&
            u.status === 'active'
        );
        const matches = activeAdmins.filter((u) => verifyPassword(password, u.passwordHash));
        if (matches.length === 1) {
          adminUser = matches[0];
          authorized = true;
        } else if (matches.length > 1) {
          failureReason = 'Ambiguous password-only admin login (multiple matching admins)';
        }
      }
    }

    if (!authorized || !adminUser) {
      await store.recordLoginActivity({
        userId: adminUser?.id ?? null,
        email: normalizedEmail || 'password-only-prompt',
        eventType: 'admin_login',
        success: false,
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
        failureReason,
      });
      await store.recordAuditLog({
        actorUserId: adminUser?.id ?? null,
        actorEmail: normalizedEmail || 'password-only-prompt',
        action: 'ADMIN_LOGIN_FAILED',
        resourceType: 'session',
        resourceId: null,
        details: { reason: failureReason },
        ipAddress: req.ip ?? null,
      });
      res.status(401).json({
        error:
          failureReason.includes('Ambiguous')
            ? 'Multiple administrator accounts match. Please enter your administrator email as well.'
            : 'Invalid administrator password or insufficient permissions.',
      });
      return;
    }

    const jti = generateId();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 8).toISOString();
    await store.createSession({
      userId: adminUser.id,
      tokenJti: jti,
      isAdminSession: true,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      expiresAt,
    });
    await store.updateUser(adminUser.id, { lastLoginAt: new Date().toISOString() });
    await store.recordLoginActivity({
      userId: adminUser.id,
      email: adminUser.email,
      eventType: 'admin_login',
      success: true,
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      failureReason: null,
    });
    await store.recordAuditLog({
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'ADMIN_LOGIN_SUCCESS',
      resourceType: 'session',
      resourceId: jti,
      details: { role: adminUser.roleName },
      ipAddress: req.ip ?? null,
    });

    const token = signToken(
      {
        sub: adminUser.id,
        email: adminUser.email,
        role: adminUser.roleName,
        jti,
        isAdmin: true,
      },
      60 * 60 * 8
    );

    res.json({
      token,
      admin: {
        id: adminUser.id,
        email: adminUser.email,
        fullName: adminUser.fullName,
        roleName: adminUser.roleName,
      },
    });
  } catch (err) {
    console.error('[AdminAuth] Login error:', err);
    res.status(500).json({ error: 'Administrator authentication failed' });
  }
});

// ---------------- PROTECTED ADMIN ENDPOINTS ----------------
adminRouter.use(requireAdmin);
adminRouter.use('/ea', adminEaRouter);

adminRouter.get('/dashboard', async (_req, res) => {
  const [users, accounts, positions, orders, history, sessions, brokers, servers, adminSettings, auditLogs] =
    await Promise.all([
      store.listUsers(),
      store.listAllAccounts(),
      store.listAllPositions(),
      store.listAllOrders(),
      store.listAllHistory(),
      store.listSessions(),
      store.listBrokers(),
      store.listServers(),
      store.getAdminSettings(),
      store.listAuditLogs(20),
    ]);

  const activeSessions = sessions.filter(
    (s) => !s.revokedAt && new Date(s.expiresAt).getTime() > Date.now()
  );

  res.json({
    metrics: {
      totalUsers: users.length,
      activeUsers: users.filter((u) => u.status === 'active').length,
      suspendedUsers: users.filter((u) => u.status === 'suspended').length,
      onlineSessions: activeSessions.length,
      totalAccounts: accounts.length,
      realAccounts: accounts.filter((a) => a.actualAccountType === 'real').length,
      demoAccounts: accounts.filter((a) => a.actualAccountType === 'demo').length,
      openPositions: positions.length,
      pendingOrders: orders.filter((o) => o.status === 'pending').length,
      executedDeals: history.length,
      totalBalanceUsd: Number(accounts.reduce((s, a) => s + a.balance, 0).toFixed(2)),
      totalEquityUsd: Number(accounts.reduce((s, a) => s + a.equity, 0).toFixed(2)),
    },
    systemHealth: {
      databaseEngine: store.isPostgresActive() ? 'Neon PostgreSQL' : 'Local Server Store (Dev Fallback)',
      metaApiBridgeConfigured: Boolean(process.env.METAAPI_TOKEN?.trim()),
      twelveDataConfigured: Boolean(process.env.TWELVEDATA_API_KEY?.trim()),
      activeBrokers: brokers.filter((b) => b.isActive).length,
      activeServers: servers.filter((s) => s.isActive).length,
      liveQuotesCount: marketData.getQuotes().length,
      uptimeSeconds: Math.round(process.uptime()),
    },
    adminSettings,
    recentAuditLogs: auditLogs,
  });
});

// ---------------- USERS CRUD ----------------
adminRouter.get('/users', requirePermission('admin:users:read'), async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const [userPage, sessions, accounts] = await Promise.all([
    store.listUsersPaginated({ page, limit, search }),
    store.listSessions(),
    store.listAllAccounts(),
  ]);
  const now = Date.now();
  res.json({
    users: userPage.items.map((u) => {
      const { passwordHash: _ph, ...safe } = u;
      const userSessions = sessions.filter(
        (s) => s.userId === u.id && !s.revokedAt && new Date(s.expiresAt).getTime() > now
      );
      return {
        ...safe,
        isOnline: userSessions.length > 0,
        activeSessionCount: userSessions.length,
        connectedAccountsCount: accounts.filter((a) => a.userId === u.id).length,
      };
    }),
    pagination: userPage.pagination,
  });
});

const createUserAdminSchema = z.object({
  email: z.string().email().max(255),
  fullName: z.string().min(2).max(120),
  password: z.string().min(8).max(128),
  roleName: z.enum(['trader', 'support_admin', 'super_admin']).default('trader'),
  status: z.enum(['active', 'suspended', 'pending']).default('active'),
});

adminRouter.post(
  '/users',
  requirePermission('admin:users:write'),
  validateBody(createUserAdminSchema),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as z.infer<typeof createUserAdminSchema>;
    const existing = await store.getUserByEmail(body.email);
    if (existing) {
      res.status(409).json({ error: 'Email already exists' });
      return;
    }
    const created = await store.createUser({
      email: body.email,
      fullName: body.fullName,
      passwordHash: hashPassword(body.password),
      roleName: body.roleName,
      status: body.status,
    });
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_CREATE_USER',
      resourceType: 'user',
      resourceId: created.id,
      details: { email: created.email, role: created.roleName },
      ipAddress: req.ip ?? null,
    });
    const { passwordHash: _ph, ...safe } = created;
    res.status(201).json({ user: safe });
  }
);

const updateUserAdminSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  email: z.string().email().max(255).optional(),
  roleName: z.enum(['trader', 'support_admin', 'super_admin']).optional(),
  status: z.enum(['active', 'suspended', 'pending']).optional(),
});

adminRouter.patch(
  '/users/:id',
  requirePermission('admin:users:write'),
  validateBody(updateUserAdminSchema),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as z.infer<typeof updateUserAdminSchema>;
    const updated = await store.updateUser(req.params.id, body);
    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (body.status === 'suspended') {
      await store.revokeAllUserSessions(updated.id);
    }
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_UPDATE_USER',
      resourceType: 'user',
      resourceId: updated.id,
      details: body,
      ipAddress: req.ip ?? null,
    });
    const { passwordHash: _ph, ...safe } = updated;
    res.json({ user: safe });
  }
);

adminRouter.post(
  '/users/:id/reset-password',
  requirePermission('admin:users:write'),
  validateBody(z.object({ newPassword: z.string().min(8).max(128) })),
  async (req: AuthenticatedRequest, res) => {
    const updated = await store.updateUser(req.params.id, {
      passwordHash: hashPassword((req.body as { newPassword: string }).newPassword),
    });
    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    await store.revokeAllUserSessions(updated.id);
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_RESET_PASSWORD',
      resourceType: 'user',
      resourceId: updated.id,
      details: { targetEmail: updated.email },
      ipAddress: req.ip ?? null,
    });
    res.json({ ok: true });
  }
);

adminRouter.post(
  '/users/:id/revoke-sessions',
  requirePermission('admin:users:write'),
  async (req: AuthenticatedRequest, res) => {
    await store.revokeAllUserSessions(req.params.id);
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_REVOKE_SESSIONS',
      resourceType: 'user',
      resourceId: req.params.id,
      details: {},
      ipAddress: req.ip ?? null,
    });
    res.json({ ok: true });
  }
);

adminRouter.delete(
  '/users/:id',
  requirePermission('admin:users:write'),
  async (req: AuthenticatedRequest, res) => {
    if (req.params.id === req.auth!.sub) {
      res.status(400).json({ error: 'Cannot delete your own active administrator account.' });
      return;
    }
    const deleted = await store.deleteUser(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_DELETE_USER',
      resourceType: 'user',
      resourceId: req.params.id,
      details: {},
      ipAddress: req.ip ?? null,
    });
    res.json({ ok: true });
  }
);

// ---------------- TRADING ACCOUNTS CRUD (ALWAYS SHOWS ACTUAL CLASSIFICATION) ----------------
adminRouter.get('/accounts', requirePermission('admin:accounts:read'), async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const userId = typeof req.query.userId === 'string' ? req.query.userId : undefined;

  const [accountPage, users] = await Promise.all([
    store.listAccountsPaginated({ page, limit, search, userId }),
    store.listUsers(),
  ]);
  const userMap = new Map(users.map((u) => [u.id, u]));
  res.json({
    accounts: accountPage.items.map((a) => {
      const { encryptedCredentials: _enc, ...safe } = a;
      const owner = userMap.get(a.userId);
      return {
        ...safe,
        ownerEmail: owner?.email ?? 'Unknown',
        ownerName: owner?.fullName ?? 'Unknown',
      };
    }),
    pagination: accountPage.pagination,
  });
});

const createAdminAccountSchema = z.object({
  userId: z.string().min(1),
  brokerId: z.string().min(1),
  serverId: z.string().min(1),
  accountNumber: z.string().min(2).max(64).optional(),
  accountName: z.string().min(1).max(120),
  actualAccountType: z.enum(['demo', 'real']),
  platform: z.enum(['mt4', 'mt5']).optional(),
  metaapiCloudType: z.enum(['cloud-g1', 'cloud-g2']).nullable().optional(),
  currency: z.string().min(3).max(6).default('USD'),
  leverage: z.number().int().min(1).max(2000).default(100),
  balance: z.number().min(0).max(100000000).default(10000),
});

adminRouter.post(
  '/accounts',
  requirePermission('admin:accounts:write'),
  validateBody(createAdminAccountSchema),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as z.infer<typeof createAdminAccountSchema>;
    const [owner, broker, server] = await Promise.all([
      store.getUserById(body.userId),
      store.getBrokerById(body.brokerId),
      store.getServerById(body.serverId),
    ]);
    if (!owner || !broker || !server) {
      res.status(404).json({ error: 'User, broker, or server not found.' });
      return;
    }

    const resolvedPlatform = body.platform ?? server.platform ?? 'mt5';
    const account = await store.createAccount({
      userId: owner.id,
      brokerId: broker.id,
      brokerName: broker.name,
      serverId: server.id,
      serverName: server.serverName,
      adapterType: broker.adapterType,
      accountNumber: body.accountNumber?.trim() || String(generateTicketNumber()).slice(0, 8),
      accountName: body.accountName,
      actualAccountType: body.actualAccountType,
      platform: resolvedPlatform,
      metaapiCloudType: body.metaapiCloudType ?? null,
      executionEngine: 'NONE',
      currency: body.currency,
      leverage: body.leverage,
      balance: body.balance,
      credit: 0,
      equity: body.balance,
      margin: 0,
      freeMargin: body.balance,
      marginLevel: 0,
      connectionStatus: 'connected',
      isActive: true,
      isSelected: false,
    });

    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_CREATE_ACCOUNT',
      resourceType: 'trading_account',
      resourceId: account.id,
      details: { userId: owner.id, actualAccountType: account.actualAccountType },
      ipAddress: req.ip ?? null,
    });

    res.status(201).json({ account });
  }
);

const updateAdminAccountSchema = z.object({
  accountName: z.string().min(1).max(120).optional(),
  actualAccountType: z.enum(['demo', 'real']).optional(),
  leverage: z.number().int().min(1).max(2000).optional(),
  balance: z.number().min(0).max(100000000).optional(),
  connectionStatus: z.enum(['connected', 'disconnected', 'error', 'connecting']).optional(),
  isActive: z.boolean().optional(),
});

adminRouter.patch(
  '/accounts/:id',
  requirePermission('admin:accounts:write'),
  validateBody(updateAdminAccountSchema),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as z.infer<typeof updateAdminAccountSchema>;
    const existing = await store.getAccountById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    const patch: any = { ...body };
    if (body.balance !== undefined) {
      patch.equity = body.balance;
      patch.freeMargin = Math.max(0, body.balance - existing.margin);
    }
    const updated = await store.updateAccount(req.params.id, patch);
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_UPDATE_ACCOUNT',
      resourceType: 'trading_account',
      resourceId: req.params.id,
      details: body,
      ipAddress: req.ip ?? null,
    });
    res.json({ account: updated });
  }
);

adminRouter.delete(
  '/accounts/:id',
  requirePermission('admin:accounts:write'),
  async (req: AuthenticatedRequest, res) => {
    const ok = await store.deleteAccount(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_DELETE_ACCOUNT',
      resourceType: 'trading_account',
      resourceId: req.params.id,
      details: {},
      ipAddress: req.ip ?? null,
    });
    res.json({ ok: true });
  }
);

// ---------------- TRADING ACTIVITY MONITOR ----------------
adminRouter.get('/trading', requirePermission('admin:accounts:read'), async (_req, res) => {
  const [positions, orders, history, users, accounts] = await Promise.all([
    store.listAllPositions(),
    store.listAllOrders(),
    store.listAllHistory(),
    store.listUsers(),
    store.listAllAccounts(),
  ]);
  const userMap = new Map(users.map((u) => [u.id, u.email]));
  const accMap = new Map(accounts.map((a) => [a.id, a]));

  res.json({
    positions: positions.map((p) => ({
      ...p,
      userEmail: userMap.get(p.userId) ?? 'Unknown',
      accountNumber: accMap.get(p.accountId)?.accountNumber ?? '',
      actualAccountType: accMap.get(p.accountId)?.actualAccountType ?? 'demo',
    })),
    orders: orders.map((o) => ({
      ...o,
      userEmail: userMap.get(o.userId) ?? 'Unknown',
      accountNumber: accMap.get(o.accountId)?.accountNumber ?? '',
    })),
    history: history.map((h) => ({
      ...h,
      userEmail: userMap.get(h.userId) ?? 'Unknown',
      accountNumber: accMap.get(h.accountId)?.accountNumber ?? '',
    })),
  });
});

adminRouter.post(
  '/positions/:id/close',
  requirePermission('admin:trading:manage'),
  async (req: AuthenticatedRequest, res) => {
    const pos = await store.getPositionById(req.params.id);
    if (!pos) {
      res.status(404).json({ error: 'Position not found' });
      return;
    }
    const acc = await store.getAccountById(pos.accountId);
    if (!acc) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    const adapter = getBrokerAdapter(acc.adapterType);
    const { history } = await adapter.closePosition({ account: acc, position: pos });
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_FORCE_CLOSE_POSITION',
      resourceType: 'open_position',
      resourceId: pos.id,
      details: { ticket: pos.ticketNumber, symbol: pos.symbol, profit: history.profit },
      ipAddress: req.ip ?? null,
    });
    wsHub.sendToUser(acc.userId, { type: 'trade:update', accountId: acc.id });
    res.json({ history });
  }
);

adminRouter.post(
  '/orders/:id/cancel',
  requirePermission('admin:trading:manage'),
  async (req: AuthenticatedRequest, res) => {
    const order = await store.getOrderById(req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const acc = await store.getAccountById(order.accountId);
    if (!acc) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    const adapter = getBrokerAdapter(acc.adapterType);
    const cancelled = await adapter.cancelPendingOrder(acc, order);
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_CANCEL_ORDER',
      resourceType: 'order',
      resourceId: order.id,
      details: { ticket: order.ticketNumber, symbol: order.symbol },
      ipAddress: req.ip ?? null,
    });
    wsHub.sendToUser(acc.userId, { type: 'trade:update', accountId: acc.id });
    res.json({ order: cancelled });
  }
);

// ---------------- BROKERS & SERVERS CRUD ----------------
adminRouter.get('/brokers', async (_req, res) => {
  const [brokers, servers] = await Promise.all([store.listBrokers(), store.listServers()]);
  res.json({ brokers, servers });
});

adminRouter.post(
  '/brokers',
  requirePermission('admin:settings:write'),
  validateBody(
    z.object({
      code: z.string().min(2).max(64),
      name: z.string().min(2).max(120),
      company: z.string().min(2).max(160),
      adapterType: z.enum(['metaapi', 'oanda', 'alpaca', 'paper_clearing']),
      website: z.string().max(255).default(''),
      requiresApiCredentials: z.boolean().default(true),
      isActive: z.boolean().default(true),
    })
  ),
  async (req: AuthenticatedRequest, res) => {
    const created = await store.createBroker(req.body);
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_CREATE_BROKER',
      resourceType: 'broker_provider',
      resourceId: created.id,
      details: { name: created.name },
      ipAddress: req.ip ?? null,
    });
    res.status(201).json({ broker: created });
  }
);

adminRouter.patch(
  '/brokers/:id',
  requirePermission('admin:settings:write'),
  async (req: AuthenticatedRequest, res) => {
    const updated = await store.updateBroker(req.params.id, req.body);
    if (!updated) {
      res.status(404).json({ error: 'Broker not found' });
      return;
    }
    res.json({ broker: updated });
  }
);

adminRouter.delete(
  '/brokers/:id',
  requirePermission('admin:settings:write'),
  async (req: AuthenticatedRequest, res) => {
    const ok = await store.deleteBroker(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Broker not found' });
      return;
    }
    res.json({ ok: true });
  }
);

adminRouter.post(
  '/servers',
  requirePermission('admin:settings:write'),
  validateBody(
    z.object({
      brokerId: z.string().min(1),
      serverName: z.string().min(2).max(120),
      displayName: z.string().min(2).max(160),
      classification: z.enum(['demo', 'real']),
      platform: z.enum(['mt4', 'mt5']).default('mt5'),
      region: z.string().min(2).max(64).default('Global'),
      latencyMs: z.number().int().min(1).max(2000).default(20),
      isActive: z.boolean().default(true),
    })
  ),
  async (req: AuthenticatedRequest, res) => {
    const created = await store.createServer(req.body);
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_CREATE_SERVER',
      resourceType: 'broker_server',
      resourceId: created.id,
      details: { serverName: created.serverName },
      ipAddress: req.ip ?? null,
    });
    res.status(201).json({ server: created });
  }
);

adminRouter.delete(
  '/servers/:id',
  requirePermission('admin:settings:write'),
  async (req: AuthenticatedRequest, res) => {
    const ok = await store.deleteServer(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    res.json({ ok: true });
  }
);

// ---------------- ROLES & PERMISSIONS CRUD ----------------
adminRouter.get('/roles', async (_req, res) => {
  const [roles, permissions] = await Promise.all([store.listRoles(), store.listPermissions()]);
  res.json({ roles, permissions });
});

adminRouter.post(
  '/roles',
  requirePermission('admin:settings:write'),
  validateBody(
    z.object({
      name: z.string().min(2).max(64),
      description: z.string().max(255).default(''),
      permissions: z.array(z.string()),
    })
  ),
  async (req: AuthenticatedRequest, res) => {
    const role = await store.createRole(req.body);
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_CREATE_ROLE',
      resourceType: 'role',
      resourceId: role.id,
      details: { name: role.name },
      ipAddress: req.ip ?? null,
    });
    res.status(201).json({ role });
  }
);

adminRouter.patch(
  '/roles/:id',
  requirePermission('admin:settings:write'),
  async (req: AuthenticatedRequest, res) => {
    const updated = await store.updateRole(req.params.id, req.body);
    if (!updated) {
      res.status(404).json({ error: 'Role not found' });
      return;
    }
    res.json({ role: updated });
  }
);

adminRouter.delete(
  '/roles/:id',
  requirePermission('admin:settings:write'),
  async (req: AuthenticatedRequest, res) => {
    const ok = await store.deleteRole(req.params.id);
    if (!ok) {
      res.status(400).json({ error: 'Role not found or is a protected system role.' });
      return;
    }
    res.json({ ok: true });
  }
);

// ---------------- GLOBAL ADMIN SETTINGS & ACCOUNT DISPLAY CONTROL ----------------
adminRouter.get('/settings', async (_req, res) => {
  const [adminSettings, appSettings] = await Promise.all([
    store.getAdminSettings(),
    store.listAppSettings(),
  ]);
  res.json({ adminSettings, appSettings });
});

adminRouter.patch(
  '/settings',
  requirePermission('admin:settings:write'),
  validateBody(
    z.object({
      accountClassificationVisibility: z.enum(['hide_classification', 'show_actual']).optional(),
      allowNewRegistrations: z.boolean().optional(),
      require2faForAdmins: z.boolean().optional(),
      maintenanceMode: z.boolean().optional(),
      maxAccountsPerUser: z.number().int().min(1).max(100).optional(),
    })
  ),
  async (req: AuthenticatedRequest, res) => {
    const updated = await store.updateAdminSettings(req.body, req.auth!.sub);
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_UPDATE_GLOBAL_SETTINGS',
      resourceType: 'admin_settings',
      resourceId: '1',
      details: req.body,
      ipAddress: req.ip ?? null,
    });
    // Broadcast visibility mode immediately to connected mobile terminals
    wsHub.broadcastAll({
      type: 'settings:visibility',
      accountClassificationVisibility: updated.accountClassificationVisibility,
    });
    res.json({ adminSettings: updated });
  }
);

adminRouter.put(
  '/app-settings',
  requirePermission('admin:settings:write'),
  validateBody(
    z.object({
      key: z.string().min(1).max(96),
      value: z.unknown(),
      description: z.string().max(255).default(''),
    })
  ),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as { key: string; value: unknown; description: string };
    const setting = await store.upsertAppSetting(body.key, body.value, body.description, req.auth!.sub);
    res.json({ setting });
  }
);

adminRouter.delete(
  '/app-settings/:key',
  requirePermission('admin:settings:write'),
  async (req, res) => {
    const ok = await store.deleteAppSetting(req.params.key);
    res.json({ ok });
  }
);

// ---------------- AUDIT LOGS & REPORT EXPORTS ----------------
adminRouter.get('/audit-logs', requirePermission('admin:audit:read'), async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));
  const action = typeof req.query.action === 'string' ? req.query.action : undefined;

  const [auditPage, loginActivity] = await Promise.all([
    store.listAuditLogsPaginated({ page, limit, action }),
    store.listLoginActivity(150),
  ]);
  res.json({
    auditLogs: auditPage.items,
    pagination: auditPage.pagination,
    loginActivity,
  });
});

adminRouter.get('/export', requirePermission('admin:audit:read'), async (req: AuthenticatedRequest, res) => {
  const type = String(req.query.type || 'audit');
  const format = String(req.query.format || 'csv');

  let rows: Array<Record<string, unknown>> = [];
  if (type === 'users') {
    rows = (await store.listUsers()).map(({ passwordHash: _ph, ...u }) => u as Record<string, unknown>);
  } else if (type === 'accounts') {
    rows = (await store.listAllAccounts()).map(
      ({ encryptedCredentials: _e, ...a }) => a as Record<string, unknown>
    );
  } else if (type === 'history') {
    rows = (await store.listAllHistory()).map((h) => ({ ...h }));
  } else {
    rows = (await store.listAuditLogs(500)).map((l) => ({ ...l }));
  }

  await store.recordAuditLog({
    actorUserId: req.auth!.sub,
    actorEmail: req.auth!.email,
    action: 'ADMIN_EXPORT_REPORT',
    resourceType: type,
    resourceId: null,
    details: { format, rowCount: rows.length },
    ipAddress: req.ip ?? null,
  });

  if (format === 'json') {
    res.setHeader('Content-Disposition', `attachment; filename="mt5-${type}-report.json"`);
    res.json({ exportedAt: new Date().toISOString(), type, count: rows.length, rows });
    return;
  }

  const headers = rows.length > 0 ? Object.keys(rows[0]) : ['empty'];
  const csvLines = [
    headers.join(','),
    ...rows.map((row) =>
      headers
        .map((h) => {
          const val = row[h];
          const str = typeof val === 'object' && val !== null ? JSON.stringify(val) : String(val ?? '');
          return `"${str.replace(/"/g, '""')}"`;
        })
        .join(',')
    ),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="mt5-${type}-report.csv"`);
  res.send(csvLines.join('\n'));
});
