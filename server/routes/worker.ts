import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { XmtRuntimeState, XmtStrategyType } from '../../db/schema.ts';
import { validateBody } from '../middleware/validate.ts';
import { generateTicketNumber, verifyWorkerSignature } from '../services/crypto.ts';
import { loadVerifiedEx4Buffer, verifyMq5Source } from '../services/eaBinary.ts';
import { marketData } from '../services/marketData.ts';
import { store } from '../services/store.ts';
import { strategyEngine } from '../services/strategyEngine.ts';
import { strategyEvaluator } from '../services/strategyEvaluator.ts';
import { wsHub } from '../ws/socketServer.ts';

export const workerRouter = Router();

const STRATEGY_CODE_TO_ENUM: Record<number, XmtStrategyType> = {
  0: 'NONE',
  1: 'TREND',
  2: 'BREAKOUT',
  3: 'MEAN_REVERSION',
  4: 'MOMENTUM',
};

const STRATEGY_ENUM_TO_CODE: Record<XmtStrategyType, number> = {
  NONE: 0,
  TREND: 1,
  BREAKOUT: 2,
  MEAN_REVERSION: 3,
  MOMENTUM: 4,
};

const RUNTIME_CODE_TO_ENUM: Record<number, XmtRuntimeState> = {
  0: 'INITIALIZING',
  1: 'WAITING_AUTHORIZATION',
  2: 'MONITORING',
  3: 'PAUSED',
  4: 'REVOKED',
  5: 'ERROR',
};

interface WorkerAuthenticatedRequest extends Request {
  workerKey?: string;
  rawBody?: string;
}

function requireWorkerAuth(req: WorkerAuthenticatedRequest, res: Response, next: NextFunction): void {
  const workerId = String(req.headers['x-worker-id'] || '').trim();
  const timestamp = String(req.headers['x-worker-timestamp'] || '').trim();
  const signature = String(req.headers['x-worker-signature'] || '').trim();

  if (!workerId || !timestamp || !signature) {
    res.status(401).json({ error: 'Missing worker HMAC authentication headers.' });
    return;
  }

  const rawBody =
    req.method === 'GET' || req.method === 'HEAD'
      ? ''
      : req.rawBody !== undefined
        ? req.rawBody
        : req.body && Object.keys(req.body).length > 0
          ? JSON.stringify(req.body)
          : '';

  if (!verifyWorkerSignature(workerId, timestamp, rawBody, signature)) {
    res.status(401).json({ error: 'Invalid or expired worker HMAC-SHA256 signature.' });
    return;
  }

  req.workerKey = workerId;
  next();
}

workerRouter.use(requireWorkerAuth);

const registerWorkerSchema = z.object({
  hostname: z.string().min(2).max(160),
  region: z.string().min(2).max(64).default('Windows-VPS'),
  mt4TerminalPath: z.string().min(3).max(260),
  mt4DataDir: z.string().min(3).max(260),
  osVersion: z.string().min(2).max(120).default('Windows Server 2022'),
  activeTerminals: z.number().int().min(0).max(500).default(0),
  capabilities: z.record(z.string(), z.unknown()).default({}),
});

workerRouter.post('/register', validateBody(registerWorkerSchema), async (req: WorkerAuthenticatedRequest, res) => {
  const body = req.body as z.infer<typeof registerWorkerSchema>;
  const worker = await store.upsertWorkerInstance({
    workerKey: req.workerKey!,
    hostname: body.hostname,
    region: body.region,
    mt4TerminalPath: body.mt4TerminalPath,
    mt4DataDir: body.mt4DataDir,
    osVersion: body.osVersion,
    status: 'online',
    activeTerminals: body.activeTerminals,
    capabilities: body.capabilities,
  });
  res.json({ worker });
});

const heartbeatSchema = z.object({
  hostname: z.string().min(2).max(160).optional(),
  activeTerminals: z.number().int().min(0).max(500).default(0),
  status: z.enum(['online', 'degraded', 'offline']).default('online'),
  capabilities: z.record(z.string(), z.unknown()).optional(),
});

