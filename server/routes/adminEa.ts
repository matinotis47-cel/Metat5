import { Router } from 'express';
import { z } from 'zod';
import { metaApiAdapter } from '../brokers/metaapiAdapter.ts';
import { requirePermission, type AuthenticatedRequest } from '../middleware/auth.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  buildMt4PresetIni,
  buildMt5PresetSet,
  validateAndPrepareUploadedEa,
  verifyEx4Binary,
  verifyMq5Source,
} from '../services/eaBinary.ts';
import { eaRouter } from '../services/eaRouter.ts';
import { store } from '../services/store.ts';
import { strategyEngine } from '../services/strategyEngine.ts';
import { strategyEvaluator } from '../services/strategyEvaluator.ts';
import { wsHub } from '../ws/socketServer.ts';

export const adminEaRouter = Router();

const assignEaSchema = z.object({
  userId: z.string().min(1),
  brokerAccountId: z.string().min(1),
  eaId: z.string().optional().nullable(),
  executionEngine: z.enum(['METAAPI_G1', 'WINDOWS_VPS', 'BACKEND_METAAPI']).optional(),
  workerId: z.string().nullable().optional(),
  symbol: z.string().min(2).max(32).default('EURUSD'),
  timeframe: z.string().min(2).max(8).optional(),
  selectedStrategy: z.string().min(1).max(64).optional(),
  presetName: z.string().min(1).max(120).optional(),
  magicNumber: z.number().int().min(1000).max(2147483647).optional(),
});

const updateAssignmentSchema = z.object({
  executionEngine: z.enum(['METAAPI_G1', 'WINDOWS_VPS', 'BACKEND_METAAPI']).optional(),
  workerId: z.string().nullable().optional(),
  symbol: z.string().min(2).max(32).optional(),
  timeframe: z.string().min(2).max(8).optional(),
});

const updateStrategySchema = z.object({
  selectedStrategy: z.string().min(1).max(64),
  presetName: z.string().min(1).max(120).optional(),
});

const createStrategySchema = z.object({
  code: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, 'Strategy code must contain only letters, numbers, underscores, or hyphens.'),
  name: z.string().min(2).max(120),
  description: z.string().max(500).default(''),
  baseEngine: z.enum(['TREND', 'BREAKOUT', 'MEAN_REVERSION', 'MOMENTUM']),
  timeframe: z.string().min(2).max(8).default('M5'),
  allowedSymbols: z.array(z.string().min(2).max(32)).default([]),
  parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  riskDefaults: z.record(z.string(), z.union([z.number(), z.boolean()])).default({}),
  isActive: z.boolean().default(true),
});

const patchStrategySchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(500).optional(),
  baseEngine: z.enum(['NONE', 'TREND', 'BREAKOUT', 'MEAN_REVERSION', 'MOMENTUM']).optional(),
  timeframe: z.string().min(2).max(8).optional(),
  allowedSymbols: z.array(z.string().min(2).max(32)).optional(),
  parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  riskDefaults: z.record(z.string(), z.union([z.number(), z.boolean()])).optional(),
  isActive: z.boolean().optional(),
});

