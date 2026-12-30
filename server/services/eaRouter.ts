import crypto from 'node:crypto';
import type {
  EaAssignmentRecord,
  EaConfigurationRecord,
  EaDeploymentRecord,
  EaRegistryRecord,
  ExecutionEngine,
  RiskSettingsRecord,
  TradingAccountRecord,
  WorkerInstanceRecord,
  XmtRuntimeState,
  XmtStrategyType,
} from '../../db/schema.ts';
import { metaApiAdapter } from '../brokers/metaapiAdapter.ts';
import { getBrokerAdapter } from '../brokers/registry.ts';
import { wsHub } from '../ws/socketServer.ts';
import { generateId, signWorkerPayload } from './crypto.ts';
import {
  buildMt4PresetIni,
  buildMt5PresetSet,
  loadVerifiedEx4Buffer,
  verifyEx4Binary,
  verifyMq5Source,
} from './eaBinary.ts';
import { marketData } from './marketData.ts';
import { store } from './store.ts';
import { strategyEvaluator } from './strategyEvaluator.ts';

function resolveMetaApiExpertId(accountNumber: string, ea?: { code?: string } | null): string {
  if (!ea?.code || ea.code === 'XMT_SCALPER_V3') {
    return `xmt_v3_${accountNumber}`;
  }
  const cleanCode = ea.code.toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 28);
  return `${cleanCode}_${accountNumber}`;
}

export interface AdminActor {
  userId: string;
  email: string;
  ipAddress?: string | null;
}

export interface EngineCompatibilityResult {
  compatible: boolean;
  recommendedEngine: ExecutionEngine;
  selectedEngine: ExecutionEngine;
  downgradedToVps: boolean;
  workerId: string | null;
  reason: string;
}

export interface RiskEvaluationResult {
  allowed: boolean;
  reasons: string[];
  dailyRealizedLoss: number;
  drawdownPct: number;
  openPositionsCount: number;
}

function isWithinUtcWindow(startHHMM: string, endHHMM: string, now = new Date()): boolean {
  const parseMins = (val: string) => {
    const [h, m] = val.split(':').map((n) => Number(n));
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  };
  const current = now.getUTCHours() * 60 + now.getUTCMinutes();
  const start = parseMins(startHHMM);
  const end = parseMins(endHHMM);
  if (start <= end) {
    return current >= start && current <= end;
  }
  return current >= start || current <= end;
}