workerRouter.post('/heartbeat', validateBody(heartbeatSchema), async (req: WorkerAuthenticatedRequest, res) => {
  const body = req.body as z.infer<typeof heartbeatSchema>;
  const existing = await store.getWorkerByKey(req.workerKey!);
  const worker = await store.upsertWorkerInstance({
    workerKey: req.workerKey!,
    hostname: body.hostname ?? existing?.hostname ?? req.workerKey!,
    region: existing?.region,
    mt4TerminalPath: existing?.mt4TerminalPath,
    mt4DataDir: existing?.mt4DataDir,
    osVersion: existing?.osVersion,
    status: body.status,
    activeTerminals: body.activeTerminals,
    capabilities: body.capabilities ?? existing?.capabilities ?? {},
  });

  const [pendingCommands, allAssignments, allConfigs, allRisks, allAccounts, allRegistry] = await Promise.all([
    store.listPendingWorkerCommands(worker.id),
    store.listEaAssignments(),
    store.listEaConfigurations(),
    store.listRiskSettings(),
    store.listAllAccounts(),
    store.listEaRegistry(),
  ]);

  const accMap = new Map(allAccounts.map((a) => [a.id, a]));
  const cfgMap = new Map(allConfigs.map((c) => [c.assignmentId, c]));
  const riskMap = new Map(allRisks.map((r) => [r.brokerAccountId, r]));
  const eaMap = new Map(allRegistry.map((e) => [e.id, e]));

  const workerAssignments = allAssignments
    .filter(
      (a) =>
        a.executionEngine === 'WINDOWS_VPS' &&
        (a.workerId === worker.id || a.workerId === null)
    )
    .map((a) => {
      const acc = accMap.get(a.brokerAccountId);
      const cfg = cfgMap.get(a.id);
      const risk = riskMap.get(a.brokerAccountId);
      const ea = a.eaId ? eaMap.get(a.eaId) : undefined;
      return {
        assignmentId: a.id,
        brokerAccountId: a.brokerAccountId,
        userId: a.userId,
        eaId: a.eaId,
        eaCode: ea?.code ?? null,
        binaryFormat: ea?.binaryFormat ?? null,
        binaryFilename: ea?.binaryFilename ?? null,
        expectedSha256: ea?.sha256 ?? null,
        downloadPath: ea ? `/api/worker/${ea.binaryFormat}/${encodeURIComponent(ea.code)}` : null,
        instanceId: a.instanceId,
        accountNumber: acc?.accountNumber ?? '',
        serverName: acc?.serverName ?? '',
        brokerName: acc?.brokerName ?? '',
        platform: acc?.platform ?? 'mt4',
        symbol: a.symbol,
        timeframe: a.timeframe,
        activationStatus: a.activationStatus,
        tradingEnabled: a.tradingEnabled,
        selectedStrategy: a.selectedStrategy,
        adminApproved: a.adminApproved,
        liveApproved: a.liveApproved,
        magicNumber: a.magicNumber,
        sessionLockToken: a.sessionLockToken,
        presetName: cfg?.presetName ?? a.presetName ?? 'XMT_Scalper_v3_Default',
        presetIni: cfg?.presetIni ?? '',
        riskSettings: risk ?? null,
      };
    });

  res.json({
    workerId: worker.id,
    serverTime: new Date().toISOString(),
    pendingCommands,
    assignments: workerAssignments,
  });
});

const commandAckSchema = z.object({
  commandId: z.string().min(1),
  deploymentId: z.string().optional(),
  assignmentId: z.string().optional(),
  status: z.enum(['acknowledged', 'failed']),
  ackMessage: z.string().max(1000),
  terminalConfirmed: z.boolean().default(false),
  confirmationDetails: z.record(z.string(), z.unknown()).default({}),
});