const uploadEaSchema = z.object({
  filename: z.string().min(5).max(160),
  contentBase64: z.string().min(16).max(8_000_000),
  name: z.string().min(2).max(120).optional(),
  version: z.string().min(1).max(32).optional(),
  description: z.string().max(500).optional(),
  defaultTimeframe: z.string().min(2).max(8).optional(),
  requiresDll: z.boolean().default(false),
  defaultParameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

const updateConfigSchema = z.object({
  presetName: z.string().min(1).max(120).default('XMT_Scalper_v3_Custom'),
  useEx4Defaults: z.boolean().default(true),
  parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

const updateRiskSchema = z.object({
  maxLotSize: z.number().min(0.01).max(100).optional(),
  maxOpenPositions: z.number().int().min(1).max(100).optional(),
  maxDailyLoss: z.number().min(1).max(1000000).optional(),
  maxDrawdownPct: z.number().min(0.5).max(100).optional(),
  maxSpreadPoints: z.number().int().min(1).max(1000).optional(),
  sessionStartUtc: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  sessionEndUtc: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  allowedSessions: z.array(z.string()).optional(),
  emergencyStop: z.boolean().optional(),
});

const registerWorkerAdminSchema = z.object({
  workerKey: z.string().min(3).max(96),
  hostname: z.string().min(2).max(160),
  region: z.string().min(2).max(64).default('Windows-VPS'),
  mt4TerminalPath: z.string().min(3).max(260).default('C:\\Program Files (x86)\\MetaTrader 4\\terminal.exe'),
  mt4DataDir: z.string().min(3).max(260).default('C:\\MT4Data'),
  osVersion: z.string().min(2).max(120).default('Windows Server 2022'),
});

adminEaRouter.get('/overview', requirePermission('admin:ea:read'), async (_req, res) => {
  const [
    registry,
    workers,
    assignments,
    configurations,
    riskSettings,
    deployments,
    logs,
    accounts,
    users,
    strategies,
    strategyVersions,
    instances,
    authorizations,
    heartbeats,
    tradeEvents,
  ] = await Promise.all([
    store.listEaRegistry(),
    store.listWorkerInstances(),
    store.listEaAssignments(),
    store.listEaConfigurations(),
    store.listRiskSettings(),
    store.listEaDeployments(),
    store.listEaExecutionLogs(undefined, 150),
    store.listAllAccounts(),
    store.listUsers(),
    store.listEaStrategies(),
    store.listEaStrategyVersions(),
    store.listEaInstances(),
    store.listEaAuthorizations(undefined, 100),
    store.listEaTerminalHeartbeats(undefined, 100),
    store.listEaTradeEvents(undefined, 150),
  ]);

  const rankingDash = await strategyEvaluator.getRankingsDashboard();

  const userMap = new Map(users.map((u) => [u.id, u]));
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const eaMap = new Map(registry.map((e) => [e.id, e]));
  const instMap = new Map(instances.map((i) => [i.brokerAccountId, i]));

  const ex4Verification = verifyEx4Binary();
  const mq5Verification = verifyMq5Source();

  const persistentStrategyWorkers = workers.filter(
    (w) =>
      w.workerKey.startsWith('backend-strategy-worker') ||
      (w.capabilities as Record<string, unknown> | undefined)?.engine === 'BACKEND_METAAPI'
  );
  const nowMs = Date.now();
  const onlineStrategyWorkers = persistentStrategyWorkers.filter(
    (w) =>
      w.status === 'online' &&
      w.lastHeartbeatAt &&
      nowMs - new Date(w.lastHeartbeatAt).getTime() < 2 * 60 * 1000
  );

  res.json({
    registry: registry.map(({ storageData: _sd, ...safeEa }) => safeEa),
    ex4Verification,
    mq5Verification,
    workers,
    persistentStrategyWorker: {
      configuredCount: persistentStrategyWorkers.length,
      onlineCount: onlineStrategyWorkers.length,
      online: onlineStrategyWorkers.length > 0,
      workers: persistentStrategyWorkers.map((w) => ({
        id: w.id,
        workerKey: w.workerKey,
        hostname: w.hostname,
        region: w.region,
        status: w.status,
        activeTerminals: w.activeTerminals,
        lastHeartbeatAt: w.lastHeartbeatAt,
      })),
    },
    strategies,
    strategyVersions,
    strategyRankings: rankingDash.rankings,
    strategyAlerts: rankingDash.alerts,
    strategyDisclaimer: rankingDash.disclaimer,
    instances,
    authorizations,
    heartbeats,
    tradeEvents,
    strategyEngineStatus: strategyEngine.getLastSummary(),
    metaApiConfigured: metaApiAdapter.isConfigured(),
    assignments: assignments.map((a) => {
      const acc = accMap.get(a.brokerAccountId);
      const user = userMap.get(a.userId);
      const ea = a.eaId ? eaMap.get(a.eaId) : undefined;
      const inst = instMap.get(a.brokerAccountId);
      return {
        ...a,
        userEmail: user?.email ?? 'Unknown',
        userName: user?.fullName ?? 'Unknown',
        accountNumber: acc?.accountNumber ?? '',
        brokerName: acc?.brokerName ?? '',
        serverName: acc?.serverName ?? '',
        platform: acc?.platform ?? 'mt5',
        actualAccountType: acc?.actualAccountType ?? 'demo',
        connectionStatus: acc?.connectionStatus ?? 'disconnected',
        metaapiCloudType: acc?.metaapiCloudType ?? null,
        eaName:
          ea?.name ??
          (a.executionEngine === 'BACKEND_METAAPI'
            ? `Backend Engine (${a.selectedStrategy})`
            : 'XMT Scalper EA v3.0'),
        eaPlatform: ea?.platform ?? (acc?.platform ?? 'mt5'),
        terminalConnected: inst?.terminalConnected ?? false,
        mqlTradeAllowed: inst?.mqlTradeAllowed ?? false,
        terminalTradeAllowed: inst?.terminalTradeAllowed ?? false,
        lastHeartbeatAt: inst?.lastHeartbeatAt ?? null,
        statusMessage: inst?.statusMessage ?? null,
      };
    }),
    configurations,
    riskSettings,
    deployments,
    logs,
    accounts: accounts.map(({ encryptedCredentials: _e, ...safe }) => ({
      ...safe,
      ownerEmail: userMap.get(safe.userId)?.email ?? 'Unknown',
      ownerName: userMap.get(safe.userId)?.fullName ?? 'Unknown',
    })),
    users: users.map(({ passwordHash: _ph, ...safe }) => safe),
  });
});

// ---------------- ADMIN STRATEGY INTELLIGENCE, RANKING & CRUD ----------------
adminEaRouter.get('/strategies/rankings', requirePermission('admin:ea:read'), async (_req, res) => {
  const dashboard = await strategyEvaluator.getRankingsDashboard();
  res.json(dashboard);
});

adminEaRouter.post(
  '/strategies/evaluate-all',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const evaluations = await strategyEvaluator.evaluateAllStrategies('manual');
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_EVALUATE_ALL_STRATEGIES',
        resourceType: 'ea_strategy',
        resourceId: null,
        details: { evaluatedCount: evaluations.length },
        ipAddress: req.ip ?? null,
      });
      const dashboard = await strategyEvaluator.getRankingsDashboard();
      res.json({ evaluations, ...dashboard });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to evaluate strategies.' });
    }
  }
);