async function notifyVpsWorkerWebhook(event: string, payload: Record<string, unknown>): Promise<void> {
  const workerUrl = process.env.WORKER_API_URL?.trim();
  if (!workerUrl) return;
  try {
    const bodyStr = JSON.stringify({ event, ...payload });
    const workerId = String(payload.workerId || 'control-plane');
    const timestampMs = String(Date.now());
    const signature = signWorkerPayload(workerId, timestampMs, bodyStr);
    await fetch(`${workerUrl.replace(/\/$/, '')}/commands/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-id': workerId,
        'x-worker-timestamp': timestampMs,
        'x-worker-signature': signature,
      },
      body: bodyStr,
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Worker polls /api/worker/heartbeat reliably even if outbound push fails or VPS sits behind NAT
  }
}

export class HybridEaRouter {
  /**
   * Determines strict compatibility and assigns exactly ONE execution engine per account:
   * - Rejects MT4 EX4 deployment onto MT5 accounts.
   * - Uses METAAPI_G1 ONLY when MetaApi MT4 cloud-g1 custom EA is verified and supported.
   * - Automatically routes to WINDOWS_VPS otherwise.
   */
  async validateEngineCompatibility(
    account: TradingAccountRecord,
    ea: EaRegistryRecord,
    preferredEngine?: ExecutionEngine,
    preferredWorkerId?: string | null
  ): Promise<EngineCompatibilityResult> {
    if (ea.platform === 'mt4' && account.platform !== 'mt4') {
      return {
        compatible: false,
        recommendedEngine: 'NONE',
        selectedEngine: 'NONE',
        downgradedToVps: false,
        workerId: null,
        reason: `Platform mismatch: ${ea.name} (${ea.binaryFormat.toUpperCase()}) requires MT4; account #${account.accountNumber} is MT5.`,
      };
    }

    if (ea.platform === 'mt5' && account.platform !== 'mt5') {
      return {
        compatible: false,
        recommendedEngine: 'NONE',
        selectedEngine: 'NONE',
        downgradedToVps: false,
        workerId: null,
        reason: `Platform mismatch: ${ea.name} (${ea.binaryFormat.toUpperCase()}) requires MT5; account #${account.accountNumber} is MT4.`,
      };
    }

    const workers = await store.listWorkerInstances();
    const chosenWorker: WorkerInstanceRecord | undefined =
      (preferredWorkerId ? workers.find((w) => w.id === preferredWorkerId || w.workerKey === preferredWorkerId) : undefined) ??
      workers.find((w) => w.status === 'online') ??
      workers[0];

    // Native MQL5 EA (XMT_CONFIGURABLE_MT5) always runs in a dedicated MT5 /portable terminal on Windows VPS
    if (ea.platform === 'mt5') {
      return {
        compatible: true,
        recommendedEngine: 'WINDOWS_VPS',
        selectedEngine: 'WINDOWS_VPS',
        downgradedToVps: preferredEngine === 'METAAPI_G1',
        workerId: chosenWorker?.id ?? null,
        reason: chosenWorker
          ? `Native MT5 EA assigned to dedicated MT5 terminal on Windows VPS worker '${chosenWorker.hostname}' (${chosenWorker.status}).`
          : 'Native MT5 EA assigned to dedicated Windows VPS MT5 terminal (/portable).',
      };
    }

    const g1Check = await metaApiAdapter.inspectCustomEaSupport(account, ea.requiresDll);

    if (preferredEngine === 'METAAPI_G1') {
      if (g1Check.supported) {
        return {
          compatible: true,
          recommendedEngine: 'METAAPI_G1',
          selectedEngine: 'METAAPI_G1',
          downgradedToVps: false,
          workerId: null,
          reason: g1Check.reason,
        };
      }
      return {
        compatible: true,
        recommendedEngine: 'WINDOWS_VPS',
        selectedEngine: 'WINDOWS_VPS',
        downgradedToVps: true,
        workerId: chosenWorker?.id ?? null,
        reason: `${g1Check.reason} Automatically routed to WINDOWS_VPS.`,
      };
    }

    if (preferredEngine === 'WINDOWS_VPS') {
      return {
        compatible: true,
        recommendedEngine: g1Check.supported ? 'METAAPI_G1' : 'WINDOWS_VPS',
        selectedEngine: 'WINDOWS_VPS',
        downgradedToVps: false,
        workerId: chosenWorker?.id ?? null,
        reason: chosenWorker
          ? `Assigned to Windows VPS worker '${chosenWorker.hostname}' (${chosenWorker.status}).`
          : 'Assigned to WINDOWS_VPS (awaiting Windows VPS worker registration/heartbeat).',
      };
    }

    if (g1Check.supported) {
      return {
        compatible: true,
        recommendedEngine: 'METAAPI_G1',
        selectedEngine: 'METAAPI_G1',
        downgradedToVps: false,
        workerId: null,
        reason: g1Check.reason,
      };
    }

    return {
      compatible: true,
      recommendedEngine: 'WINDOWS_VPS',
      selectedEngine: 'WINDOWS_VPS',
      downgradedToVps: false,
      workerId: chosenWorker?.id ?? null,
      reason: g1Check.reason,
    };
  }

  /**
   * Evaluates strict per-account risk guard rules before EA trades or activation.
   */
  async evaluateAccountRisk(
    accountId: string,
    requestedVolume?: number,
    spreadPoints?: number
  ): Promise<RiskEvaluationResult> {
    const [account, risk, positions, history] = await Promise.all([
      store.getAccountById(accountId),
      store.getRiskSettingsByAccount(accountId),
      store.listPositionsByAccount(accountId),
      store.listHistoryByAccount(accountId),
    ]);

    const reasons: string[] = [];
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const dailyRealizedPnl = history
      .filter((h) => h.closedAt.startsWith(todayPrefix))
      .reduce((acc, h) => acc + h.profit + h.swap + h.commission, 0);
    const dailyRealizedLoss = dailyRealizedPnl < 0 ? Number(Math.abs(dailyRealizedPnl).toFixed(2)) : 0;

    let drawdownPct = 0;
    if (account && account.balance > 0 && account.equity < account.balance) {
      drawdownPct = Number((((account.balance - account.equity) / account.balance) * 100).toFixed(2));
    }

    if (!account) {
      return {
        allowed: false,
        reasons: ['Broker account does not exist.'],
        dailyRealizedLoss,
        drawdownPct,
        openPositionsCount: positions.length,
      };
    }

    if (risk) {
      if (risk.emergencyStop) {
        reasons.push('Emergency stop is engaged on this account.');
      }
      if (requestedVolume !== undefined && requestedVolume > risk.maxLotSize) {
        reasons.push(`Requested volume ${requestedVolume} exceeds maxLotSize (${risk.maxLotSize}).`);
      }
      if (requestedVolume !== undefined && positions.length >= risk.maxOpenPositions) {
        reasons.push(`Open positions (${positions.length}) reached maxOpenPositions (${risk.maxOpenPositions}).`);
      }
      if (dailyRealizedLoss >= risk.maxDailyLoss) {
        reasons.push(`Daily loss ($${dailyRealizedLoss.toFixed(2)}) reached maxDailyLoss ($${risk.maxDailyLoss.toFixed(2)}).`);
      }
      if (drawdownPct >= risk.maxDrawdownPct) {
        reasons.push(`Account drawdown (${drawdownPct}%) reached maxDrawdownPct (${risk.maxDrawdownPct}%).`);
      }
      if (spreadPoints !== undefined && spreadPoints > risk.maxSpreadPoints) {
        reasons.push(`Market spread (${spreadPoints} pts) exceeds maxSpreadPoints (${risk.maxSpreadPoints} pts).`);
      }
      if (!isWithinUtcWindow(risk.sessionStartUtc, risk.sessionEndUtc)) {
        reasons.push(`Outside allowed UTC trading window (${risk.sessionStartUtc}-${risk.sessionEndUtc}).`);
      }
    }

    return {
      allowed: reasons.length === 0,
      reasons,
      dailyRealizedLoss,
      drawdownPct,
      openPositionsCount: positions.length,
    };
  }

  /**
   * Assigns an EA binary OR a Backend Strategy Engine preset strictly to ONE isolated user account.
   * Remains INACTIVE until an admin explicitly calls activateEa().
   */
  async assignEa(params: {
    userId: string;
    brokerAccountId: string;
    eaId?: string | null;
    executionEngine?: ExecutionEngine;
    workerId?: string | null;
    symbol?: string;
    timeframe?: string;
    selectedStrategy?: XmtStrategyType;
    presetName?: string;
    magicNumber?: number;
    actor: AdminActor;
  }): Promise<{
    assignment: EaAssignmentRecord;
    config: EaConfigurationRecord;
    riskSettings: RiskSettingsRecord;
    compatibility: EngineCompatibilityResult;
  }> {
    const [user, account, ea] = await Promise.all([
      store.getUserById(params.userId),
      store.getAccountById(params.brokerAccountId),
      params.eaId ? store.getEaById(params.eaId, true) : Promise.resolve(undefined),
    ]);

    if (!user) throw new Error('Target user not found.');
    if (!account) throw new Error('Target broker account not found.');
    if (account.userId !== user.id) {
      throw new Error('Account isolation violation: broker account belongs to a different user.');
    }
    if (params.eaId && !ea) throw new Error('Requested EA not found in registry.');
    if (ea && !ea.isActive) throw new Error(`EA '${ea.name}' is currently deactivated by administrator.`);

    const existing = await store.getEaAssignmentByAccountId(account.id);
    if (existing) {
      throw new Error(
        `Duplicate EA execution prevented: account #${account.accountNumber} already has an assignment (${existing.activationStatus}).`
      );
    }

    const requestedStrategy: XmtStrategyType = params.selectedStrategy ?? 'NONE';
    const strategyRecord = await store.getEaStrategyByIdOrCode(requestedStrategy);
    if (!strategyRecord || !strategyRecord.isActive) {
      throw new Error(`Strategy '${requestedStrategy}' not found or inactive.`);
    }

    const elig = await strategyEvaluator.validateStrategyEligibilityForAccount(
      strategyRecord.code,
      account
    );
    if (!elig.allowed) {
      if (account.actualAccountType === 'real') {
        await store.recordStrategyAlert({
          strategyId: strategyRecord.id,
          strategyCode: strategyRecord.code,
          severity: 'warn',
          alertType: 'promotion_blocked',
          message: `Blocked assignment of '${strategyRecord.code}' to REAL account #${account.accountNumber}: ${elig.reason}`,
          metricsSnapshot: { accountId: account.id, accountNumber: account.accountNumber },
        });
      }
      throw new Error(elig.reason);
    }

    const isUploadedBinary = Boolean(
      ea && (ea.binaryFormat === 'ex4' || ea.binaryFormat === 'ex5')
    );

    if (params.executionEngine === 'BACKEND_METAAPI' && isUploadedBinary) {
      throw new Error(
        `Uploaded ${ea!.binaryFormat.toUpperCase()} binaries must be executed through compatible cloud MT4/MT5 hosting (METAAPI_G1 or WINDOWS_VPS), not the backend strategy engine.`
      );
    }

    let compatibility: EngineCompatibilityResult;
    if (params.executionEngine === 'BACKEND_METAAPI' || (!ea && !params.executionEngine)) {
      if (account.adapterType === 'metaapi' && !metaApiAdapter.isConfigured()) {
        throw new Error('Central METAAPI_TOKEN is not configured on the server.');
      }
      compatibility = {
        compatible: true,
        recommendedEngine: 'BACKEND_METAAPI',
        selectedEngine: 'BACKEND_METAAPI',
        downgradedToVps: false,
        workerId: null,
        reason:
          account.adapterType === 'metaapi'
            ? 'Backend Strategy Engine executing via centrally configured MetaApi Cloud (no external EA or VPS required).'
            : `Backend Strategy Engine executing via account adapter '${account.adapterType}'.`,
      };
    } else {
      if (!ea) {
        throw new Error('EA binary metadata is required for METAAPI_G1 or WINDOWS_VPS engines.');
      }
      compatibility = await this.validateEngineCompatibility(
        account,
        ea,
        params.executionEngine,
        params.workerId
      );
    }

    if (!compatibility.compatible || compatibility.selectedEngine === 'NONE') {
      throw new Error(compatibility.reason);
    }

    let binarySha256 = ea?.sha256 ?? null;
    if (ea?.binaryFormat === 'ex4') {
      if (ea.storageData) {
        const buf = Buffer.from(ea.storageData, 'base64');
        const computed = crypto.createHash('sha256').update(buf).digest('hex');
        if (computed !== ea.sha256) {
          throw new Error('Uploaded EX4 binary integrity verification failed (SHA-256 mismatch).');
        }
        binarySha256 = computed;
      } else {
        const ex4Check = verifyEx4Binary(ea.assetPath, ea.sha256);
        if (!ex4Check.verified) {
          throw new Error(ex4Check.error || 'EX4 binary integrity check failed.');
        }
        binarySha256 = ex4Check.sha256;
      }
    } else if (ea?.binaryFormat === 'ex5') {
      if (!ea.storageData) {
        throw new Error('Uploaded EX5 binary payload is missing from registry storage.');
      }
      const buf = Buffer.from(ea.storageData, 'base64');
      const computed = crypto.createHash('sha256').update(buf).digest('hex');
      if (computed !== ea.sha256) {
        throw new Error('Uploaded EX5 binary integrity verification failed (SHA-256 mismatch).');
      }
      binarySha256 = computed;
    } else if (ea?.binaryFormat === 'mq5') {
      const mq5Check = verifyMq5Source(ea.assetPath);
      if (!mq5Check.verified) {
        throw new Error(mq5Check.error || 'Native MT5 MQL5 source verification failed.');
      }
      binarySha256 = mq5Check.sha256;
    }

    const symbol = (params.symbol || 'EURUSD').trim().toUpperCase();
    const timeframe = (
      params.timeframe ||
      ea?.defaultTimeframe ||
      strategyRecord.timeframe ||
      (account.platform === 'mt5' ? 'M5' : 'M1')
    )
      .trim()
      .toUpperCase();
    const selectedStrategy: XmtStrategyType = strategyRecord.code;
    const presetName =
      params.presetName?.trim() ||
      (compatibility.selectedEngine === 'BACKEND_METAAPI'
        ? `${strategyRecord.code}_Backend`
        : ea?.platform === 'mt5'
          ? 'Demo_Conservative'
          : 'XMT_Scalper_v3_Default');
    const magicNumber = params.magicNumber ?? 740001;
    const instanceId = `${
      compatibility.selectedEngine === 'BACKEND_METAAPI'
        ? 'backend-metaapi'
        : ea?.platform === 'mt5'
          ? 'xmt-mt5'
          : 'xmt-mt4'
    }-${account.accountNumber}`;

    const assignment = await store.createEaAssignment({
      userId: user.id,
      brokerAccountId: account.id,
      eaId: ea?.id ?? null,
      executionEngine: compatibility.selectedEngine,
      workerId: compatibility.selectedEngine === 'WINDOWS_VPS' ? compatibility.workerId : null,
      activationStatus: 'inactive',
      tradingEnabled: false,
      selectedStrategy,
      runtimeState: 'WAITING_AUTHORIZATION',
      adminApproved: false,
      liveApproved: false,
      liveApprovedBy: null,
      liveApprovedAt: null,
      magicNumber,
      instanceId,
      presetName,
      symbol,
      timeframe,
      sessionLockToken: null,
      activatedBy: null,
      activatedAt: null,
      pausedAt: null,
      revokedAt: null,
      emergencyStoppedAt: null,
    });

    await store.updateAccount(account.id, { executionEngine: compatibility.selectedEngine });

    await store.upsertEaInstance({
      instanceId,
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: user.id,
      workerId: assignment.workerId,
      expectedLogin: account.accountNumber,
      expectedServer: account.serverName,
      accountEnvironment: account.actualAccountType === 'real' ? 'REAL' : 'DEMO',
      runtimeState: 'WAITING_AUTHORIZATION',
      selectedStrategy,
      magicNumber,
      terminalConnected: account.connectionStatus === 'connected',
      mqlTradeAllowed: false,
      terminalTradeAllowed: false,
      statusMessage: `Assigned (${compatibility.selectedEngine}) waiting administrator activation.`,
      lastHeartbeatAt: null,
    });

    const baseParams = {
      ...(strategyRecord.parameters ?? {}),
      ...(strategyRecord.riskDefaults ?? {}),
      ...(ea?.defaultParameters ?? {}),
    };
    const presetIni =
      compatibility.selectedEngine === 'BACKEND_METAAPI'
        ? JSON.stringify({ strategy: selectedStrategy, symbol, timeframe, ...baseParams }, null, 2)
        : ea?.platform === 'mt5'
          ? buildMt5PresetSet(presetName, baseParams, {
              instanceId,
              accountNumber: account.accountNumber,
              serverName: account.serverName,
              magicNumber,
              selectedStrategy,
            })
          : buildMt4PresetIni(true, baseParams);

    const config = await store.upsertEaConfiguration({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: user.id,
      presetName,
      useEx4Defaults: true,
      parameters: baseParams,
      presetIni,
      updatedBy: params.actor.userId,
    });

    const riskSettings = await store.upsertRiskSettings(
      account.id,
      user.id,
      { emergencyStop: false },
      params.actor.userId
    );

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: user.id,
      executionEngine: compatibility.selectedEngine,
      workerId: assignment.workerId,
      level: 'info',
      eventType: 'ea_assigned',
      message: `Assigned ${ea ? ea.name : `Strategy ${strategyRecord.name}`} (strategy=${selectedStrategy}) on ${symbol} ${timeframe} via ${compatibility.selectedEngine} (INACTIVE pending admin activation).`,
      details: {
        sha256: binarySha256,
        instanceId,
        selectedStrategy,
        presetName,
        compatibilityReason: compatibility.reason,
        downgradedToVps: compatibility.downgradedToVps,
      },
    });

    await store.recordAuditLog({
      actorUserId: params.actor.userId,
      actorEmail: params.actor.email,
      action: 'ADMIN_ASSIGN_EA',
      resourceType: 'ea_assignment',
      resourceId: assignment.id,
      details: {
        userId: user.id,
        brokerAccountId: account.id,
        eaId: ea?.id ?? null,
        executionEngine: compatibility.selectedEngine,
        selectedStrategy,
        symbol,
        timeframe,
      },
      ipAddress: params.actor.ipAddress ?? null,
    });

    wsHub.sendToUser(user.id, { type: 'ea:update', accountId: account.id, assignment });
    return { assignment, config, riskSettings, compatibility };
  }

  /**
   * Explicitly activates an assigned EA after validating ownership, EX4 SHA-256 integrity,
   * account connectivity, risk checks, and target execution engine.
   */
  async activateEa(
    assignmentId: string,
    actor: AdminActor
  ): Promise<{
    assignment: EaAssignmentRecord;
    deployment: EaDeploymentRecord;
    fallbackTriggered: boolean;
    message: string;
  }> {
    const assignment = await store.getEaAssignmentById(assignmentId);
    if (!assignment) throw new Error('EA assignment not found.');
    if (assignment.activationStatus === 'revoked') {
      throw new Error('Cannot activate a revoked EA assignment. Create a fresh assignment or clear revocation.');
    }

    const [account, ea, config] = await Promise.all([
      store.getAccountById(assignment.brokerAccountId),
      assignment.eaId ? store.getEaById(assignment.eaId, true) : Promise.resolve(undefined),
      store.getEaConfigurationByAssignment(assignment.id),
    ]);
    if (!account) throw new Error('Assigned broker account no longer exists.');
    if (account.userId !== assignment.userId) {
      throw new Error('Account isolation violation detected on EA activation.');
    }
    if (assignment.executionEngine !== 'BACKEND_METAAPI') {
      if (!ea) throw new Error('EA binary metadata missing from registry.');
      if (ea.platform !== account.platform) {
        throw new Error(
          `${ea.name} (${ea.platform.toUpperCase()}) cannot execute on ${account.platform.toUpperCase()} account #${account.accountNumber}.`
        );
      }
    }
    if (!account.isActive || account.connectionStatus === 'disconnected' || account.connectionStatus === 'error') {
      throw new Error(
        `Account #${account.accountNumber} connection status is '${account.connectionStatus}'. Connect the broker account before activating.`
      );
    }

    const riskEval = await this.evaluateAccountRisk(account.id);
    if (!riskEval.allowed) {
      throw new Error(`Risk gate blocked activation: ${riskEval.reasons.join(' ')}`);
    }

    const strategyElig = await strategyEvaluator.validateStrategyEligibilityForAccount(
      assignment.selectedStrategy,
      account
    );
    if (!strategyElig.allowed) {
      throw new Error(`Strategy validation gate blocked activation: ${strategyElig.reason}`);
    }

    const sessionLockToken = generateId();

    // 0. BACKEND_METAAPI PATH (Platform Backend Strategy Engine -> MetaApi / Account Adapter)
    if (assignment.executionEngine === 'BACKEND_METAAPI') {
      if (account.adapterType === 'metaapi' && (!metaApiAdapter.isConfigured() || !account.externalAccountRef)) {
        throw new Error(
          'MetaApi account connection is not verified on this server (missing METAAPI_TOKEN or MetaApi account reference).'
        );
      }
      const strategyRecord = await store.getEaStrategyByIdOrCode(assignment.selectedStrategy);
      if (!strategyRecord || !strategyRecord.isActive) {
        throw new Error(`Assigned strategy '${assignment.selectedStrategy}' is missing or deactivated.`);
      }

      const isRealBlocked = account.actualAccountType === 'real' && !assignment.liveApproved;
      const isNone = strategyRecord.baseEngine === 'NONE';
      const autoTradeReady = !isRealBlocked && !isNone;
      const nowIso = new Date().toISOString();

      const updatedAssignment =
        (await store.updateEaAssignment(assignment.id, {
          activationStatus: 'active',
          adminApproved: true,
          tradingEnabled: autoTradeReady,
          runtimeState: autoTradeReady ? 'TRADING' : 'MONITORING',
          sessionLockToken,
          activatedBy: actor.userId,
          activatedAt: nowIso,
          pausedAt: null,
          emergencyStoppedAt: null,
        })) ?? assignment;

      const deployment = await store.createEaDeployment({
        assignmentId: assignment.id,
        brokerAccountId: account.id,
        userId: assignment.userId,
        executionEngine: 'BACKEND_METAAPI',
        targetRef: account.externalAccountRef ?? `adapter:${account.adapterType}`,
        ex4Sha256: null,
        status: 'confirmed_active',
        terminalConfirmed: true,
        confirmationDetails: {
          strategy: strategyRecord.code,
          baseEngine: strategyRecord.baseEngine,
          symbol: assignment.symbol,
          timeframe: assignment.timeframe,
          autoTradeReady,
        },
        lastError: null,
        confirmedAt: nowIso,
      });

      const instanceId = updatedAssignment.instanceId || `backend-metaapi-${account.accountNumber}`;
      await store.upsertEaInstance({
        instanceId,
        assignmentId: updatedAssignment.id,
        brokerAccountId: account.id,
        userId: account.userId,
        workerId: null,
        expectedLogin: account.accountNumber,
        expectedServer: account.serverName,
        accountEnvironment: account.actualAccountType === 'real' ? 'REAL' : 'DEMO',
        runtimeState: autoTradeReady ? 'TRADING' : 'MONITORING',
        selectedStrategy: updatedAssignment.selectedStrategy,
        magicNumber: updatedAssignment.magicNumber,
        terminalConnected: account.connectionStatus === 'connected',
        mqlTradeAllowed: autoTradeReady,
        terminalTradeAllowed: autoTradeReady,
        statusMessage: isRealBlocked
          ? 'Monitoring-only: REAL account requires explicit Admin Live Trading Approval.'
          : isNone
            ? 'Monitoring-only: select an active strategy to trade automatically.'
            : `Backend Strategy Engine ACTIVE (${strategyRecord.name} on ${assignment.symbol} ${assignment.timeframe}).`,
        lastHeartbeatAt: nowIso,
      });

      await store.recordEaExecutionLog({
        assignmentId: assignment.id,
        brokerAccountId: account.id,
        userId: account.userId,
        executionEngine: 'BACKEND_METAAPI',
        workerId: null,
        level: 'info',
        eventType: 'ea_activated_backend_metaapi',
        message: `Activated Backend Strategy Engine (${strategyRecord.name}) on ${assignment.symbol} ${assignment.timeframe} (tradingEnabled=${autoTradeReady}).`,
        details: { strategyCode: strategyRecord.code, autoTradeReady },
      });

      await store.recordAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ADMIN_ACTIVATE_BACKEND_STRATEGY',
        resourceType: 'ea_assignment',
        resourceId: assignment.id,
        details: { engine: 'BACKEND_METAAPI', strategy: strategyRecord.code, autoTradeReady },
        ipAddress: actor.ipAddress ?? null,
      });

      wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment: updatedAssignment });
      return {
        assignment: updatedAssignment,
        deployment,
        fallbackTriggered: false,
        message: autoTradeReady
          ? `Backend Strategy Engine active (${strategyRecord.name}) via ${account.adapterType}.`
          : isRealBlocked
            ? 'Backend Strategy Engine active in MONITORING-ONLY mode (grant Live Trading Approval for real account).'
            : 'Backend Strategy Engine active in MONITORING-ONLY mode (strategy=NONE).',
      };
    }

    if (!ea) throw new Error('EA binary metadata missing from registry.');

    let binarySha256 = ea.sha256;
    let ex4Buffer: Buffer | null = null;

    if (ea.binaryFormat === 'ex4') {
      if (ea.storageData) {
        ex4Buffer = Buffer.from(ea.storageData, 'base64');
        const computed = crypto.createHash('sha256').update(ex4Buffer).digest('hex');
        if (computed !== ea.sha256) {
          throw new Error('Uploaded EX4 binary integrity verification failed (SHA-256 mismatch).');
        }
        binarySha256 = computed;
      } else {
        const loaded = loadVerifiedEx4Buffer(ea.assetPath, ea.sha256);
        ex4Buffer = loaded.buffer;
        binarySha256 = loaded.verification.sha256;
      }
    } else if (ea.binaryFormat === 'ex5') {
      if (!ea.storageData) {
        throw new Error('Uploaded EX5 binary payload is missing from registry storage.');
      }
      const ex5Buf = Buffer.from(ea.storageData, 'base64');
      const computed = crypto.createHash('sha256').update(ex5Buf).digest('hex');
      if (computed !== ea.sha256) {
        throw new Error('Uploaded EX5 binary integrity verification failed (SHA-256 mismatch).');
      }
      binarySha256 = computed;
    } else if (ea.binaryFormat === 'mq5') {
      const mq5Check = verifyMq5Source(ea.assetPath);
      if (!mq5Check.verified) {
        throw new Error(mq5Check.error || 'Native MT5 EA source missing.');
      }
      binarySha256 = mq5Check.sha256;
    }

    const presetIni =
      config?.presetIni ||
      (ea.platform === 'mt5'
        ? buildMt5PresetSet(assignment.presetName, config?.parameters ?? ea.defaultParameters ?? {}, {
            instanceId: assignment.instanceId,
            accountNumber: account.accountNumber,
            serverName: account.serverName,
            magicNumber: assignment.magicNumber,
            selectedStrategy: assignment.selectedStrategy,
          })
        : buildMt4PresetIni(config?.useEx4Defaults ?? true, config?.parameters ?? {}));

    // 1. METAAPI_G1 PATH (MT4 EX4 only)
    if (assignment.executionEngine === 'METAAPI_G1' && ea.platform === 'mt4' && ex4Buffer) {
      const deployment = await store.createEaDeployment({
        assignmentId: assignment.id,
        brokerAccountId: account.id,
        userId: assignment.userId,
        executionEngine: 'METAAPI_G1',
        targetRef: account.externalAccountRef ?? null,
        ex4Sha256: binarySha256,
        status: 'deploying',
        terminalConfirmed: false,
        confirmationDetails: { symbol: assignment.symbol, timeframe: assignment.timeframe, eaCode: ea.code },
        lastError: null,
        confirmedAt: null,
      });

      const expertId = resolveMetaApiExpertId(account.accountNumber, ea);
      const result = await metaApiAdapter.deployCustomEa({
        account,
        expertId,
        symbol: assignment.symbol,
        timeframe: assignment.timeframe,
        presetIni,
        ex4Buffer,
        requiresDll: ea.requiresDll,
      });

      if (result.confirmed) {
        const updatedDeployment =
          (await store.updateEaDeployment(deployment.id, {
            status: 'confirmed_active',
            terminalConfirmed: true,
            targetRef: result.targetRef,
            confirmationDetails: result.details,
            lastError: null,
            confirmedAt: new Date().toISOString(),
          })) ?? deployment;

        const updatedAssignment =
          (await store.updateEaAssignment(assignment.id, {
            activationStatus: 'active',
            tradingEnabled: true,
            sessionLockToken,
            activatedBy: actor.userId,
            activatedAt: new Date().toISOString(),
            pausedAt: null,
            emergencyStoppedAt: null,
          })) ?? assignment;

        await store.recordEaExecutionLog({
          assignmentId: assignment.id,
          brokerAccountId: account.id,
          userId: account.userId,
          executionEngine: 'METAAPI_G1',
          workerId: null,
          level: 'info',
          eventType: 'ea_activated_metaapi_g1',
          message: `Confirmed ${ea.name} active on MetaApi G1 (${result.targetRef}).`,
          details: result.details,
        });

        await store.recordAuditLog({
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'ADMIN_ACTIVATE_EA',
          resourceType: 'ea_assignment',
          resourceId: assignment.id,
          details: { engine: 'METAAPI_G1', targetRef: result.targetRef, confirmed: true },
          ipAddress: actor.ipAddress ?? null,
        });

        wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment: updatedAssignment });
        return {
          assignment: updatedAssignment,
          deployment: updatedDeployment,
          fallbackTriggered: false,
          message: `Confirmed active via MetaApi G1 (${result.targetRef}).`,
        };
      }

      // If MetaApi does not support custom EA on this account, automatically fall back to WINDOWS_VPS
      await store.updateEaDeployment(deployment.id, {
        status: result.supported ? 'failed' : 'unsupported_fallback',
        terminalConfirmed: false,
        confirmationDetails: result.details,
        lastError: result.error,
      });

      if (result.supported) {
        await store.updateEaAssignment(assignment.id, {
          activationStatus: 'inactive',
          tradingEnabled: false,
        });
        throw new Error(result.error || 'MetaApi custom EA deployment failed.');
      }

      // Automatic fallback routing to WINDOWS_VPS
      const workers = await store.listWorkerInstances();
      const onlineWorker = workers.find((w) => w.status === 'online') ?? workers[0] ?? null;
      await store.updateAccount(account.id, { executionEngine: 'WINDOWS_VPS' });
      const rerouted =
        (await store.updateEaAssignment(assignment.id, {
          executionEngine: 'WINDOWS_VPS',
          workerId: onlineWorker?.id ?? null,
          activationStatus: 'inactive',
          tradingEnabled: false,
          sessionLockToken,
          activatedBy: actor.userId,
          activatedAt: new Date().toISOString(),
        })) ?? assignment;

      const vpsDeployment = await this.dispatchVpsDeployAndActivate(
        rerouted,
        account,
        ea,
        presetIni,
        binarySha256,
        actor,
        `Fallback from MetaApi G1: ${result.error}`
      );

      return {
        assignment: rerouted,
        deployment: vpsDeployment,
        fallbackTriggered: true,
        message: `MetaApi G1 unsupported (${result.error}). Rerouted to WINDOWS_VPS pending MT4 terminal confirmation.`,
      };
    }

    // 2. WINDOWS_VPS PATH (Supports both MT4 EX4 and Native MT5 MQL5)
    const isRealBlockedByApproval =
      ea.platform === 'mt5' && account.actualAccountType === 'real' && !assignment.liveApproved;
    const isNoStrategy = ea.platform === 'mt5' && assignment.selectedStrategy === 'NONE';
    const nextRuntimeState: XmtRuntimeState =
      ea.platform === 'mt5'
        ? isRealBlockedByApproval || isNoStrategy
          ? 'MONITORING'
          : 'MONITORING'
        : 'MONITORING';

    const updatedAssignment =
      (await store.updateEaAssignment(assignment.id, {
        activationStatus: ea.platform === 'mt5' ? 'active' : 'inactive',
        tradingEnabled: false, // Remains false until terminal confirmation AND live/strategy checks pass
        adminApproved: true,
        runtimeState: nextRuntimeState,
        sessionLockToken,
        activatedBy: actor.userId,
        activatedAt: new Date().toISOString(),
        pausedAt: null,
        emergencyStoppedAt: null,
      })) ?? assignment;

    if (ea.platform === 'mt5') {
      const instanceId = updatedAssignment.instanceId || `xmt-mt5-${account.accountNumber}`;
      const monitoringReason = isRealBlockedByApproval
        ? 'Monitoring-only: REAL account requires explicit Admin Live Trading Approval.'
        : isNoStrategy
          ? 'Monitoring-only: select a strategy (TREND/BREAKOUT/MEAN_REVERSION/MOMENTUM) to enable trading.'
          : 'Authorized & waiting MT5 VPS terminal confirmation.';

      await store.upsertEaInstance({
        instanceId,
        assignmentId: updatedAssignment.id,
        brokerAccountId: account.id,
        userId: account.userId,
        workerId: updatedAssignment.workerId,
        expectedLogin: account.accountNumber,
        expectedServer: account.serverName,
        accountEnvironment: account.actualAccountType === 'real' ? 'REAL' : 'DEMO',
        runtimeState: nextRuntimeState,
        selectedStrategy: updatedAssignment.selectedStrategy,
        magicNumber: updatedAssignment.magicNumber,
        terminalConnected: account.connectionStatus === 'connected',
        mqlTradeAllowed: false,
        terminalTradeAllowed: false,
        statusMessage: monitoringReason,
        lastHeartbeatAt: null,
      });

      const sigPayload = JSON.stringify({
        instanceId,
        assignmentId: updatedAssignment.id,
        adminApproved: true,
        liveApproved: updatedAssignment.liveApproved,
        selectedStrategy: updatedAssignment.selectedStrategy,
      });
      await store.recordEaAuthorization({
        assignmentId: updatedAssignment.id,
        brokerAccountId: account.id,
        userId: account.userId,
        instanceId,
        authorized: true,
        adminApproved: true,
        liveApproved: account.actualAccountType === 'real' ? updatedAssignment.liveApproved : true,
        selectedStrategy: updatedAssignment.selectedStrategy,
        signatureHmac: signWorkerPayload(instanceId, String(Date.now()), sigPayload),
        grantedBy: actor.userId,
        revokedBy: null,
        revokedAt: null,
      });
    }

    const vpsDeployment = await this.dispatchVpsDeployAndActivate(
      updatedAssignment,
      account,
      ea,
      presetIni,
      binarySha256,
      actor,
      ea.platform === 'mt5'
        ? `Admin activated native MT5 EA (${updatedAssignment.selectedStrategy})`
        : 'Admin triggered WINDOWS_VPS MT4 deployment and activation'
    );

    const statusMsg =
      ea.platform === 'mt5' && isRealBlockedByApproval
        ? 'Native MT5 EA activated in MONITORING-ONLY mode (explicit Live Trading Approval required for real account).'
        : ea.platform === 'mt5' && isNoStrategy
          ? 'Native MT5 EA activated in MONITORING-ONLY mode (select a strategy before automated trading begins).'
          : `Deployment dispatched to Windows VPS ${ea.platform.toUpperCase()} worker. Waiting for terminal confirmation.`;

    return {
      assignment: updatedAssignment,
      deployment: vpsDeployment,
      fallbackTriggered: false,
      message: statusMsg,
    };
  }

  private async dispatchVpsDeployAndActivate(
    assignment: EaAssignmentRecord,
    account: TradingAccountRecord,
    ea: EaRegistryRecord,
    presetIni: string,
    sha256: string,
    actor: AdminActor,
    reason: string
  ): Promise<EaDeploymentRecord> {
    const deployment = await store.createEaDeployment({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: 'WINDOWS_VPS',
      targetRef: assignment.workerId ?? 'any-registered-worker',
      ex4Sha256: sha256,
      status: 'pending',
      terminalConfirmed: false,
      confirmationDetails: {
        reason,
        platform: ea.platform,
        symbol: assignment.symbol,
        timeframe: assignment.timeframe,
        selectedStrategy: assignment.selectedStrategy,
        instanceId: assignment.instanceId,
        binaryFilename: ea.binaryFilename,
      },
      lastError: null,
      confirmedAt: null,
    });

    const commonPayload = {
      deploymentId: deployment.id,
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      accountNumber: account.accountNumber,
      serverName: account.serverName,
      brokerName: account.brokerName,
      platform: ea.platform,
      eaCode: ea.code,
      binaryFormat: ea.binaryFormat,
      binaryFilename: ea.binaryFilename,
      expectedSha256: sha256,
      symbol: assignment.symbol,
      timeframe: assignment.timeframe,
      selectedStrategy: assignment.selectedStrategy,
      presetName: assignment.presetName,
      instanceId: assignment.instanceId,
      magicNumber: assignment.magicNumber,
      liveApproved: assignment.liveApproved,
      adminApproved: assignment.adminApproved,
      sessionLockToken: assignment.sessionLockToken,
      presetIni,
    };

    const deployCmd = await store.enqueueWorkerCommand({
      workerId: assignment.workerId,
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      commandType: 'deploy',
      payload: commonPayload,
    });

    const activateCmd = await store.enqueueWorkerCommand({
      workerId: assignment.workerId,
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      commandType: 'activate',
      payload: commonPayload,
    });

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: 'WINDOWS_VPS',
      workerId: assignment.workerId,
      level: 'info',
      eventType: 'vps_deploy_queued',
      message: `${reason}. Queued MT4 deploy & activate commands (${ea.binaryFilename}).`,
      details: { deployCmdId: deployCmd.id, activateCmdId: activateCmd.id, sha256 },
    });

    await store.recordAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'ADMIN_ACTIVATE_EA_VPS',
      resourceType: 'ea_assignment',
      resourceId: assignment.id,
      details: { deploymentId: deployment.id, workerId: assignment.workerId, accountNumber: account.accountNumber },
      ipAddress: actor.ipAddress ?? null,
    });

    void notifyVpsWorkerWebhook('commands_enqueued', {
      workerId: assignment.workerId,
      commandIds: [deployCmd.id, activateCmd.id],
    });

    wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment });
    return deployment;
  }

  async pauseEa(assignmentId: string, actor: AdminActor): Promise<EaAssignmentRecord> {
    const assignment = await store.getEaAssignmentById(assignmentId);
    if (!assignment) throw new Error('EA assignment not found.');
    const account = await store.getAccountById(assignment.brokerAccountId);
    if (!account) throw new Error('Account not found.');

    if (assignment.executionEngine === 'METAAPI_G1') {
      const ea = assignment.eaId ? await store.getEaById(assignment.eaId) : undefined;
      await metaApiAdapter.removeCustomEa(account, resolveMetaApiExpertId(account.accountNumber, ea));
    } else if (assignment.executionEngine === 'WINDOWS_VPS') {
      const cmd = await store.enqueueWorkerCommand({
        workerId: assignment.workerId,
        assignmentId: assignment.id,
        brokerAccountId: account.id,
        userId: account.userId,
        commandType: 'pause',
        payload: { accountNumber: account.accountNumber, reason: 'Admin paused EA' },
      });
      void notifyVpsWorkerWebhook('pause', { workerId: assignment.workerId, commandId: cmd.id });
    }

    const updated = (await store.updateEaAssignment(assignment.id, {
      activationStatus: 'paused',
      tradingEnabled: false,
      runtimeState: 'PAUSED',
      pausedAt: new Date().toISOString(),
    }))!;

    const inst = await store.getEaInstanceByAccountId(account.id);
    if (inst) {
      await store.upsertEaInstance({
        ...inst,
        runtimeState: 'PAUSED',
        statusMessage: `Paused by administrator (${actor.email}).`,
      });
    }

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: assignment.executionEngine,
      workerId: assignment.workerId,
      level: 'warn',
      eventType: 'ea_paused',
      message: `EA paused by administrator (${actor.email}). Auto-trading halted.`,
      details: {},
    });

    await store.recordAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'ADMIN_PAUSE_EA',
      resourceType: 'ea_assignment',
      resourceId: assignment.id,
      details: { accountId: account.id },
      ipAddress: actor.ipAddress ?? null,
    });

    wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment: updated });
    return updated;
  }

  async resumeEa(assignmentId: string, actor: AdminActor) {
    const assignment = await store.getEaAssignmentById(assignmentId);
    if (!assignment) throw new Error('EA assignment not found.');
    if (assignment.activationStatus === 'revoked') {
      throw new Error('Revoked EA assignment cannot be resumed.');
    }
    const risk = await store.getRiskSettingsByAccount(assignment.brokerAccountId);
    if (risk?.emergencyStop) {
      throw new Error('Clear Emergency Stop flag in Risk Settings before resuming this EA.');
    }
    return this.activateEa(assignmentId, actor);
  }

  async revokeEa(assignmentId: string, actor: AdminActor): Promise<EaAssignmentRecord> {
    const assignment = await store.getEaAssignmentById(assignmentId);
    if (!assignment) throw new Error('EA assignment not found.');
    const account = await store.getAccountById(assignment.brokerAccountId);
    if (!account) throw new Error('Account not found.');

    if (assignment.executionEngine === 'METAAPI_G1') {
      const ea = assignment.eaId ? await store.getEaById(assignment.eaId) : undefined;
      await metaApiAdapter.removeCustomEa(account, resolveMetaApiExpertId(account.accountNumber, ea));
    } else if (assignment.executionEngine === 'WINDOWS_VPS') {
      const cmd = await store.enqueueWorkerCommand({
        workerId: assignment.workerId,
        assignmentId: assignment.id,
        brokerAccountId: account.id,
        userId: account.userId,
        commandType: 'revoke',
        payload: { accountNumber: account.accountNumber, reason: 'Admin revoked EA authorization' },
      });
      void notifyVpsWorkerWebhook('revoke', { workerId: assignment.workerId, commandId: cmd.id });
    }

    const updated = (await store.updateEaAssignment(assignment.id, {
      activationStatus: 'revoked',
      tradingEnabled: false,
      adminApproved: false,
      liveApproved: false,
      runtimeState: 'REVOKED',
      sessionLockToken: null,
      revokedAt: new Date().toISOString(),
    }))!;

    const inst = await store.getEaInstanceByAccountId(account.id);
    if (inst) {
      await store.upsertEaInstance({
        ...inst,
        runtimeState: 'REVOKED',
        statusMessage: `Authorization revoked by ${actor.email}.`,
      });
    }
    await store.recordEaAuthorization({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      instanceId: updated.instanceId,
      authorized: false,
      adminApproved: false,
      liveApproved: false,
      selectedStrategy: updated.selectedStrategy,
      signatureHmac: signWorkerPayload(updated.instanceId || assignment.id, String(Date.now()), 'REVOKED'),
      grantedBy: null,
      revokedBy: actor.userId,
      revokedAt: new Date().toISOString(),
    });

    const deployments = await store.listEaDeployments(assignment.id);
    if (deployments[0] && deployments[0].status !== 'stopped') {
      await store.updateEaDeployment(deployments[0].id, { status: 'stopped', terminalConfirmed: false });
    }

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: assignment.executionEngine,
      workerId: assignment.workerId,
      level: 'warn',
      eventType: 'ea_revoked',
      message: `EA authorization revoked by administrator (${actor.email}).`,
      details: {},
    });

    await store.recordAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'ADMIN_REVOKE_EA',
      resourceType: 'ea_assignment',
      resourceId: assignment.id,
      details: { accountId: account.id },
      ipAddress: actor.ipAddress ?? null,
    });

    wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment: updated });
    return updated;
  }

  /**
   * Emergency Stop:
   * 1. Immediately sets risk_settings.emergencyStop = true
   * 2. Halts EA assignment & clears session lock token
   * 3. Removes MetaApi G1 custom EA OR sends urgent emergency_stop command to Windows VPS
   * 4. Closes open positions on that isolated account via broker adapter
   */
  async emergencyStopEa(
    assignmentId: string,
    actor: AdminActor,
    closeOpenPositions = true
  ): Promise<{ assignment: EaAssignmentRecord; closedPositions: number; closeErrors: string[] }> {
    const assignment = await store.getEaAssignmentById(assignmentId);
    if (!assignment) throw new Error('EA assignment not found.');
    const account = await store.getAccountById(assignment.brokerAccountId);
    if (!account) throw new Error('Account not found.');

    await store.upsertRiskSettings(
      account.id,
      account.userId,
      { emergencyStop: true },
      actor.userId
    );

    if (assignment.executionEngine === 'METAAPI_G1') {
      const ea = assignment.eaId ? await store.getEaById(assignment.eaId) : undefined;
      await metaApiAdapter.removeCustomEa(account, resolveMetaApiExpertId(account.accountNumber, ea));
    } else if (assignment.executionEngine === 'WINDOWS_VPS') {
      const cmd = await store.enqueueWorkerCommand({
        workerId: assignment.workerId,
        assignmentId: assignment.id,
        brokerAccountId: account.id,
        userId: account.userId,
        commandType: 'emergency_stop',
        payload: {
          accountNumber: account.accountNumber,
          closeOpenPositions,
          reason: `Emergency stop triggered by ${actor.email}`,
        },
      });
      void notifyVpsWorkerWebhook('emergency_stop', { workerId: assignment.workerId, commandId: cmd.id });
    }

    const updated = (await store.updateEaAssignment(assignment.id, {
      activationStatus: 'emergency_stopped',
      tradingEnabled: false,
      liveApproved: false,
      runtimeState: 'ERROR',
      sessionLockToken: null,
      emergencyStoppedAt: new Date().toISOString(),
    }))!;

    const inst = await store.getEaInstanceByAccountId(account.id);
    if (inst) {
      await store.upsertEaInstance({
        ...inst,
        runtimeState: 'ERROR',
        statusMessage: `EMERGENCY STOP triggered by ${actor.email}.`,
      });
    }

    let closedPositions = 0;
    const closeErrors: string[] = [];

    if (closeOpenPositions) {
      const positions = await store.listPositionsByAccount(account.id);
      const adapter = getBrokerAdapter(account.adapterType);
      for (const pos of positions) {
        try {
          await adapter.closePosition({ account, position: pos });
          closedPositions++;
        } catch (err: any) {
          closeErrors.push(`Ticket #${pos.ticketNumber}: ${err?.message || 'close failed'}`);
        }
      }
    }

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: assignment.executionEngine,
      workerId: assignment.workerId,
      level: 'error',
      eventType: 'ea_emergency_stop',
      message: `EMERGENCY STOP triggered by ${actor.email}. Closed ${closedPositions} open position(s).`,
      details: { closedPositions, closeErrors },
    });

    await store.recordAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'ADMIN_EMERGENCY_STOP_EA',
      resourceType: 'ea_assignment',
      resourceId: assignment.id,
      details: { accountId: account.id, closedPositions, closeErrors },
      ipAddress: actor.ipAddress ?? null,
    });

    wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment: updated });
    wsHub.sendToUser(account.userId, { type: 'trade:update', accountId: account.id });

    return { assignment: updated, closedPositions, closeErrors };
  }

  /**
   * Admin-only: select trading strategy & preset per individual account.
   */
  async updateAccountStrategy(params: {
    assignmentId: string;
    selectedStrategy: XmtStrategyType;
    presetName?: string;
    actor: AdminActor;
  }): Promise<EaAssignmentRecord> {
    const assignment = await store.getEaAssignmentById(params.assignmentId);
    if (!assignment) throw new Error('EA assignment not found.');
    const account = await store.getAccountById(assignment.brokerAccountId);
    if (!account) throw new Error('Broker account not found.');

    const strategyRecord = await store.getEaStrategyByIdOrCode(params.selectedStrategy);
    if (!strategyRecord || (!strategyRecord.isActive && strategyRecord.code !== 'NONE')) {
      throw new Error(`Strategy '${params.selectedStrategy}' not found or inactive.`);
    }

    const elig = await strategyEvaluator.validateStrategyEligibilityForAccount(
      strategyRecord.code,
      account
    );
    if (!elig.allowed) {
      if (account.actualAccountType === 'real') {
        await store.recordStrategyAlert({
          strategyId: strategyRecord.id,
          strategyCode: strategyRecord.code,
          severity: 'warn',
          alertType: 'promotion_blocked',
          message: `Blocked switching REAL account #${account.accountNumber} to '${strategyRecord.code}': ${elig.reason}`,
          metricsSnapshot: { accountId: account.id, accountNumber: account.accountNumber },
        });
      }
      throw new Error(elig.reason);
    }

    const canEnableTrading =
      assignment.activationStatus === 'active' &&
      assignment.adminApproved &&
      strategyRecord.baseEngine !== 'NONE' &&
      (account.actualAccountType !== 'real' || assignment.liveApproved);

    const updated = (await store.updateEaAssignment(assignment.id, {
      selectedStrategy: strategyRecord.code,
      presetName: params.presetName ?? assignment.presetName,
      tradingEnabled: canEnableTrading,
      runtimeState:
        assignment.executionEngine === 'BACKEND_METAAPI' && assignment.activationStatus === 'active'
          ? canEnableTrading
            ? 'TRADING'
            : 'MONITORING'
          : assignment.runtimeState,
    }))!;

    const inst = await store.getEaInstanceByAccountId(account.id);
    if (inst) {
      await store.upsertEaInstance({
        ...inst,
        selectedStrategy: strategyRecord.code,
        mqlTradeAllowed:
          assignment.executionEngine === 'BACKEND_METAAPI' ? canEnableTrading : inst.mqlTradeAllowed,
        terminalTradeAllowed:
          assignment.executionEngine === 'BACKEND_METAAPI'
            ? canEnableTrading
            : inst.terminalTradeAllowed,
        statusMessage:
          strategyRecord.baseEngine === 'NONE'
            ? 'Strategy set to NONE (monitoring-only).'
            : `Strategy set to ${strategyRecord.code} (${canEnableTrading ? 'trading eligible' : 'pending approval/activation'}).`,
      });
    }

    const cfg = await store.getEaConfigurationByAssignment(assignment.id);
    if (cfg) {
      const nextPreset = params.presetName ?? cfg.presetName;
      const mergedParams = {
        ...(strategyRecord.parameters ?? {}),
        ...(strategyRecord.riskDefaults ?? {}),
        ...cfg.parameters,
      };
      const presetIni =
        account.platform === 'mt5' && assignment.executionEngine !== 'BACKEND_METAAPI'
          ? buildMt5PresetSet(nextPreset, mergedParams, {
              instanceId: updated.instanceId,
              accountNumber: account.accountNumber,
              serverName: account.serverName,
              magicNumber: updated.magicNumber,
              selectedStrategy: strategyRecord.code,
            })
          : cfg.presetIni;
      await store.upsertEaConfiguration({
        assignmentId: updated.id,
        brokerAccountId: account.id,
        userId: account.userId,
        presetName: nextPreset,
        useEx4Defaults: cfg.useEx4Defaults,
        parameters: mergedParams,
        presetIni,
        updatedBy: params.actor.userId,
      });
    }

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: assignment.executionEngine,
      workerId: assignment.workerId,
      level: 'info',
      eventType: 'ea_strategy_updated',
      message: `Admin set strategy=${strategyRecord.code} (preset=${params.presetName ?? assignment.presetName}, tradingEnabled=${canEnableTrading}).`,
      details: { selectedStrategy: strategyRecord.code, presetName: params.presetName ?? assignment.presetName },
    });

    await store.recordAuditLog({
      actorUserId: params.actor.userId,
      actorEmail: params.actor.email,
      action: 'ADMIN_SET_EA_STRATEGY',
      resourceType: 'ea_assignment',
      resourceId: assignment.id,
      details: { selectedStrategy: strategyRecord.code, presetName: params.presetName },
      ipAddress: params.actor.ipAddress ?? null,
    });

    wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment: updated });
    return updated;
  }

  /**
   * Admin-only: explicit per-user automated trading permission switch.
   * When disabled, user retains full manual MT5 functionality without automated trades.
   */
  async setTradingPermission(params: {
    assignmentId: string;
    tradingEnabled: boolean;
    actor: AdminActor;
  }): Promise<EaAssignmentRecord> {
    const assignment = await store.getEaAssignmentById(params.assignmentId);
    if (!assignment) throw new Error('EA assignment not found.');
    const account = await store.getAccountById(assignment.brokerAccountId);
    if (!account) throw new Error('Broker account not found.');

    if (params.tradingEnabled) {
      if (assignment.activationStatus !== 'active' || !assignment.adminApproved) {
        throw new Error('Activate the assignment before enabling automated trading permission.');
      }
      if (assignment.selectedStrategy === 'NONE') {
        throw new Error('Select an active trading strategy before enabling automated trading.');
      }
      const elig = await strategyEvaluator.validateStrategyEligibilityForAccount(
        assignment.selectedStrategy,
        account
      );
      if (!elig.allowed) {
        throw new Error(elig.reason);
      }
      if (account.actualAccountType === 'real' && !assignment.liveApproved) {
        throw new Error('Grant Live Trading Approval before enabling automated trading on a real account.');
      }
    }

    const updated = (await store.updateEaAssignment(assignment.id, {
      tradingEnabled: params.tradingEnabled,
      runtimeState:
        assignment.activationStatus === 'active'
          ? params.tradingEnabled
            ? 'TRADING'
            : 'MONITORING'
          : assignment.runtimeState,
    }))!;

    const inst = await store.getEaInstanceByAccountId(account.id);
    if (inst) {
      await store.upsertEaInstance({
        ...inst,
        runtimeState: updated.runtimeState,
        mqlTradeAllowed: params.tradingEnabled,
        terminalTradeAllowed: params.tradingEnabled,
        statusMessage: params.tradingEnabled
          ? `Automated trading ENABLED by ${params.actor.email}.`
          : `Automated trading DISABLED by ${params.actor.email} (manual MT5 trading unaffected).`,
      });
    }

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: assignment.executionEngine,
      workerId: assignment.workerId,
      level: params.tradingEnabled ? 'info' : 'warn',
      eventType: params.tradingEnabled ? 'ea_autotrade_enabled' : 'ea_autotrade_disabled',
      message: `Admin ${params.tradingEnabled ? 'ENABLED' : 'DISABLED'} automated trading permission (${params.actor.email}).`,
      details: { tradingEnabled: params.tradingEnabled },
    });

    await store.recordAuditLog({
      actorUserId: params.actor.userId,
      actorEmail: params.actor.email,
      action: params.tradingEnabled ? 'ADMIN_ENABLE_AUTO_TRADING' : 'ADMIN_DISABLE_AUTO_TRADING',
      resourceType: 'ea_assignment',
      resourceId: assignment.id,
      details: { accountId: account.id, tradingEnabled: params.tradingEnabled },
      ipAddress: params.actor.ipAddress ?? null,
    });

    wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment: updated });
    return updated;
  }

  /**
   * Admin-only: explicit Live Trading Approval gate (`g_live_approved` / `InpRequireExplicitLiveApproval`).
   * Real accounts remain monitoring-only until an admin explicitly grants live approval.
   */
  async setLiveTradingApproval(params: {
    assignmentId: string;
    approved: boolean;
    actor: AdminActor;
  }): Promise<EaAssignmentRecord> {
    const assignment = await store.getEaAssignmentById(params.assignmentId);
    if (!assignment) throw new Error('EA assignment not found.');
    const account = await store.getAccountById(assignment.brokerAccountId);
    if (!account) throw new Error('Broker account not found.');

    if (assignment.activationStatus === 'revoked' && params.approved) {
      throw new Error('Cannot approve live trading on a revoked EA assignment.');
    }

    if (params.approved && account.actualAccountType === 'real') {
      const elig = await strategyEvaluator.validateStrategyEligibilityForAccount(
        assignment.selectedStrategy,
        account
      );
      if (!elig.allowed) {
        await store.recordStrategyAlert({
          strategyId: elig.strategy?.id ?? null,
          strategyCode: assignment.selectedStrategy,
          severity: 'warn',
          alertType: 'promotion_blocked',
          message: `Blocked live approval on REAL account #${account.accountNumber} for '${assignment.selectedStrategy}': ${elig.reason}`,
          metricsSnapshot: { accountId: account.id, accountNumber: account.accountNumber },
        });
        throw new Error(elig.reason);
      }
    }

    const canEnableTrading =
      params.approved &&
      assignment.activationStatus === 'active' &&
      assignment.adminApproved &&
      assignment.selectedStrategy !== 'NONE';

    const updated = (await store.updateEaAssignment(assignment.id, {
      liveApproved: params.approved,
      liveApprovedBy: params.approved ? params.actor.userId : null,
      liveApprovedAt: params.approved ? new Date().toISOString() : null,
      tradingEnabled: account.actualAccountType === 'real' ? canEnableTrading : assignment.tradingEnabled,
    }))!;

    await store.recordEaAuthorization({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      instanceId: updated.instanceId,
      authorized: updated.activationStatus === 'active' && updated.adminApproved,
      adminApproved: updated.adminApproved,
      liveApproved: params.approved,
      selectedStrategy: updated.selectedStrategy,
      signatureHmac: signWorkerPayload(
        updated.instanceId || assignment.id,
        String(Date.now()),
        `LIVE:${params.approved}:${updated.selectedStrategy}`
      ),
      grantedBy: params.approved ? params.actor.userId : null,
      revokedBy: params.approved ? null : params.actor.userId,
      revokedAt: params.approved ? null : new Date().toISOString(),
    });

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: assignment.executionEngine,
      workerId: assignment.workerId,
      level: params.approved ? 'info' : 'warn',
      eventType: params.approved ? 'ea_live_approved' : 'ea_live_revoked',
      message: params.approved
        ? `Explicit Live Trading Approval GRANTED by ${params.actor.email}.`
        : `Explicit Live Trading Approval REVOKED by ${params.actor.email}. Account forced to monitoring-only.`,
      details: { liveApproved: params.approved, selectedStrategy: updated.selectedStrategy },
    });

    await store.recordAuditLog({
      actorUserId: params.actor.userId,
      actorEmail: params.actor.email,
      action: params.approved ? 'ADMIN_APPROVE_LIVE_TRADING' : 'ADMIN_REVOKE_LIVE_TRADING',
      resourceType: 'ea_assignment',
      resourceId: assignment.id,
      details: { accountId: account.id, liveApproved: params.approved },
      ipAddress: params.actor.ipAddress ?? null,
    });

    wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id, assignment: updated });
    return updated;
  }

  /**
   * Validates full EA execution authorization gate before an automated order is accepted.
   */
  async validateAutomatedExecutionGate(params: {
    userId: string;
    brokerAccountId: string;
    symbol: string;
    requestedVolume: number;
    executionEngine: ExecutionEngine;
  }): Promise<{
    allowed: boolean;
    reason: string;
    assignment?: EaAssignmentRecord;
    account?: TradingAccountRecord;
  }> {
    const account = await store.getAccountById(params.brokerAccountId);
    if (!account) {
      return { allowed: false, reason: 'Broker account not found.' };
    }
    if (account.userId !== params.userId) {
      return { allowed: false, reason: 'Account ownership mismatch: isolated EA execution denied.' };
    }
    if (!account.isActive || account.connectionStatus !== 'connected') {
      return { allowed: false, reason: `Account #${account.accountNumber} is not connected (${account.connectionStatus}).` };
    }

    const assignment = await store.getEaAssignmentByAccountId(account.id);
    if (!assignment) {
      return { allowed: false, reason: 'No EA assignment exists for this broker account.' };
    }
    if (assignment.userId !== params.userId) {
      return { allowed: false, reason: 'EA assignment ownership mismatch.' };
    }

    const ea = assignment.eaId ? await store.getEaById(assignment.eaId) : undefined;
    if (ea && ea.platform !== account.platform) {
      return { allowed: false, reason: `Platform mismatch: ${ea.name} requires ${ea.platform.toUpperCase()}.` };
    }

    if (assignment.activationStatus !== 'active' || !assignment.tradingEnabled) {
      return {
        allowed: false,
        reason: `EA activation status is '${assignment.activationStatus}' (admin activation and automated trading permission required).`,
      };
    }

    if (ea?.platform === 'mt5' || assignment.executionEngine === 'BACKEND_METAAPI') {
      if (assignment.selectedStrategy === 'NONE') {
        return {
          allowed: false,
          reason: 'No trading strategy selected (XMT_STRATEGY_NONE). Account is monitoring-only.',
        };
      }
      if (account.actualAccountType === 'real' && !assignment.liveApproved) {
        return {
          allowed: false,
          reason: 'Real/Live account requires explicit Administrator Live Trading Approval.',
        };
      }
    }

    if (assignment.executionEngine !== params.executionEngine) {
      return {
        allowed: false,
        reason: `Engine conflict: account is bound to '${assignment.executionEngine}', rejected '${params.executionEngine}'.`,
      };
    }

    const quote = marketData.getQuote(params.symbol);
    const risk = await this.evaluateAccountRisk(account.id, params.requestedVolume, quote?.spread);
    if (!risk.allowed) {
      return { allowed: false, reason: risk.reasons.join(' '), assignment, account };
    }

    return { allowed: true, reason: 'Authorized', assignment, account };
  }
}

export const eaRouter = new HybridEaRouter();