workerRouter.post('/command-ack', validateBody(commandAckSchema), async (req: WorkerAuthenticatedRequest, res) => {
  const body = req.body as z.infer<typeof commandAckSchema>;
  const worker = await store.getWorkerByKey(req.workerKey!);
  const cmd = await store.acknowledgeWorkerCommand(body.commandId, body.status, body.ackMessage);
  if (!cmd) {
    res.status(404).json({ error: 'Worker command not found.' });
    return;
  }

  const assignmentId = body.assignmentId || cmd.assignmentId;
  const assignment = await store.getEaAssignmentById(assignmentId);

  if (body.deploymentId) {
    if (body.status === 'acknowledged' && body.terminalConfirmed) {
      await store.updateEaDeployment(body.deploymentId, {
        status: 'confirmed_active',
        terminalConfirmed: true,
        targetRef: worker?.id ?? cmd.workerId ?? 'windows-vps',
        confirmationDetails: body.confirmationDetails,
        lastError: null,
        confirmedAt: new Date().toISOString(),
      });
    } else if (body.status === 'failed') {
      await store.updateEaDeployment(body.deploymentId, {
        status: 'failed',
        terminalConfirmed: false,
        confirmationDetails: body.confirmationDetails,
        lastError: body.ackMessage,
      });
    }
  }

  if (assignment) {
    if ((cmd.commandType === 'activate' || cmd.commandType === 'deploy') && body.status === 'acknowledged' && body.terminalConfirmed) {
      const [acc, ea] = await Promise.all([
        store.getAccountById(assignment.brokerAccountId),
        assignment.eaId ? store.getEaById(assignment.eaId) : Promise.resolve(undefined),
      ]);
      const allowAutoTrade =
        ea?.platform === 'mt5'
          ? assignment.selectedStrategy !== 'NONE' &&
            (acc?.actualAccountType !== 'real' || assignment.liveApproved)
          : true;

      await store.updateEaAssignment(assignment.id, {
        activationStatus: 'active',
        tradingEnabled: allowAutoTrade,
        adminApproved: true,
        runtimeState: 'MONITORING',
        workerId: worker?.id ?? assignment.workerId,
      });
    } else if (body.status === 'failed' && (cmd.commandType === 'deploy' || cmd.commandType === 'activate')) {
      await store.updateEaAssignment(assignment.id, {
        activationStatus: 'inactive',
        tradingEnabled: false,
        runtimeState: 'ERROR',
      });
    }

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: assignment.brokerAccountId,
      userId: assignment.userId,
      executionEngine: 'WINDOWS_VPS',
      workerId: worker?.id ?? assignment.workerId,
      level: body.status === 'failed' ? 'error' : 'info',
      eventType: `worker_cmd_${cmd.commandType}_${body.status}`,
      message: body.ackMessage,
      details: {
        commandId: cmd.id,
        terminalConfirmed: body.terminalConfirmed,
        ...body.confirmationDetails,
      },
    });

    wsHub.sendToUser(assignment.userId, { type: 'ea:update', accountId: assignment.brokerAccountId });
  }

  res.json({ ok: true, command: cmd });
});

const syncAccountSchema = z.object({
  brokerAccountId: z.string().min(1),
  balance: z.number(),
  equity: z.number(),
  margin: z.number().min(0),
  freeMargin: z.number(),
  connectionStatus: z.enum(['connected', 'disconnected', 'error']).default('connected'),
  positions: z
    .array(
      z.object({
        externalPositionId: z.string().min(1),
        symbol: z.string().min(2),
        side: z.enum(['buy', 'sell']),
        volume: z.number().positive(),
        openPrice: z.number().positive(),
        currentPrice: z.number().positive(),
        stopLoss: z.number().nullable().optional(),
        takeProfit: z.number().nullable().optional(),
        swap: z.number().default(0),
        commission: z.number().default(0),
        profit: z.number().default(0),
        comment: z.string().default('XMT Scalper v3.0'),
        openedAt: z.string().optional(),
      })
    )
    .default([]),
  closedDeals: z
    .array(
      z.object({
        externalDealId: z.string().min(1),
        symbol: z.string().min(2),
        side: z.enum(['buy', 'sell']),
        volume: z.number().positive(),
        openPrice: z.number().positive(),
        closePrice: z.number().positive(),
        stopLoss: z.number().nullable().optional(),
        takeProfit: z.number().nullable().optional(),
        swap: z.number().default(0),
        commission: z.number().default(0),
        profit: z.number().default(0),
        comment: z.string().default('XMT Scalper v3.0'),
        openedAt: z.string(),
        closedAt: z.string(),
      })
    )
    .default([]),
});