adminEaRouter.get('/strategies', requirePermission('admin:ea:read'), async (_req, res) => {
  const strategies = await store.listEaStrategies();
  res.json({ strategies });
});

adminEaRouter.post(
  '/strategies',
  requirePermission('admin:ea:manage'),
  validateBody(createStrategySchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as z.infer<typeof createStrategySchema>;
      const strategy = await store.createEaStrategy({
        code: body.code.trim().toUpperCase(),
        name: body.name.trim(),
        description: body.description.trim(),
        baseEngine: body.baseEngine,
        timeframe: body.timeframe.trim().toUpperCase(),
        allowedSymbols: body.allowedSymbols.map((s) => s.trim().toUpperCase()),
        parameters: body.parameters,
        riskDefaults: body.riskDefaults,
        isActive: body.isActive,
        createdBy: req.auth!.sub,
      });
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_CREATE_STRATEGY',
        resourceType: 'ea_strategy',
        resourceId: strategy.id,
        details: { code: strategy.code, baseEngine: strategy.baseEngine },
        ipAddress: req.ip ?? null,
      });
      res.status(201).json({ strategy });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to create strategy.' });
    }
  }
);

adminEaRouter.patch(
  '/strategies/:idOrCode',
  requirePermission('admin:ea:manage'),
  validateBody(patchStrategySchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as z.infer<typeof patchStrategySchema>;
      const existing = await store.getEaStrategyByIdOrCode(req.params.idOrCode);
      if (!existing) {
        res.status(404).json({ error: 'Strategy not found.' });
        return;
      }

      const rulesModified =
        body.baseEngine !== undefined ||
        body.timeframe !== undefined ||
        body.allowedSymbols !== undefined ||
        body.parameters !== undefined ||
        body.riskDefaults !== undefined;

      const resetTimestamp = new Date().toISOString();
      const resetReason = 'Strategy rules/parameters modified; 48-hour forward demo testing timer reset.';
      const deactivated = body.isActive === false;
      const updated = await store.updateEaStrategy(existing.id, {
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.description !== undefined ? { description: body.description.trim() } : {}),
        ...(body.baseEngine !== undefined ? { baseEngine: body.baseEngine } : {}),
        ...(body.timeframe !== undefined ? { timeframe: body.timeframe.trim().toUpperCase() } : {}),
        ...(body.allowedSymbols !== undefined
          ? { allowedSymbols: body.allowedSymbols.map((s) => s.trim().toUpperCase()) }
          : {}),
        ...(body.parameters !== undefined ? { parameters: body.parameters } : {}),
        ...(body.riskDefaults !== undefined ? { riskDefaults: body.riskDefaults } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        ...(deactivated
          ? {
              classification: 'PAUSED',
              liveApproved: false,
              liveApprovedBy: null,
              liveApprovedAt: null,
              validationStatusReason: 'Strategy deactivated by administrator.',
            }
          : rulesModified
            ? {
                classification: 'INSUFFICIENT_EVIDENCE',
                liveApproved: false,
                liveApprovedBy: null,
                liveApprovedAt: null,
                demoTestStartedAt: null,
                demoTimerResetAt: resetTimestamp,
                demoTimerResetReason: resetReason,
                validationStatusReason: resetReason,
              }
            : {}),
      });
      if (!updated) {
        res.status(404).json({ error: 'Strategy not found.' });
        return;
      }
      if (!deactivated && rulesModified && existing.demoTestStartedAt) {
        await store.recordStrategyAlert({
          strategyId: updated.id,
          strategyCode: updated.code,
          severity: 'warn',
          alertType: 'demo_timer_reset',
          message: `${updated.name} (${updated.code}): ${resetReason}`,
          metricsSnapshot: { previousDemoStartAt: existing.demoTestStartedAt },
        });
      }
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_UPDATE_STRATEGY',
        resourceType: 'ea_strategy',
        resourceId: updated.id,
        details: { code: updated.code, ...body },
        ipAddress: req.ip ?? null,
      });
      res.json({ strategy: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update strategy.' });
    }
  }
);

adminEaRouter.post(
  '/strategies/:idOrCode/evaluate',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const evaluation = await strategyEvaluator.evaluateStrategy(req.params.idOrCode, {
        trigger: 'manual',
      });
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_EVALUATE_STRATEGY',
        resourceType: 'ea_strategy',
        resourceId: evaluation.strategyId,
        details: {
          code: evaluation.strategyCode,
          classification: evaluation.classification,
          compositeScore: evaluation.compositeScore,
        },
        ipAddress: req.ip ?? null,
      });
      res.json({ evaluation });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to evaluate strategy.' });
    }
  }
);