workerRouter.post('/sync', validateBody(syncAccountSchema), async (req: WorkerAuthenticatedRequest, res) => {
  const body = req.body as z.infer<typeof syncAccountSchema>;
  const account = await store.getAccountById(body.brokerAccountId);
  if (!account) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  const assignment = await store.getEaAssignmentByAccountId(account.id);
  if (!assignment || assignment.executionEngine !== 'WINDOWS_VPS') {
    res.status(403).json({
      error: 'Sync rejected: account is not bound to WINDOWS_VPS execution engine.',
    });
    return;
  }

  // Idempotent open positions sync keyed strictly on externalPositionId (prevents duplicate orders after VPS restarts)
  const existingPositions = await store.listPositionsByAccount(account.id);
  const incomingIds = new Set<string>();

  for (const pos of body.positions) {
    incomingIds.add(pos.externalPositionId);
    const existing = existingPositions.find((p) => p.externalPositionId === pos.externalPositionId);
    if (existing) {
      await store.updatePosition(existing.id, {
        currentPrice: pos.currentPrice,
        stopLoss: pos.stopLoss ?? null,
        takeProfit: pos.takeProfit ?? null,
        swap: pos.swap,
        profit: pos.profit,
      });
    } else {
      const ticketNum = Number(pos.externalPositionId) || generateTicketNumber();
      const order = await store.createOrder({
        ticketNumber: ticketNum,
        accountId: account.id,
        userId: account.userId,
        symbol: pos.symbol.toUpperCase(),
        side: pos.side,
        type: 'market',
        volume: pos.volume,
        requestedPrice: pos.openPrice,
        stopLoss: pos.stopLoss ?? null,
        takeProfit: pos.takeProfit ?? null,
        deviation: 10,
        comment: pos.comment,
        status: 'filled',
        externalOrderId: pos.externalPositionId,
        filledPrice: pos.openPrice,
        filledAt: pos.openedAt ?? new Date().toISOString(),
      });
      await store.createPosition({
        ticketNumber: ticketNum,
        accountId: account.id,
        userId: account.userId,
        orderId: order.id,
        symbol: pos.symbol.toUpperCase(),
        side: pos.side,
        volume: pos.volume,
        openPrice: pos.openPrice,
        currentPrice: pos.currentPrice,
        stopLoss: pos.stopLoss ?? null,
        takeProfit: pos.takeProfit ?? null,
        swap: pos.swap,
        commission: pos.commission,
        profit: pos.profit,
        comment: pos.comment,
        externalPositionId: pos.externalPositionId,
      });
    }
  }

  for (const lp of existingPositions) {
    if (lp.externalPositionId && !incomingIds.has(lp.externalPositionId)) {
      await store.deletePosition(lp.id);
    }
  }

  // Idempotent history deal ingestion keyed on ticket number / closed timestamp
  const existingHistory = await store.listHistoryByAccount(account.id);
  for (const deal of body.closedDeals) {
    const numericDeal = Number(deal.externalDealId);
    const alreadySaved = existingHistory.some(
      (h) =>
        (Number.isFinite(numericDeal) && h.dealTicket === numericDeal) ||
        (h.symbol === deal.symbol.toUpperCase() && h.closedAt === deal.closedAt && h.openPrice === deal.openPrice)
    );
    if (!alreadySaved) {
      await store.createHistoryRecord({
        dealTicket: Number.isFinite(numericDeal) && numericDeal > 0 ? numericDeal : generateTicketNumber(),
        orderTicket: Number.isFinite(numericDeal) && numericDeal > 0 ? numericDeal : generateTicketNumber(),
        positionTicket: Number.isFinite(numericDeal) && numericDeal > 0 ? numericDeal : generateTicketNumber(),
        accountId: account.id,
        userId: account.userId,
        symbol: deal.symbol.toUpperCase(),
        side: deal.side,
        entryType: 'out',
        volume: deal.volume,
        openPrice: deal.openPrice,
        closePrice: deal.closePrice,
        stopLoss: deal.stopLoss ?? null,
        takeProfit: deal.takeProfit ?? null,
        swap: deal.swap,
        commission: deal.commission,
        profit: deal.profit,
        comment: deal.comment,
        openedAt: deal.openedAt,
        closedAt: deal.closedAt,
      });
    }
  }

  const marginLevel = body.margin > 0 ? Number(((body.equity / body.margin) * 100).toFixed(2)) : 0;
  await store.updateAccount(account.id, {
    balance: body.balance,
    equity: body.equity,
    margin: body.margin,
    freeMargin: body.freeMargin,
    marginLevel,
    connectionStatus: body.connectionStatus,
  });

  wsHub.sendToUser(account.userId, { type: 'trade:update', accountId: account.id });
  res.json({ ok: true, syncedPositions: body.positions.length, syncedDeals: body.closedDeals.length });
});