adminEaRouter.post(
  '/strategies/:idOrCode/live-approve',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const strategy = await store.getEaStrategyByIdOrCode(req.params.idOrCode);
      if (!strategy) {
        res.status(404).json({ error: 'Strategy not found.' });
        return;
      }
      if (strategy.baseEngine === 'NONE') {
        res.status(400).json({ error: 'Monitoring-only strategy (NONE) cannot be approved for live trading.' });
        return;
      }
      if (!strategy.isActive) {
        res.status(400).json({ error: `Strategy '${strategy.code}' is inactive.` });
        return;
      }
      if (strategy.classification !== 'ELIGIBLE') {
        const msg = `Cannot approve '${strategy.code}' for live trading: classification is '${strategy.classification}' (${strategy.validationStatusReason || 'mandatory backtest, OOS, and 48-hour (2-day) forward demo gates not met'}).`;
        await store.recordStrategyAlert({
          strategyId: strategy.id,
          strategyCode: strategy.code,
          severity: 'warn',
          alertType: 'promotion_blocked',
          message: msg,
          metricsSnapshot: { classification: strategy.classification },
        });
        res.status(400).json({ error: msg });
        return;
      }

      const updated = await store.updateEaStrategy(strategy.id, {
        liveApproved: true,
        liveApprovedBy: req.auth!.sub,
        liveApprovedAt: new Date().toISOString(),
      });
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_STRATEGY_LIVE_APPROVED',
        resourceType: 'ea_strategy',
        resourceId: strategy.id,
        details: { code: strategy.code },
        ipAddress: req.ip ?? null,
      });
      res.json({ strategy: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to approve strategy for live trading.' });
    }
  }
);

adminEaRouter.post(
  '/strategies/:idOrCode/live-revoke',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const strategy = await store.getEaStrategyByIdOrCode(req.params.idOrCode);
      if (!strategy) {
        res.status(404).json({ error: 'Strategy not found.' });
        return;
      }
      const updated = await store.updateEaStrategy(strategy.id, {
        liveApproved: false,
        liveApprovedBy: null,
        liveApprovedAt: null,
      });

      const [assignments, accounts] = await Promise.all([
        store.listEaAssignments(),
        store.listAllAccounts(),
      ]);
      const accMap = new Map(accounts.map((a) => [a.id, a]));
      for (const a of assignments) {
        if (a.selectedStrategy.toUpperCase() !== strategy.code.toUpperCase()) continue;
        const acc = accMap.get(a.brokerAccountId);
        if (acc?.actualAccountType === 'real' && (a.tradingEnabled || a.liveApproved)) {
          await store.updateEaAssignment(a.id, {
            tradingEnabled: false,
            liveApproved: false,
            runtimeState: 'MONITORING',
          });
          wsHub.sendToUser(acc.userId, { type: 'ea:update', accountId: acc.id });
        }
      }

      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_STRATEGY_LIVE_REVOKED',
        resourceType: 'ea_strategy',
        resourceId: strategy.id,
        details: { code: strategy.code },
        ipAddress: req.ip ?? null,
      });
      res.json({ strategy: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to revoke strategy live approval.' });
    }
  }
);

adminEaRouter.post(
  '/strategies/:idOrCode/pause',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const strategy = await store.getEaStrategyByIdOrCode(req.params.idOrCode);
      if (!strategy) {
        res.status(404).json({ error: 'Strategy not found.' });
        return;
      }
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 300)
          : `Paused by administrator (${req.auth!.email}).`;
      const updated = await store.updateEaStrategy(strategy.id, {
        classification: 'PAUSED',
        liveApproved: false,
        liveApprovedBy: null,
        liveApprovedAt: null,
        validationStatusReason: reason,
      });

      const [assignments, accounts] = await Promise.all([
        store.listEaAssignments(),
        store.listAllAccounts(),
      ]);
      const accMap = new Map(accounts.map((a) => [a.id, a]));
      for (const a of assignments) {
        if (a.selectedStrategy.toUpperCase() !== strategy.code.toUpperCase()) continue;
        const acc = accMap.get(a.brokerAccountId);
        if (acc && a.tradingEnabled) {
          await store.updateEaAssignment(a.id, {
            tradingEnabled: false,
            liveApproved: false,
            activationStatus: 'paused',
            runtimeState: 'PAUSED',
            pausedAt: new Date().toISOString(),
          });
          wsHub.sendToUser(acc.userId, { type: 'ea:update', accountId: acc.id });
        }
      }

      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_PAUSE_STRATEGY',
        resourceType: 'ea_strategy',
        resourceId: strategy.id,
        details: { code: strategy.code, reason },
        ipAddress: req.ip ?? null,
      });
      res.json({ strategy: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to pause strategy.' });
    }
  }
);

adminEaRouter.post(
  '/strategies/:idOrCode/resume',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const strategy = await store.getEaStrategyByIdOrCode(req.params.idOrCode);
      if (!strategy) {
        res.status(404).json({ error: 'Strategy not found.' });
        return;
      }
      // Clear manual PAUSED lock & re-evaluate objectively (never bypasses validation gates!)
      await store.updateEaStrategy(strategy.id, {
        isActive: true,
        classification: 'INSUFFICIENT_EVIDENCE',
        liveApproved: false,
        validationStatusReason: 'Resumed for validation review.',
      });
      const evaluation = await strategyEvaluator.evaluateStrategy(strategy.id, { trigger: 'manual' });
      const refreshed = await store.getEaStrategyByIdOrCode(strategy.id);
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_RESUME_STRATEGY',
        resourceType: 'ea_strategy',
        resourceId: strategy.id,
        details: { code: strategy.code, classification: evaluation.classification },
        ipAddress: req.ip ?? null,
      });
      res.json({ strategy: refreshed, evaluation });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to resume strategy.' });
    }
  }
);

adminEaRouter.post(
  '/alerts/:id/acknowledge',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    const alert = await store.acknowledgeStrategyAlert(req.params.id, req.auth!.sub);
    if (!alert) {
      res.status(404).json({ error: 'Strategy alert not found.' });
      return;
    }
    res.json({ alert });
  }
);

adminEaRouter.delete(
  '/strategies/:idOrCode',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const target = await store.getEaStrategyByIdOrCode(req.params.idOrCode);
      if (!target) {
        res.status(404).json({ error: 'Strategy not found.' });
        return;
      }
      const result = await store.deleteEaStrategy(target.id);
      if (!result.deleted) {
        res.status(400).json({ error: result.reason || 'Failed to delete strategy.' });
        return;
      }
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_DELETE_STRATEGY',
        resourceType: 'ea_strategy',
        resourceId: target.id,
        details: { code: target.code },
        ipAddress: req.ip ?? null,
      });
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to delete strategy.' });
    }
  }
);

// ---------------- EX4 / EX5 SECURE UPLOAD & MANAGEMENT ----------------
adminEaRouter.post(
  '/registry/upload',
  requirePermission('admin:ea:manage'),
  validateBody(uploadEaSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as z.infer<typeof uploadEaSchema>;
      const prepared = validateAndPrepareUploadedEa({
        filename: body.filename,
        contentBase64: body.contentBase64,
        name: body.name,
        version: body.version,
        description: body.description,
        defaultTimeframe: body.defaultTimeframe,
        requiresDll: body.requiresDll,
        defaultParameters: body.defaultParameters,
      });

      const existing = (await store.listEaRegistry()).find((e) => e.sha256 === prepared.sha256);
      if (existing) {
        res.status(409).json({
          error: `An identical EA binary (${existing.name}, SHA-256 ${prepared.sha256.slice(0, 12)}...) already exists.`,
        });
        return;
      }

      const created = await store.createEaRegistryEntry({
        ...prepared,
        isActive: true,
        uploadedBy: req.auth!.sub,
      });
      const { storageData: _omit, ...safeEa } = created;

      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_UPLOAD_EA_BINARY',
        resourceType: 'ea_registry',
        resourceId: created.id,
        details: {
          code: created.code,
          binaryFormat: created.binaryFormat,
          byteSize: created.byteSize,
          sha256: created.sha256,
          compatibleHosting: created.compatibleHosting,
        },
        ipAddress: req.ip ?? null,
      });
      res.status(201).json({ ea: safeEa });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'EA binary upload failed validation.' });
    }
  }
);

adminEaRouter.patch(
  '/registry/:id',
  requirePermission('admin:ea:manage'),
  validateBody(
    z.object({
      isActive: z.boolean().optional(),
      name: z.string().min(2).max(120).optional(),
      description: z.string().max(500).optional(),
      defaultTimeframe: z.string().min(2).max(8).optional(),
    })
  ),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, any>;
    const updated = await store.updateEaRegistryEntry(req.params.id, body);
    if (!updated) {
      res.status(404).json({ error: 'EA registry entry not found.' });
      return;
    }
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_UPDATE_EA_REGISTRY',
      resourceType: 'ea_registry',
      resourceId: updated.id,
      details: body,
      ipAddress: req.ip ?? null,
    });
    const { storageData: _omit, ...safe } = updated;
    res.json({ ea: safe });
  }
);

adminEaRouter.delete(
  '/registry/:id',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const target = await store.getEaById(req.params.id);
      if (!target) {
        res.status(404).json({ error: 'EA registry entry not found.' });
        return;
      }
      const assignments = await store.listEaAssignments();
      if (assignments.some((a) => a.eaId === target.id && a.activationStatus === 'active')) {
        res.status(400).json({
          error: `Cannot delete '${target.name}' while an active account assignment uses it. Pause or revoke first.`,
        });
        return;
      }
      const ok = await store.deleteEaRegistryEntry(target.id);
      if (!ok) {
        res.status(400).json({ error: 'Failed to delete EA entry.' });
        return;
      }
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_DELETE_EA_REGISTRY',
        resourceType: 'ea_registry',
        resourceId: target.id,
        details: { code: target.code, name: target.name },
        ipAddress: req.ip ?? null,
      });
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to delete EA registry entry.' });
    }
  }
);

adminEaRouter.get('/ex4-verify', requirePermission('admin:ea:read'), async (_req, res) => {
  const verification = verifyEx4Binary();
  const registry = (await store.listEaRegistry()).map(({ storageData: _sd, ...safeEa }) => safeEa);
  res.json({ verification, registry });
});