const workerLogSchema = z.object({
  assignmentId: z.string().nullable().optional(),
  brokerAccountId: z.string().min(1),
  level: z.enum(['info', 'warn', 'error']).default('info'),
  eventType: z.string().min(2).max(64),
  message: z.string().min(1).max(1000),
  details: z.record(z.string(), z.unknown()).default({}),
});

workerRouter.post('/logs', validateBody(workerLogSchema), async (req: WorkerAuthenticatedRequest, res) => {
  const body = req.body as z.infer<typeof workerLogSchema>;
  const account = await store.getAccountById(body.brokerAccountId);
  if (!account) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  const worker = await store.getWorkerByKey(req.workerKey!);
  const log = await store.recordEaExecutionLog({
    assignmentId: body.assignmentId ?? null,
    brokerAccountId: account.id,
    userId: account.userId,
    executionEngine: 'WINDOWS_VPS',
    workerId: worker?.id ?? null,
    level: body.level,
    eventType: body.eventType,
    message: body.message,
    details: body.details,
  });
  res.status(201).json({ log });
});

workerRouter.get('/ex4/:code', async (req: WorkerAuthenticatedRequest, res) => {
  const ea = await store.getEaById(req.params.code, true);
  if (!ea || ea.binaryFormat !== 'ex4') {
    res.status(404).json({ error: 'EX4 EA not found in registry.' });
    return;
  }
  if (!ea.isActive) {
    res.status(403).json({ error: 'EA is deactivated by administrator.' });
    return;
  }

  let buffer: Buffer;
  let sha256: string;
  if (ea.storageData) {
    buffer = Buffer.from(ea.storageData, 'base64');
    sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    if (sha256 !== ea.sha256) {
      res.status(500).json({ error: 'Stored EX4 integrity mismatch.' });
      return;
    }
  } else {
    const loaded = loadVerifiedEx4Buffer(ea.assetPath, ea.sha256);
    buffer = loaded.buffer;
    sha256 = loaded.verification.sha256;
  }

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${ea.binaryFilename}"`);
  res.setHeader('X-EA-SHA256', sha256);
  res.setHeader('X-EA-Code', ea.code);
  res.send(buffer);
});

workerRouter.get('/ex5/:code', async (req: WorkerAuthenticatedRequest, res) => {
  const ea = await store.getEaById(req.params.code, true);
  if (!ea || ea.binaryFormat !== 'ex5' || !ea.storageData) {
    res.status(404).json({ error: 'Uploaded EX5 EA binary not found in registry.' });
    return;
  }
  if (!ea.isActive) {
    res.status(403).json({ error: 'EA is deactivated by administrator.' });
    return;
  }
  const buffer = Buffer.from(ea.storageData, 'base64');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  if (sha256 !== ea.sha256) {
    res.status(500).json({ error: 'Stored EX5 integrity mismatch.' });
    return;
  }

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${ea.binaryFilename}"`);
  res.setHeader('X-EA-SHA256', sha256);
  res.setHeader('X-EA-Code', ea.code);
  res.send(buffer);
});

workerRouter.get('/mq5/:code', async (req: WorkerAuthenticatedRequest, res) => {
  const ea = await store.getEaById(req.params.code);
  if (!ea || ea.binaryFormat !== 'mq5') {
    res.status(404).json({ error: 'Native MT5 EA source not found in registry.' });
    return;
  }
  const mq5Check = verifyMq5Source(ea.assetPath);
  if (!mq5Check.verified) {
    res.status(500).json({ error: mq5Check.error || 'MT5 source verification failed.' });
    return;
  }
  const sourceText = fs.readFileSync(mq5Check.resolvedPath, 'utf8');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${ea.binaryFilename}"`);
  res.setHeader('X-EA-SHA256', mq5Check.sha256);
  res.setHeader('X-EA-Code', ea.code);
  res.send(sourceText);
});

// ==================== NATIVE MT5 EA CONTROL-PLANE ENDPOINTS ====================

const mt5AuthorizeSchema = z.object({
  instanceId: z.string().min(1),
  login: z.union([z.number(), z.string()]),
  server: z.string().min(1),
  accountEnvironment: z.number().int().min(0).max(3).default(0),
});

workerRouter.post('/mt5/authorize', validateBody(mt5AuthorizeSchema), async (req: WorkerAuthenticatedRequest, res) => {
  const body = req.body as z.infer<typeof mt5AuthorizeSchema>;
  const loginStr = String(body.login).trim();

  let instance = await store.getEaInstanceByInstanceId(body.instanceId);
  let assignment = instance ? await store.getEaAssignmentById(instance.assignmentId) : undefined;
  let account = assignment ? await store.getAccountById(assignment.brokerAccountId) : undefined;

  if (!assignment || !account) {
    const allAccounts = await store.listAllAccounts();
    const matched = allAccounts.find(
      (a) =>
        a.platform === 'mt5' &&
        a.accountNumber === loginStr &&
        a.serverName.toLowerCase() === body.server.trim().toLowerCase()
    );
    if (matched) {
      account = matched;
      assignment = await store.getEaAssignmentByAccountId(matched.id);
      if (assignment) {
        instance = await store.getEaInstanceByAccountId(matched.id);
      }
    }
  }

  if (!account || !assignment) {
    res.json({
      authorized: false,
      adminApproved: false,
      liveApproved: false,
      tradingEnabled: false,
      paused: false,
      revoked: true,
      selectedStrategyCode: 0,
      reason: 'No EA assignment found for this MT5 terminal identity.',
    });
    return;
  }

  // Strict Terminal Identity Lock: refuse cross-account token or credential drift
  if (
    account.accountNumber !== loginStr ||
    account.serverName.toLowerCase() !== body.server.trim().toLowerCase()
  ) {
    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: 'WINDOWS_VPS',
      workerId: assignment.workerId,
      level: 'error',
      eventType: 'mt5_identity_mismatch',
      message: `MT5 identity verification failed for instance ${body.instanceId} (got login=${loginStr} server=${body.server}, expected ${account.accountNumber}/${account.serverName}).`,
      details: { instanceId: body.instanceId, login: loginStr, server: body.server },
    });
    res.json({
      authorized: false,
      adminApproved: false,
      liveApproved: false,
      tradingEnabled: false,
      paused: false,
      revoked: true,
      selectedStrategyCode: 0,
      reason: 'Account identity verification failed.',
    });
    return;
  }

  const [risk, cfg, strategyRec] = await Promise.all([
    store.getRiskSettingsByAccount(account.id),
    store.getEaConfigurationByAssignment(assignment.id),
    store.getEaStrategyByIdOrCode(assignment.selectedStrategy),
  ]);

  const paused = assignment.activationStatus === 'paused';
  const revoked =
    assignment.activationStatus === 'revoked' || assignment.activationStatus === 'emergency_stopped';
  const authorized = assignment.activationStatus === 'active' && assignment.adminApproved && !revoked;
  const strategyElig = await strategyEvaluator.validateStrategyEligibilityForAccount(
    assignment.selectedStrategy,
    account
  );
  const liveApproved =
    (account.actualAccountType === 'real' ? assignment.liveApproved : true) && strategyElig.allowed;
  const effectiveEngine = strategyRec?.baseEngine ?? assignment.selectedStrategy;
  const selectedStrategyCode = STRATEGY_ENUM_TO_CODE[effectiveEngine] ?? 0;

  const tradingEnabled =
    authorized &&
    !paused &&
    !revoked &&
    !(risk?.emergencyStop ?? false) &&
    selectedStrategyCode > 0 &&
    liveApproved &&
    strategyElig.allowed &&
    account.isActive;

  const params = cfg?.parameters ?? {};

  res.json({
    authorized,
    adminApproved: assignment.adminApproved,
    liveApproved,
    tradingEnabled,
    paused,
    revoked,
    selectedStrategyCode,
    maxLotSize: risk?.maxLotSize ?? 0.5,
    maxOpenPositions: risk?.maxOpenPositions ?? 3,
    maxDailyLoss: risk?.maxDailyLoss ?? 250.0,
    maxDrawdownPct: risk?.maxDrawdownPct ?? 10.0,
    maxSpreadPoints: risk?.maxSpreadPoints ?? 30,
    emergencyStop: risk?.emergencyStop ?? false,
    fixedLotSize: Number(params.fixedLotSize ?? params.FixedLotSize ?? 0.01),
    riskPerTradePct: Number(params.riskPerTradePct ?? params.RiskPerTradePct ?? 0.5),
    stopLossPoints: Number(params.stopLossPoints ?? params.StopLossPoints ?? 150),
    takeProfitPoints: Number(params.takeProfitPoints ?? params.TakeProfitPoints ?? 300),
    trailingStopPoints: Number(params.trailingStopPoints ?? params.TrailingStopPoints ?? 80),
    fastEmaPeriod: Number(params.fastEmaPeriod ?? params.FastEmaPeriod ?? 12),
    slowEmaPeriod: Number(params.slowEmaPeriod ?? params.SlowEmaPeriod ?? 26),
    rsiPeriod: Number(params.rsiPeriod ?? params.RsiPeriod ?? 14),
    breakoutLookback: Number(params.breakoutLookback ?? params.BreakoutLookback ?? 20),
  });
});