adminEaRouter.get('/compatibility', requirePermission('admin:ea:read'), async (req, res) => {
  const accountId = String(req.query.accountId || '');
  const eaId = String(req.query.eaId || 'XMT_SCALPER_V3');
  const preferred = typeof req.query.preferredEngine === 'string' ? (req.query.preferredEngine as any) : undefined;

  const [account, ea] = await Promise.all([
    store.getAccountById(accountId),
    store.getEaById(eaId),
  ]);
  if (!account || !ea) {
    res.status(404).json({ error: 'Account or EA not found' });
    return;
  }
  const compatibility = await eaRouter.validateEngineCompatibility(account, ea, preferred);
  res.json({ compatibility });
});

adminEaRouter.post(
  '/assignments',
  requirePermission('admin:ea:manage'),
  validateBody(assignEaSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as z.infer<typeof assignEaSchema>;
      const result = await eaRouter.assignEa({
        userId: body.userId,
        brokerAccountId: body.brokerAccountId,
        eaId: body.eaId,
        executionEngine: body.executionEngine,
        workerId: body.workerId ?? null,
        symbol: body.symbol,
        timeframe: body.timeframe,
        selectedStrategy: body.selectedStrategy,
        presetName: body.presetName,
        magicNumber: body.magicNumber,
        actor: {
          userId: req.auth!.sub,
          email: req.auth!.email,
          ipAddress: req.ip ?? null,
        },
      });
      res.status(201).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to assign EA.' });
    }
  }
);

adminEaRouter.patch(
  '/assignments/:id',
  requirePermission('admin:ea:manage'),
  validateBody(updateAssignmentSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as z.infer<typeof updateAssignmentSchema>;
      const existing = await store.getEaAssignmentById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'EA assignment not found.' });
        return;
      }
      const [account, ea] = await Promise.all([
        store.getAccountById(existing.brokerAccountId),
        existing.eaId ? store.getEaById(existing.eaId) : Promise.resolve(undefined),
      ]);
      if (!account) {
        res.status(404).json({ error: 'Assigned account not found.' });
        return;
      }

      let nextEngine = existing.executionEngine;
      let nextWorkerId = body.workerId !== undefined ? body.workerId : existing.workerId;
      if (body.executionEngine) {
        if (body.executionEngine === 'BACKEND_METAAPI') {
          if (ea && (ea.binaryFormat === 'ex4' || ea.binaryFormat === 'ex5')) {
            res.status(400).json({
              error: `Uploaded ${ea.binaryFormat.toUpperCase()} binaries must run via cloud MT4/MT5 hosting, not BACKEND_METAAPI.`,
            });
            return;
          }
          nextEngine = 'BACKEND_METAAPI';
          nextWorkerId = null;
        } else {
          if (!ea) {
            res.status(400).json({ error: 'EA binary metadata is required for METAAPI_G1 or WINDOWS_VPS.' });
            return;
          }
          const compat = await eaRouter.validateEngineCompatibility(
            account,
            ea,
            body.executionEngine,
            nextWorkerId
          );
          if (!compat.compatible || compat.selectedEngine === 'NONE') {
            res.status(400).json({ error: compat.reason });
            return;
          }
          nextEngine = compat.selectedEngine;
          nextWorkerId = compat.selectedEngine === 'WINDOWS_VPS' ? compat.workerId : null;
        }
      }

      const updated = await store.updateEaAssignment(existing.id, {
        executionEngine: nextEngine,
        workerId: nextWorkerId,
        symbol: body.symbol ? body.symbol.trim().toUpperCase() : existing.symbol,
        timeframe: body.timeframe ? body.timeframe.trim().toUpperCase() : existing.timeframe,
      });
      await store.updateAccount(account.id, { executionEngine: nextEngine });

      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_UPDATE_EA_ASSIGNMENT',
        resourceType: 'ea_assignment',
        resourceId: existing.id,
        details: body,
        ipAddress: req.ip ?? null,
      });
      wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment: updated });
      res.json({ assignment: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update EA assignment.' });
    }
  }
);

adminEaRouter.delete(
  '/assignments/:id',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await store.getEaAssignmentById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'EA assignment not found.' });
        return;
      }
      if (existing.activationStatus === 'active') {
        await eaRouter.revokeEa(existing.id, {
          userId: req.auth!.sub,
          email: req.auth!.email,
          ipAddress: req.ip ?? null,
        });
      }
      await store.deleteEaAssignment(existing.id);
      await store.updateAccount(existing.brokerAccountId, { executionEngine: 'NONE' });
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_DELETE_EA_ASSIGNMENT',
        resourceType: 'ea_assignment',
        resourceId: existing.id,
        details: { brokerAccountId: existing.brokerAccountId },
        ipAddress: req.ip ?? null,
      });
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to delete assignment.' });
    }
  }
);