const mt5HeartbeatSchema = z.object({
  instanceId: z.string().min(1),
  login: z.union([z.number(), z.string()]),
  server: z.string().optional().default(''),
  runtimeState: z.number().int().min(0).max(5).default(2),
  selectedStrategyCode: z.number().int().min(0).max(4).default(0),
  balance: z.number(),
  equity: z.number(),
  margin: z.number().min(0),
  freeMargin: z.number(),
  terminalConnected: z.boolean().default(true),
  mqlTradeAllowed: z.boolean().default(false),
  terminalTradeAllowed: z.boolean().default(false),
  tradingEnabled: z.boolean().default(false),
});

workerRouter.post('/mt5/heartbeat', validateBody(mt5HeartbeatSchema), async (req: WorkerAuthenticatedRequest, res) => {
  const body = req.body as z.infer<typeof mt5HeartbeatSchema>;
  const loginStr = String(body.login).trim();

  let instance = await store.getEaInstanceByInstanceId(body.instanceId);
  let assignment = instance ? await store.getEaAssignmentById(instance.assignmentId) : undefined;
  let account = assignment ? await store.getAccountById(assignment.brokerAccountId) : undefined;

  if (!account) {
    const allAccounts = await store.listAllAccounts();
    account = allAccounts.find((a) => a.platform === 'mt5' && a.accountNumber === loginStr);
    if (account) {
      assignment = await store.getEaAssignmentByAccountId(account.id);
      instance = await store.getEaInstanceByAccountId(account.id);
    }
  }

  if (!account || !assignment) {
    res.status(404).json({ error: 'Unknown MT5 EA instance.' });
    return;
  }

  const runtimeState = RUNTIME_CODE_TO_ENUM[body.runtimeState] ?? 'MONITORING';
  const selectedStrategy = STRATEGY_CODE_TO_ENUM[body.selectedStrategyCode] ?? assignment.selectedStrategy;
  const nowIso = new Date().toISOString();

  await store.upsertEaInstance({
    instanceId: instance?.instanceId ?? body.instanceId,
    assignmentId: assignment.id,
    brokerAccountId: account.id,
    userId: account.userId,
    workerId: assignment.workerId,
    expectedLogin: account.accountNumber,
    expectedServer: account.serverName,
    accountEnvironment: account.actualAccountType === 'real' ? 'REAL' : 'DEMO',
    runtimeState,
    selectedStrategy,
    magicNumber: assignment.magicNumber,
    terminalConnected: body.terminalConnected,
    mqlTradeAllowed: body.mqlTradeAllowed,
    terminalTradeAllowed: body.terminalTradeAllowed,
    statusMessage: `Heartbeat received (${runtimeState}, tradingEnabled=${body.tradingEnabled})`,
    lastHeartbeatAt: nowIso,
  });

  await store.recordEaTerminalHeartbeat({
    instanceId: body.instanceId,
    assignmentId: assignment.id,
    brokerAccountId: account.id,
    userId: account.userId,
    runtimeState,
    selectedStrategy,
    balance: body.balance,
    equity: body.equity,
    margin: body.margin,
    freeMargin: body.freeMargin,
    terminalConnected: body.terminalConnected,
    mqlTradeAllowed: body.mqlTradeAllowed,
    terminalTradeAllowed: body.terminalTradeAllowed,
    tradingEnabled: body.tradingEnabled,
  });

  await store.updateEaAssignment(assignment.id, {
    runtimeState,
  });

  const marginLevel = body.margin > 0 ? Number(((body.equity / body.margin) * 100).toFixed(2)) : 0;
  await store.updateAccount(account.id, {
    balance: body.balance,
    equity: body.equity,
    margin: body.margin,
    freeMargin: body.freeMargin,
    marginLevel,
    connectionStatus: body.terminalConnected ? 'connected' : 'disconnected',
  });

  wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id });
  wsHub.sendToUser(account.userId, { type: 'trade:update', accountId: account.id });
  res.json({ ok: true, runtimeState, serverTime: nowIso });
});

const mt5TradeEventSchema = z.object({
  instanceId: z.string().min(1),
  login: z.union([z.number(), z.string()]),
  transType: z.number().int().default(0),
  orderTicket: z.number().int().default(0),
  dealTicket: z.number().int().default(0),
  symbol: z.string().default(''),
  side: z.string().default(''),
  volume: z.number().default(0),
  price: z.number().default(0),
  retcode: z.number().int().default(0),
  profit: z.number().default(0),
  comment: z.string().default(''),
});

workerRouter.post('/mt5/trade-event', validateBody(mt5TradeEventSchema), async (req: WorkerAuthenticatedRequest, res) => {
  const body = req.body as z.infer<typeof mt5TradeEventSchema>;
  const loginStr = String(body.login).trim();

  let instance = await store.getEaInstanceByInstanceId(body.instanceId);
  let assignment = instance ? await store.getEaAssignmentById(instance.assignmentId) : undefined;
  let account = assignment ? await store.getAccountById(assignment.brokerAccountId) : undefined;

  if (!account) {
    const allAccounts = await store.listAllAccounts();
    account = allAccounts.find((a) => a.platform === 'mt5' && a.accountNumber === loginStr);
    if (account) {
      assignment = await store.getEaAssignmentByAccountId(account.id);
      instance = await store.getEaInstanceByAccountId(account.id);
    }
  }

  if (!account) {
    res.status(404).json({ error: 'Unknown MT5 account for trade event.' });
    return;
  }

  const event = await store.recordEaTradeEvent({
    assignmentId: assignment?.id ?? null,
    brokerAccountId: account.id,
    userId: account.userId,
    instanceId: body.instanceId,
    transType: body.transType,
    orderTicket: body.orderTicket,
    dealTicket: body.dealTicket,
    symbol: body.symbol.toUpperCase(),
    side: body.side,
    volume: body.volume,
    price: body.price,
    retcode: body.retcode,
    profit: body.profit,
    message: body.comment || `MT5 Transaction type=${body.transType} retcode=${body.retcode}`,
  });

  await store.recordEaExecutionLog({
    assignmentId: assignment?.id ?? null,
    brokerAccountId: account.id,
    userId: account.userId,
    executionEngine: 'WINDOWS_VPS',
    workerId: assignment?.workerId ?? null,
    level: body.retcode >= 10000 && body.retcode !== 10009 && body.retcode !== 10008 ? 'warn' : 'info',
    eventType: 'mt5_trade_transaction',
    message: `MT5 Tx type=${body.transType} ${body.symbol} vol=${body.volume} price=${body.price} order=#${body.orderTicket} deal=#${body.dealTicket} (${body.retcode})`,
    details: { ...body },
  });

  wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id });
  res.status(201).json({ event });
});

workerRouter.post('/strategy-tick', async (req: WorkerAuthenticatedRequest, res) => {
  await marketData.ensureFreshQuotes();
  const summary = await strategyEngine.runTick();
  res.json({ ok: true, workerKey: req.workerKey, summary });
});