adminEaRouter.put(
  '/configurations/:assignmentId',
  requirePermission('admin:ea:manage'),
  validateBody(updateConfigSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as z.infer<typeof updateConfigSchema>;
      const assignment = await store.getEaAssignmentById(req.params.assignmentId);
      if (!assignment) {
        res.status(404).json({ error: 'EA assignment not found.' });
        return;
      }

      const [account, ea] = await Promise.all([
        store.getAccountById(assignment.brokerAccountId),
        assignment.eaId ? store.getEaById(assignment.eaId) : Promise.resolve(undefined),
      ]);

      const presetIni =
        assignment.executionEngine === 'BACKEND_METAAPI'
          ? JSON.stringify(
              {
                strategy: assignment.selectedStrategy,
                symbol: assignment.symbol,
                timeframe: assignment.timeframe,
                ...body.parameters,
              },
              null,
              2
            )
          : ea?.platform === 'mt5'
          ? buildMt5PresetSet(body.presetName, body.parameters, {
              instanceId: assignment.instanceId,
              accountNumber: account?.accountNumber,
              serverName: account?.serverName,
              magicNumber: assignment.magicNumber,
              selectedStrategy: assignment.selectedStrategy,
            })
          : buildMt4PresetIni(body.useEx4Defaults, body.parameters);

      const config = await store.upsertEaConfiguration({
        assignmentId: assignment.id,
        brokerAccountId: assignment.brokerAccountId,
        userId: assignment.userId,
        presetName: body.presetName,
        useEx4Defaults: body.useEx4Defaults,
        parameters: body.parameters,
        presetIni,
        updatedBy: req.auth!.sub,
      });

      if (assignment.executionEngine === 'WINDOWS_VPS') {
        await store.enqueueWorkerCommand({
          workerId: assignment.workerId,
          assignmentId: assignment.id,
          brokerAccountId: assignment.brokerAccountId,
          userId: assignment.userId,
          commandType: 'configure',
          payload: {
            presetName: config.presetName,
            useEx4Defaults: config.useEx4Defaults,
            presetIni,
            version: config.version,
          },
        });
      }

      await store.recordEaExecutionLog({
        assignmentId: assignment.id,
        brokerAccountId: assignment.brokerAccountId,
        userId: assignment.userId,
        executionEngine: assignment.executionEngine,
        workerId: assignment.workerId,
        level: 'info',
        eventType: 'ea_config_updated',
        message: `Updated preset '${config.presetName}' v${config.version} (useEx4Defaults=${config.useEx4Defaults}).`,
        details: { version: config.version },
      });

      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_UPDATE_EA_CONFIG',
        resourceType: 'ea_configuration',
        resourceId: config.id,
        details: { assignmentId: assignment.id, version: config.version },
        ipAddress: req.ip ?? null,
      });

      res.json({ config });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to save EA configuration.' });
    }
  }
);

adminEaRouter.put(
  '/risk/:accountId',
  requirePermission('admin:ea:manage'),
  validateBody(updateRiskSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const account = await store.getAccountById(req.params.accountId);
      if (!account) {
        res.status(404).json({ error: 'Broker account not found.' });
        return;
      }
      const body = req.body as z.infer<typeof updateRiskSchema>;
      const riskSettings = await store.upsertRiskSettings(account.id, account.userId, body, req.auth!.sub);

      if (body.emergencyStop === true) {
        const assignment = await store.getEaAssignmentByAccountId(account.id);
        if (assignment && assignment.activationStatus !== 'emergency_stopped') {
          await eaRouter.emergencyStopEa(
            assignment.id,
            { userId: req.auth!.sub, email: req.auth!.email, ipAddress: req.ip ?? null },
            false
          );
        }
      }

      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_UPDATE_RISK_SETTINGS',
        resourceType: 'risk_settings',
        resourceId: riskSettings.id,
        details: { accountId: account.id, ...body },
        ipAddress: req.ip ?? null,
      });

      res.json({ riskSettings });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update risk settings.' });
    }
  }
);

adminEaRouter.post(
  '/assignments/:id/activate',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const result = await eaRouter.activateEa(req.params.id, {
        userId: req.auth!.sub,
        email: req.auth!.email,
        ipAddress: req.ip ?? null,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to activate EA.' });
    }
  }
);

adminEaRouter.post(
  '/assignments/:id/pause',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const assignment = await eaRouter.pauseEa(req.params.id, {
        userId: req.auth!.sub,
        email: req.auth!.email,
        ipAddress: req.ip ?? null,
      });
      res.json({ assignment });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to pause EA.' });
    }
  }
);

adminEaRouter.post(
  '/assignments/:id/resume',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const result = await eaRouter.resumeEa(req.params.id, {
        userId: req.auth!.sub,
        email: req.auth!.email,
        ipAddress: req.ip ?? null,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to resume EA.' });
    }
  }
);

adminEaRouter.post(
  '/assignments/:id/revoke',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const assignment = await eaRouter.revokeEa(req.params.id, {
        userId: req.auth!.sub,
        email: req.auth!.email,
        ipAddress: req.ip ?? null,
      });
      res.json({ assignment });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to revoke EA.' });
    }
  }
);

adminEaRouter.post(
  '/assignments/:id/emergency-stop',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const closePositions = req.body?.closeOpenPositions !== false;
      const result = await eaRouter.emergencyStopEa(
        req.params.id,
        {
          userId: req.auth!.sub,
          email: req.auth!.email,
          ipAddress: req.ip ?? null,
        },
        closePositions
      );
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Emergency stop failed.' });
    }
  }
);

adminEaRouter.put(
  '/assignments/:id/strategy',
  requirePermission('admin:ea:manage'),
  validateBody(updateStrategySchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as z.infer<typeof updateStrategySchema>;
      const assignment = await eaRouter.updateAccountStrategy({
        assignmentId: req.params.id,
        selectedStrategy: body.selectedStrategy,
        presetName: body.presetName,
        actor: {
          userId: req.auth!.sub,
          email: req.auth!.email,
          ipAddress: req.ip ?? null,
        },
      });
      res.json({ assignment });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update account strategy.' });
    }
  }
);

adminEaRouter.post(
  '/assignments/:id/approve-live',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const assignment = await eaRouter.setLiveTradingApproval({
        assignmentId: req.params.id,
        approved: true,
        actor: {
          userId: req.auth!.sub,
          email: req.auth!.email,
          ipAddress: req.ip ?? null,
        },
      });
      res.json({ assignment });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to approve live trading.' });
    }
  }
);

adminEaRouter.post(
  '/assignments/:id/revoke-live',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const assignment = await eaRouter.setLiveTradingApproval({
        assignmentId: req.params.id,
        approved: false,
        actor: {
          userId: req.auth!.sub,
          email: req.auth!.email,
          ipAddress: req.ip ?? null,
        },
      });
      res.json({ assignment });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to revoke live trading.' });
    }
  }
);

adminEaRouter.post(
  '/sync-broker/:accountId',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const account = await store.getAccountById(req.params.accountId);
      if (!account) {
        res.status(404).json({ error: 'Broker account not found.' });
        return;
      }
      if (account.adapterType !== 'metaapi') {
        res.status(400).json({
          error: `Account adapter is '${account.adapterType}'. Live broker snapshot sync via MetaApi SDK requires MetaApi connection; Windows VPS accounts sync automatically via worker heartbeats.`,
        });
        return;
      }
      const sync = await metaApiAdapter.syncAccountSnapshot(account);
      await store.recordAuditLog({
        actorUserId: req.auth!.sub,
        actorEmail: req.auth!.email,
        action: 'ADMIN_SYNC_METAAPI_ACCOUNT',
        resourceType: 'trading_account',
        resourceId: account.id,
        details: { ...sync },
        ipAddress: req.ip ?? null,
      });
      wsHub.sendToUser(account.userId, { type: 'trade:update', accountId: account.id });
      res.json({ sync });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Broker synchronization failed.' });
    }
  }
);

adminEaRouter.get('/workers', requirePermission('admin:ea:read'), async (_req, res) => {
  const workers = await store.listWorkerInstances();
  res.json({ workers });
});

adminEaRouter.post(
  '/workers',
  requirePermission('admin:ea:manage'),
  validateBody(registerWorkerAdminSchema),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as z.infer<typeof registerWorkerAdminSchema>;
    const worker = await store.upsertWorkerInstance({
      workerKey: body.workerKey,
      hostname: body.hostname,
      region: body.region,
      mt4TerminalPath: body.mt4TerminalPath,
      mt4DataDir: body.mt4DataDir,
      osVersion: body.osVersion,
      status: 'offline',
    });
    await store.recordAuditLog({
      actorUserId: req.auth!.sub,
      actorEmail: req.auth!.email,
      action: 'ADMIN_REGISTER_WORKER',
      resourceType: 'worker_instance',
      resourceId: worker.id,
      details: { workerKey: worker.workerKey, hostname: worker.hostname },
      ipAddress: req.ip ?? null,
    });
    res.status(201).json({ worker });
  }
);

adminEaRouter.delete(
  '/workers/:id',
  requirePermission('admin:ea:manage'),
  async (req: AuthenticatedRequest, res) => {
    const ok = await store.deleteWorkerInstance(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Worker not found.' });
      return;
    }
    res.json({ ok: true });
  }
);

adminEaRouter.post(
  '/assignments/:id/trading-permission',
  requirePermission('admin:ea:manage'),
  validateBody(z.object({ tradingEnabled: z.boolean() })),
  async (req: AuthenticatedRequest, res) => {
    try {
      const { tradingEnabled } = req.body as { tradingEnabled: boolean };
      const assignment = await eaRouter.setTradingPermission({
        assignmentId: req.params.id,
        tradingEnabled,
        actor: {
          userId: req.auth!.sub,
          email: req.auth!.email,
          ipAddress: req.ip ?? null,
        },
      });
      res.json({ assignment });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update automated trading permission.' });
    }
  }
);

adminEaRouter.post(
  '/engine/run-tick',
  requirePermission('admin:ea:manage'),
  async (_req, res) => {
    const summary = await strategyEngine.runTick();
    res.json({ summary });
  }
);

adminEaRouter.get('/logs', requirePermission('admin:ea:read'), async (req, res) => {
  const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : undefined;
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(500, Math.max(10, Number(req.query.limit || 200)));
  const result = await store.listEaExecutionLogsPaginated({ accountId, page, limit });
  res.json({ logs: result.items, pagination: result.pagination });
});
