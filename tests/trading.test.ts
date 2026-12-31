import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import WebSocket, { WebSocketServer } from 'ws';
import {
  calculatePositionProfitUsd,
  calculateRequiredMarginUsd,
} from '../server/brokers/adapter.ts';
import { fromAlpacaSymbol, toAlpacaSymbol } from '../server/brokers/alpacaAdapter.ts';
import {
  buildMetaApiKeywords,
  formatMetaApiConnectError,
  mapMt4TimeframeToMetaApi,
  metaApiAdapter,
} from '../server/brokers/metaapiAdapter.ts';
import {
  fromOandaInstrument,
  toOandaGranularity,
  toOandaInstrument,
} from '../server/brokers/oandaAdapter.ts';
import {
  aggregateCandles,
  marketData,
  TIMEFRAME_SECONDS,
} from '../server/services/marketData.ts';
import {
  decryptCredentials,
  encryptCredentials,
  generateId,
  hashPassword,
  signToken,
  signWorkerPayload,
  verifyPassword,
  verifyToken,
  verifyWorkerSignature,
} from '../server/services/crypto.ts';
import {
  XMT_MT5_META,
  XMT_SCALPER_META,
  buildMt4PresetIni,
  buildMt5PresetSet,
  loadVerifiedEx4Buffer,
  verifyEx4Binary,
  verifyMq5Source,
} from '../server/services/eaBinary.ts';
import { createApp } from '../server/app.ts';
import { eaRouter } from '../server/services/eaRouter.ts';
import { store } from '../server/services/store.ts';
import { evaluateStrategySignal, strategyEngine } from '../server/services/strategyEngine.ts';
import { evaluateStrategyFromCandles, strategyEvaluator } from '../server/services/strategyEvaluator.ts';
import {
  PaperClearingAdapter,
} from '../server/brokers/paperAdapter.ts';
import { processLiveTickForSymbol } from '../server/brokers/registry.ts';
import {
  createStateToken,
  isOriginAllowedForCookieMutation,
  parseCookies,
  renderOAuthCallbackHtml,
  validateExternalHttpsUrl,
  validateExternalWssUrl,
  verifyStateToken,
} from '../server/services/oauthHelpers.ts';
import { MAX_SSO_TICKET_TTL_SECONDS, sanitizeSafeReturnPath } from '../server/routes/sso.ts';
import {
  DEFAULT_TRADE_DERIV_AUTH_LOGIN_PATH,
  validateIntegrationConfig,
} from '../server/services/configValidation.ts';
import {
  CANONICAL_TRADE_DERIV_PATHS,
  S2S_NONCE_PATTERN,
  S2S_SIGNATURE_PATTERN,
  STREAM_JWT_AUDIENCE,
  STREAM_JWT_ISSUER,
  STREAM_JWT_SCOPE,
  buildTradeDerivCanonicalString,
  deriveTradeDerivStreamKey,
  extractCanonicalHmacHeaders,
  hashRawBodySha256,
  mapTradeDerivLoginResponse,
  signTradeDerivS2SPayload,
  tradeDerivClient,
  verifyTradeDerivS2SSignature,
  verifyTradeDerivStreamJwt,
} from '../server/services/tradeDerivClient.ts';
import { tradeDerivWsClient } from '../server/services/tradeDerivWsClient.ts';
import { wsHub } from '../server/ws/socketServer.ts';
import {
  REQUIRED_METAT5_SCHEMA,
  evaluateSchemaColumns,
} from '../db/bootstrap.ts';
import {
  getDirectMigrationUrl,
  getNeonPoolStats,
  isUsingPooledUrl,
} from '../db/neon.ts';
import { runtimeMetrics } from '../server/services/metrics.ts';

test('scrypt password hashing and verification', () => {
  const hash = hashPassword('Str0ngTraderPass!');
  assert.equal(verifyPassword('Str0ngTraderPass!', hash), true);
  assert.equal(verifyPassword('WrongPassword!', hash), false);
});

test('AES-256-GCM broker credential encryption roundtrip', () => {
  const secret = { password: 'brokerMasterPassword99', apiKey: 'oanda-key-123' };
  const envelope = encryptCredentials(secret);
  assert.equal(envelope.includes('brokerMasterPassword99'), false);
  const decrypted = decryptCredentials<typeof secret>(envelope);
  assert.deepEqual(decrypted, secret);
});

test('HMAC-SHA256 JWT signing and tamper rejection', () => {
  const token = signToken({
    sub: 'user-1',
    email: 'trader@example.com',
    role: 'trader',
    jti: 'jti-1',
    isAdmin: false,
  });
  const payload = verifyToken(token);
  assert.ok(payload);
  assert.equal(payload.sub, 'user-1');
  assert.equal(payload.isAdmin, false);

  const tampered = token.slice(0, -2) + 'xx';
  assert.equal(verifyToken(tampered), null);
});

test('Margin and profit/loss calculation accuracy', () => {
  const eurusdProfit = calculatePositionProfitUsd('EURUSD', 'buy', 1.0, 1.08, 1.085);
  assert.equal(eurusdProfit, 500);

  const xauSellProfit = calculatePositionProfitUsd('XAUUSD', 'sell', 0.5, 2650, 2640);
  assert.equal(xauSellProfit, 500);

  const margin = calculateRequiredMarginUsd('EURUSD', 1.0, 1.08, 100);
  assert.ok(margin > 1000 && margin < 1200);
});

test('Admin-controlled account classification visibility isolation', () => {
  const demoAccount = {
    id: 'acc-1',
    userId: 'usr-1',
    brokerId: 'brk-1',
    brokerName: 'MetaQuotes',
    serverId: 'srv-1',
    serverName: 'MetaQuotes-Demo',
    adapterType: 'paper_clearing' as const,
    platform: 'mt5' as const,
    metaapiCloudType: null,
    executionEngine: 'NONE' as const,
    accountNumber: '5019283',
    accountName: 'Trader Account',
    actualAccountType: 'demo' as const,
    currency: 'USD',
    leverage: 100,
    balance: 10000,
    credit: 0,
    equity: 10000,
    margin: 0,
    freeMargin: 10000,
    marginLevel: 0,
    connectionStatus: 'connected' as const,
    externalAccountRef: null,
    encryptedCredentials: 'iv:tag:cipher',
    isActive: true,
    isSelected: true,
    lastSyncedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const hiddenView = store.sanitizeAccountForUser(demoAccount, 'hide_classification');
  assert.equal(hiddenView.displayAccountType, null);
  assert.equal(hiddenView.classificationHidden, true);
  assert.equal('actualAccountType' in hiddenView, false);
  assert.equal('encryptedCredentials' in hiddenView, false);

  const visibleView = store.sanitizeAccountForUser(demoAccount, 'show_actual');
  assert.equal(visibleView.displayAccountType, 'demo');
  assert.equal(visibleView.classificationHidden, false);
  assert.equal('encryptedCredentials' in visibleView, false);
});

test('Original XMT Scalper EA v3.0 EX4 binary integrity and preset preservation', () => {
  const res = verifyEx4Binary();
  assert.equal(res.verified, true);
  assert.equal(res.headerValid, true);
  assert.equal(res.byteSize, 95400);
  assert.equal(res.sha256, XMT_SCALPER_META.expectedSha256);

  const loaded = loadVerifiedEx4Buffer();
  assert.equal(loaded.buffer.length, 95400);
  assert.equal(loaded.buffer.subarray(0, 3).toString('ascii'), 'EX-');

  assert.throws(() => loadVerifiedEx4Buffer(XMT_SCALPER_META.assetRelativePath, '0'.repeat(64)));

  const preset = buildMt4PresetIni(true, { MagicNumber: 77007 });
  assert.ok(preset.includes(XMT_SCALPER_META.expectedSha256));
  assert.ok(preset.includes('MagicNumber=77007'));
});

test('Worker HMAC-SHA256 authentication & replay rejection', () => {
  const ts = String(Date.now());
  const body = JSON.stringify({ workerKey: 'vps-01', activeTerminals: 1 });
  const sig = signWorkerPayload('vps-01', ts, body);

  assert.equal(verifyWorkerSignature('vps-01', ts, body, sig), true);
  assert.equal(verifyWorkerSignature('vps-01', ts, body + 'tamper', sig), false);

  const oldTs = String(Date.now() - 10 * 60 * 1000);
  const oldSig = signWorkerPayload('vps-01', oldTs, body);
  assert.equal(verifyWorkerSignature('vps-01', oldTs, body, oldSig), false);
});

test('Hybrid Execution Router: MT5 rejection, strict account isolation, admin activation gate, risk controls & emergency stop', async () => {
  const brokers = await store.listBrokers();
  const servers = await store.listServers();
  const mt4Server = servers.find((s) => s.platform === 'mt4') ?? servers[0];
  const mt5Server = servers.find((s) => s.platform === 'mt5') ?? servers[0];
  const broker = brokers.find((b) => b.id === mt4Server.brokerId) ?? brokers[0];

  const userA = await store.createUser({
    email: `trader-a-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Trader A',
    passwordHash: hashPassword('TestPass123!'),
    roleName: 'trader',
    status: 'active',
  });
  const userB = await store.createUser({
    email: `trader-b-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Trader B',
    passwordHash: hashPassword('TestPass123!'),
    roleName: 'trader',
    status: 'active',
  });

  const accMt5 = await store.createAccount({
    userId: userA.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt5Server.id,
    serverName: mt5Server.serverName,
    adapterType: 'metaapi',
    platform: 'mt5',
    accountNumber: '9911001',
    accountName: 'Trader A MT5',
    actualAccountType: 'demo',
    currency: 'USD',
    leverage: 100,
    balance: 10000,
    credit: 0,
    equity: 10000,
    margin: 0,
    freeMargin: 10000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: true,
  });

  const accMt4A = await store.createAccount({
    userId: userA.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt4Server.id,
    serverName: mt4Server.serverName,
    adapterType: 'metaapi',
    platform: 'mt4',
    accountNumber: '9911002',
    accountName: 'Trader A MT4',
    actualAccountType: 'real',
    currency: 'USD',
    leverage: 500,
    balance: 15000,
    credit: 0,
    equity: 15000,
    margin: 0,
    freeMargin: 15000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: false,
  });

  const accMt4B = await store.createAccount({
    userId: userB.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt4Server.id,
    serverName: mt4Server.serverName,
    adapterType: 'paper_clearing',
    platform: 'mt4',
    accountNumber: '9911003',
    accountName: 'Trader B MT4',
    actualAccountType: 'demo',
    currency: 'USD',
    leverage: 100,
    balance: 5000,
    credit: 0,
    equity: 5000,
    margin: 0,
    freeMargin: 5000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: true,
  });

  const ea = (await store.getEaById('XMT_SCALPER_V3'))!;
  assert.ok(ea);

  // 1. MT4 EX4 rejected on MT5 account
  const mt5Compat = await eaRouter.validateEngineCompatibility(accMt5, ea);
  assert.equal(mt5Compat.compatible, false);

  const actor = { userId: 'admin-test', email: 'admin@test.local', ipAddress: '127.0.0.1' };
  await assert.rejects(() =>
    eaRouter.assignEa({
      userId: userA.id,
      brokerAccountId: accMt5.id,
      eaId: ea.id,
      actor,
    })
  );

  // 2. Cross-user ownership enforcement
  await assert.rejects(() =>
    eaRouter.assignEa({
      userId: userB.id,
      brokerAccountId: accMt4A.id,
      eaId: ea.id,
      actor,
    })
  );

  // 3. Assign EA to User A MT4 account -> starts strictly INACTIVE
  const assignedA = await eaRouter.assignEa({
    userId: userA.id,
    brokerAccountId: accMt4A.id,
    eaId: ea.id,
    executionEngine: 'WINDOWS_VPS',
    symbol: 'EURUSD',
    timeframe: 'M1',
    actor,
  });
  assert.equal(assignedA.assignment.activationStatus, 'inactive');
  assert.equal(assignedA.assignment.tradingEnabled, false);

  // Duplicate assignment on same account blocked
  await assert.rejects(() =>
    eaRouter.assignEa({
      userId: userA.id,
      brokerAccountId: accMt4A.id,
      eaId: ea.id,
      actor,
    })
  );

  // Assign separate EA to User B MT4 account -> isolated
  const assignedB = await eaRouter.assignEa({
    userId: userB.id,
    brokerAccountId: accMt4B.id,
    eaId: ea.id,
    executionEngine: 'WINDOWS_VPS',
    actor,
  });

  // Gate denies execution while inactive
  const inactiveGate = await eaRouter.validateAutomatedExecutionGate({
    userId: userA.id,
    brokerAccountId: accMt4A.id,
    symbol: 'EURUSD',
    requestedVolume: 0.1,
    executionEngine: 'WINDOWS_VPS',
  });
  assert.equal(inactiveGate.allowed, false);

  // 4. Activate User A assignment -> VPS dispatch awaits terminal confirmation
  const activated = await eaRouter.activateEa(assignedA.assignment.id, actor);
  assert.equal(activated.assignment.executionEngine, 'WINDOWS_VPS');
  assert.equal(activated.deployment.terminalConfirmed, false);

  // Simulate confirmed MT4 worker acknowledgement -> transitions A to active while B remains inactive
  await store.updateEaAssignment(assignedA.assignment.id, {
    activationStatus: 'active',
    tradingEnabled: true,
  });
  const checkB = await store.getEaAssignmentById(assignedB.assignment.id);
  assert.equal(checkB?.activationStatus, 'inactive');
  assert.equal(checkB?.tradingEnabled, false);

  // Risk checks enforce maxLotSize
  await store.upsertRiskSettings(accMt4A.id, userA.id, { maxLotSize: 0.25 }, actor.userId);
  const lotOk = await eaRouter.validateAutomatedExecutionGate({
    userId: userA.id,
    brokerAccountId: accMt4A.id,
    symbol: 'EURUSD',
    requestedVolume: 0.2,
    executionEngine: 'WINDOWS_VPS',
  });
  assert.equal(lotOk.allowed, true);

  const lotTooHigh = await eaRouter.validateAutomatedExecutionGate({
    userId: userA.id,
    brokerAccountId: accMt4A.id,
    symbol: 'EURUSD',
    requestedVolume: 1.5,
    executionEngine: 'WINDOWS_VPS',
  });
  assert.equal(lotTooHigh.allowed, false);

  // Emergency Stop halts A and leaves B intact
  const estop = await eaRouter.emergencyStopEa(assignedA.assignment.id, actor, true);
  assert.equal(estop.assignment.activationStatus, 'emergency_stopped');
  assert.equal(estop.assignment.tradingEnabled, false);

  const postEstopGate = await eaRouter.validateAutomatedExecutionGate({
    userId: userA.id,
    brokerAccountId: accMt4A.id,
    symbol: 'EURUSD',
    requestedVolume: 0.05,
    executionEngine: 'WINDOWS_VPS',
  });
  assert.equal(postEstopGate.allowed, false);
});

test('Password-only administrator login authenticates securely and rejects wrong passwords', async () => {
  const prevAdminPass = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = 'SuperSecretAdminPass!2026';

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const badRes = await fetch(`http://127.0.0.1:${port}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'WrongPassword123' }),
    });
    assert.equal(badRes.status, 401);

    const okRes = await fetch(`http://127.0.0.1:${port}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'SuperSecretAdminPass!2026' }),
    });
    assert.equal(okRes.status, 200);
    const data = (await okRes.json()) as { token?: string; admin?: { roleName?: string } };
    assert.ok(data.token);
    assert.equal(data.admin?.roleName, 'super_admin');
  } finally {
    server.close();
    if (prevAdminPass === undefined) {
      delete process.env.ADMIN_PASSWORD;
    } else {
      process.env.ADMIN_PASSWORD = prevAdminPass;
    }
  }
});

test('Native MT5 EA source verification and .set preset generation', () => {
  const mq5Check = verifyMq5Source();
  assert.equal(mq5Check.verified, true);
  assert.equal(mq5Check.byteSize > 1000, true);
  assert.equal(mq5Check.sha256.length, 64);

  const setIni = buildMt5PresetSet(
    'Demo_Balanced',
    {
      fixedLotSize: 0.05,
      stopLossPoints: 180,
      InpEnableTrading: true,
    },
    {
      instanceId: 'xmt-mt5-770011',
      accountNumber: '770011',
      serverName: 'MetaQuotes-Demo',
      magicNumber: 550881,
      selectedStrategy: 'BREAKOUT',
    }
  );
  assert.ok(setIni.includes(`; Binary/Source: ${XMT_MT5_META.binaryFilename}`));
  assert.ok(setIni.includes('InpInstanceId=xmt-mt5-770011'));
  assert.ok(setIni.includes('InpMagicNumber=550881'));
  assert.ok(setIni.includes('fixedLotSize=0.05'));
  assert.ok(setIni.includes('stopLossPoints=180'));
  assert.ok(setIni.includes('InpEnableTrading=true'));
});

test('Native MT5 EA engine lock, real-account live approval gate, worker telemetry, and read-only user isolation', async () => {
  const brokers = await store.listBrokers();
  const servers = await store.listServers();
  const mt4Server = servers.find((s) => s.platform === 'mt4') ?? servers[0];
  const mt5Server = servers.find((s) => s.platform === 'mt5') ?? servers[0];
  const broker = brokers.find((b) => b.id === mt5Server.brokerId) ?? brokers[0];

  const owner = await store.createUser({
    email: `mt5-owner-${generateId().slice(0, 6)}@test.local`,
    fullName: 'MT5 Owner',
    passwordHash: hashPassword('Mt5OwnerPass!1'),
    roleName: 'trader',
    status: 'active',
  });
  const intruder = await store.createUser({
    email: `mt5-intruder-${generateId().slice(0, 6)}@test.local`,
    fullName: 'MT5 Intruder',
    passwordHash: hashPassword('Mt5IntruderPass!1'),
    roleName: 'trader',
    status: 'active',
  });

  const mt4Acc = await store.createAccount({
    userId: owner.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt4Server.id,
    serverName: mt4Server.serverName,
    adapterType: 'paper_clearing',
    platform: 'mt4',
    accountNumber: '8811001',
    accountName: 'Owner MT4',
    actualAccountType: 'demo',
    currency: 'USD',
    leverage: 100,
    balance: 5000,
    credit: 0,
    equity: 5000,
    margin: 0,
    freeMargin: 5000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: false,
  });

  const mt5RealAcc = await store.createAccount({
    userId: owner.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt5Server.id,
    serverName: mt5Server.serverName,
    adapterType: 'metaapi',
    platform: 'mt5',
    accountNumber: '8811002',
    accountName: 'Owner MT5 Real',
    actualAccountType: 'real',
    currency: 'USD',
    leverage: 100,
    balance: 25000,
    credit: 0,
    equity: 25000,
    margin: 0,
    freeMargin: 25000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: true,
  });

  const mt5Ea = (await store.getEaById('XMT_CONFIGURABLE_MT5'))!;
  assert.ok(mt5Ea);
  assert.equal(mt5Ea.platform, 'mt5');

  const actor = { userId: 'admin-mt5', email: 'admin@mt5.local', ipAddress: '127.0.0.1' };

  // MT5 EA rejected on MT4 account
  await assert.rejects(() =>
    eaRouter.assignEa({
      userId: owner.id,
      brokerAccountId: mt4Acc.id,
      eaId: mt5Ea.id,
      actor,
    })
  );

  // Unvalidated strategy MUST be rejected on REAL account until ELIGIBLE + Admin liveApproved
  await assert.rejects(
    () =>
      eaRouter.assignEa({
        userId: owner.id,
        brokerAccountId: mt5RealAcc.id,
        eaId: mt5Ea.id,
        executionEngine: 'WINDOWS_VPS',
        selectedStrategy: 'TREND',
        presetName: 'Demo_Conservative',
        symbol: 'EURUSD',
        timeframe: 'M5',
        actor,
      }),
    /INSUFFICIENT_EVIDENCE|ELIGIBLE|live/i
  );

  const prevTrendStrat = await store.getEaStrategyByIdOrCode('TREND');
  assert.ok(prevTrendStrat);
  await store.updateEaStrategy(prevTrendStrat.id, {
    classification: 'ELIGIBLE',
    liveApproved: true,
    liveApprovedBy: actor.userId,
    liveApprovedAt: new Date().toISOString(),
    validationStatusReason: 'Verified test approval',
  });

  // Assign native MT5 EA to real MT5 account once TREND strategy is ELIGIBLE + liveApproved
  const assigned = await eaRouter.assignEa({
    userId: owner.id,
    brokerAccountId: mt5RealAcc.id,
    eaId: mt5Ea.id,
    executionEngine: 'WINDOWS_VPS',
    selectedStrategy: 'TREND',
    presetName: 'Demo_Conservative',
    symbol: 'EURUSD',
    timeframe: 'M5',
    actor,
  });
  assert.equal(assigned.assignment.selectedStrategy, 'TREND');
  assert.equal(assigned.assignment.liveApproved, false);
  assert.equal(assigned.assignment.executionEngine, 'WINDOWS_VPS');

  // Activate & simulate VPS terminal confirmation -> real account MUST stay monitoring-only until liveApproved
  await eaRouter.activateEa(assigned.assignment.id, actor);
  await store.updateEaAssignment(assigned.assignment.id, {
    activationStatus: 'active',
    adminApproved: true,
    runtimeState: 'MONITORING',
  });

  const preLiveGate = await eaRouter.validateAutomatedExecutionGate({
    userId: owner.id,
    brokerAccountId: mt5RealAcc.id,
    symbol: 'EURUSD',
    requestedVolume: 0.05,
    executionEngine: 'WINDOWS_VPS',
  });
  assert.equal(preLiveGate.allowed, false);

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const workerHeaders = (bodyJson: string) => {
      const ts = String(Date.now());
      return {
        'Content-Type': 'application/json',
        'x-worker-id': 'vps-mt5-01',
        'x-worker-timestamp': ts,
        'x-worker-signature': signWorkerPayload('vps-mt5-01', ts, bodyJson),
      };
    };

    // Worker /mt5/authorize before live approval -> monitoring-only (tradingEnabled = false)
    const authBody1 = JSON.stringify({
      instanceId: assigned.assignment.instanceId,
      login: mt5RealAcc.accountNumber,
      server: mt5RealAcc.serverName,
      accountEnvironment: 2,
    });
    const authRes1 = await fetch(`http://127.0.0.1:${port}/api/worker/mt5/authorize`, {
      method: 'POST',
      headers: workerHeaders(authBody1),
      body: authBody1,
    });
    assert.equal(authRes1.status, 200);
    const authData1 = (await authRes1.json()) as {
      authorized: boolean;
      liveApproved: boolean;
      tradingEnabled: boolean;
      selectedStrategyCode: number;
    };
    assert.equal(authData1.authorized, true);
    assert.equal(authData1.liveApproved, false);
    assert.equal(authData1.tradingEnabled, false);
    assert.equal(authData1.selectedStrategyCode, 1);

    // Explicit Admin Live Trading Approval
    await eaRouter.setLiveTradingApproval({
      assignmentId: assigned.assignment.id,
      approved: true,
      actor,
    });

    const postLiveGate = await eaRouter.validateAutomatedExecutionGate({
      userId: owner.id,
      brokerAccountId: mt5RealAcc.id,
      symbol: 'EURUSD',
      requestedVolume: 0.05,
      executionEngine: 'WINDOWS_VPS',
    });
    assert.equal(postLiveGate.allowed, true);

    // Worker /mt5/authorize after live approval -> tradingEnabled = true
    const authRes2 = await fetch(`http://127.0.0.1:${port}/api/worker/mt5/authorize`, {
      method: 'POST',
      headers: workerHeaders(authBody1),
      body: authBody1,
    });
    assert.equal(authRes2.status, 200);
    const authData2 = (await authRes2.json()) as {
      authorized: boolean;
      liveApproved: boolean;
      tradingEnabled: boolean;
    };
    assert.equal(authData2.authorized, true);
    assert.equal(authData2.liveApproved, true);
    assert.equal(authData2.tradingEnabled, true);

    // Worker /mt5/heartbeat & /mt5/trade-event telemetry
    const hbBody = JSON.stringify({
      instanceId: assigned.assignment.instanceId,
      login: mt5RealAcc.accountNumber,
      server: mt5RealAcc.serverName,
      runtimeState: 2,
      selectedStrategyCode: 1,
      balance: 25120.5,
      equity: 25150.75,
      margin: 120.0,
      freeMargin: 25030.75,
      terminalConnected: true,
      mqlTradeAllowed: true,
      terminalTradeAllowed: true,
      tradingEnabled: true,
    });
    const hbRes = await fetch(`http://127.0.0.1:${port}/api/worker/mt5/heartbeat`, {
      method: 'POST',
      headers: workerHeaders(hbBody),
      body: hbBody,
    });
    assert.equal(hbRes.status, 200);

    const evBody = JSON.stringify({
      instanceId: assigned.assignment.instanceId,
      login: mt5RealAcc.accountNumber,
      transType: 1,
      orderTicket: 400192,
      dealTicket: 800192,
      symbol: 'EURUSD',
      side: 'buy',
      volume: 0.05,
      price: 1.0842,
      retcode: 10009,
      profit: 30.25,
      comment: 'XMT TREND Entry',
    });
    const evRes = await fetch(`http://127.0.0.1:${port}/api/worker/mt5/trade-event`, {
      method: 'POST',
      headers: workerHeaders(evBody),
      body: evBody,
    });
    assert.equal(evRes.status, 201);

    // User read-only /api/trading/ea-status respects hide_classification and blocks intruder
    await store.updateAdminSettings({ accountClassificationVisibility: 'hide_classification' }, actor.userId);
    const expiresAt = new Date(Date.now() + 3600_000).toISOString();
    const ownerJti = `jti-owner-${generateId().slice(0, 8)}`;
    const intruderJti = `jti-intruder-${generateId().slice(0, 8)}`;
    await store.createSession({
      userId: owner.id,
      tokenJti: ownerJti,
      isAdminSession: false,
      ipAddress: '127.0.0.1',
      userAgent: 'node-test',
      expiresAt,
    });
    await store.createSession({
      userId: intruder.id,
      tokenJti: intruderJti,
      isAdminSession: false,
      ipAddress: '127.0.0.1',
      userAgent: 'node-test',
      expiresAt,
    });
    const ownerToken = signToken({
      sub: owner.id,
      email: owner.email,
      role: 'trader',
      jti: ownerJti,
      isAdmin: false,
    });
    const intruderToken = signToken({
      sub: intruder.id,
      email: intruder.email,
      role: 'trader',
      jti: intruderJti,
      isAdmin: false,
    });

    const ownerStatusRes = await fetch(
      `http://127.0.0.1:${port}/api/trading/ea-status?accountId=${encodeURIComponent(mt5RealAcc.id)}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(ownerStatusRes.status, 200);
    const ownerStatus = (await ownerStatusRes.json()) as {
      assigned: boolean;
      readOnly: boolean;
      selectedStrategy: string;
      tradingEnabled: boolean;
      account: { classificationHidden: boolean; displayAccountType: string | null };
      recentEvents: Array<{ symbol: string }>;
    };
    assert.equal(ownerStatus.assigned, true);
    assert.equal(ownerStatus.readOnly, true);
    assert.equal(ownerStatus.selectedStrategy, 'TREND');
    assert.equal(ownerStatus.tradingEnabled, true);
    assert.equal(ownerStatus.account.classificationHidden, true);
    assert.equal(ownerStatus.account.displayAccountType, null);
    assert.equal('actualAccountType' in ownerStatus.account, false);
    assert.equal('liveApproved' in ownerStatus, false);
    assert.equal(ownerStatus.recentEvents[0]?.symbol, 'EURUSD');

    const intruderRes = await fetch(
      `http://127.0.0.1:${port}/api/trading/ea-status?accountId=${encodeURIComponent(mt5RealAcc.id)}`,
      { headers: { Authorization: `Bearer ${intruderToken}` } }
    );
    assert.equal(intruderRes.status, 404);
  } finally {
    await store.updateEaStrategy(prevTrendStrat.id, {
      classification: prevTrendStrat.classification,
      liveApproved: prevTrendStrat.liveApproved,
      liveApprovedBy: prevTrendStrat.liveApprovedBy,
      liveApprovedAt: prevTrendStrat.liveApprovedAt,
      validationStatusReason: prevTrendStrat.validationStatusReason,
    });
    server.close();
  }
});

test('Global broker catalog and 0005 SQL migration cover all major brokers and ExnessKE-MT5Real21', async () => {
  const brokers = await store.listBrokers();
  const servers = await store.listServers();

  const expectedServers = [
    'ExnessKE-MT5Real21',
    'DerivSVG-Server',
    'ICMarketsSC-Live01',
    'Pepperstone-Edge01',
    'XMGlobal-MT5 2',
    'OANDA-v20-Live',
    'Alpaca-Live-v2',
    'FTMO-Demo',
    'Tickmill-Live',
    'RoboForex-Pro',
  ];

  const serverNames = new Set(servers.map((s) => s.serverName));
  for (const name of expectedServers) {
    assert.equal(serverNames.has(name), true, `Missing expected broker server: ${name}`);
  }

  assert.equal(brokers.some((b) => b.code === 'exness_ke'), true);

  const migrationPath = path.resolve(
    process.cwd(),
    'db/migrations/0005_seed_known_brokers_and_servers.sql'
  );
  assert.equal(fs.existsSync(migrationPath), true);
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.ok(sql.includes("'ExnessKE-MT5Real21'"));
  assert.ok(sql.includes("'exness_ke'"));
  assert.ok(sql.includes('ON CONFLICT (server_name) DO NOTHING'));
});

test('OANDA v20 and Alpaca v2 cross-asset instrument mappings', () => {
  assert.equal(toOandaInstrument('EURUSD'), 'EUR_USD');
  assert.equal(toOandaInstrument('XAUUSD'), 'XAU_USD');
  assert.equal(toOandaInstrument('US100'), 'NAS100_USD');
  assert.equal(fromOandaInstrument('SPX500_USD'), 'SPX500');
  assert.equal(fromOandaInstrument('EUR_USD'), 'EURUSD');

  assert.equal(toAlpacaSymbol('BTCUSD'), 'BTC/USD');
  assert.equal(toAlpacaSymbol('ETHUSD'), 'ETH/USD');
  assert.equal(toAlpacaSymbol('NVDA'), 'NVDA');
  assert.equal(fromAlpacaSymbol('BTC/USD'), 'BTCUSD');
  assert.equal(fromAlpacaSymbol('AAPL'), 'AAPL');
});

test('Broker connect supports catalog lookup (ExnessKE-MT5Real21), custom server resolution, and snapshot sync', async () => {
  const trader = await store.createUser({
    email: `broker-flow-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Broker Flow Trader',
    passwordHash: hashPassword('BrokerFlow!123'),
    roleName: 'trader',
    status: 'active',
  });
  const jti = `jti-brk-${generateId().slice(0, 8)}`;
  await store.createSession({
    userId: trader.id,
    tokenJti: jti,
    isAdminSession: false,
    ipAddress: '127.0.0.1',
    userAgent: 'node-test',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const token = signToken({
    sub: trader.id,
    email: trader.email,
    role: 'trader',
    jti,
    isAdmin: false,
  });

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const listRes = await fetch(`http://127.0.0.1:${port}/api/brokers`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as {
      brokers: Array<{
        id: string;
        code: string;
        servers: Array<{ id: string; serverName: string }>;
      }>;
    };

    const exnessBroker = listData.brokers.find((b) =>
      b.servers.some((s) => s.serverName === 'ExnessKE-MT5Real21')
    );
    assert.ok(exnessBroker);
    const exnessServer = exnessBroker.servers.find((s) => s.serverName === 'ExnessKE-MT5Real21')!;

    const connectCatalogRes = await fetch(`http://127.0.0.1:${port}/api/brokers/accounts/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        brokerId: exnessBroker.id,
        serverId: exnessServer.id,
        connectionMode: 'paper_clearing',
        platform: 'mt5',
        accountNumber: '44556677',
        initialDeposit: 12000,
      }),
    });
    assert.equal(connectCatalogRes.status, 201);
    const catalogData = (await connectCatalogRes.json()) as {
      account: { id: string; serverName: string; balance: number };
    };
    assert.equal(catalogData.account.serverName, 'ExnessKE-MT5Real21');
    assert.equal(catalogData.account.balance, 12000);

    const customRes = await fetch(`http://127.0.0.1:${port}/api/brokers/accounts/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        customBrokerName: 'Custom FX Prime',
        customServerName: 'CustomUnlisted-Live99',
        connectionMode: 'paper_clearing',
        platform: 'mt5',
        accountNumber: '77889900',
        initialDeposit: 5000,
      }),
    });
    assert.equal(customRes.status, 201);
    const customData = (await customRes.json()) as {
      account: { id: string; serverName: string; brokerName: string };
    };
    assert.equal(customData.account.serverName, 'CustomUnlisted-Live99');
    assert.ok(await store.getServerByName('CustomUnlisted-Live99'));

    const syncRes = await fetch(
      `http://127.0.0.1:${port}/api/brokers/accounts/${encodeURIComponent(customData.account.id)}/sync`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    assert.equal(syncRes.status, 200);
    const syncData = (await syncRes.json()) as {
      connectionStatus: string;
      positionsCount: number;
      ordersCount: number;
      syncedAt: string;
    };
    assert.equal(syncData.connectionStatus, 'connected');
    assert.equal(syncData.positionsCount, 0);
    assert.equal(syncData.ordersCount, 0);
    assert.ok(syncData.syncedAt);

    // Reconnecting same account updates existing row instead of duplicating
    const reconnectRes = await fetch(`http://127.0.0.1:${port}/api/brokers/accounts/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        brokerId: exnessBroker.id,
        serverId: exnessServer.id,
        connectionMode: 'paper_clearing',
        platform: 'mt5',
        accountNumber: '44556677',
        initialDeposit: 15000,
      }),
    });
    assert.equal(reconnectRes.status, 201);
    const reconnectData = (await reconnectRes.json()) as {
      account: { id: string; balance: number };
    };
    assert.equal(reconnectData.account.id, catalogData.account.id);
    assert.equal(reconnectData.account.balance, 15000);
  } finally {
    server.close();
  }
});

test('MT5 21-timeframe aggregation and broker timeframe mappings cover all timeframes accurately', () => {
  const all21Tfs = [
    'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M10', 'M12', 'M15', 'M20', 'M30',
    'H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'H12', 'D1', 'W1', 'MN',
  ];

  for (const tf of all21Tfs) {
    assert.ok(TIMEFRAME_SECONDS[tf] > 0, `Missing TIMEFRAME_SECONDS for ${tf}`);
    const metaTf = mapMt4TimeframeToMetaApi(tf);
    assert.ok(metaTf.length >= 2, `Invalid MetaApi timeframe for ${tf}`);
    const oandaTf = toOandaGranularity(tf);
    assert.ok(oandaTf.granularity.length >= 1, `Invalid OANDA granularity for ${tf}`);
  }

  assert.equal(mapMt4TimeframeToMetaApi('M2'), '2m');
  assert.equal(mapMt4TimeframeToMetaApi('M20'), '20m');
  assert.equal(mapMt4TimeframeToMetaApi('H12'), '12h');
  assert.equal(mapMt4TimeframeToMetaApi('MN'), '1mn');
  assert.equal(toOandaGranularity('M3').needsAggregation, true);
  assert.equal(toOandaGranularity('H2').granularity, 'H2');
  assert.equal(toOandaGranularity('H2').needsAggregation, false);

  // Verify exact OHLCV bucket aggregation (two 1m bars into one 2m bar)
  const baseTime = 1735689600; // aligned to 120s
  const m1Bars = [
    { time: baseTime, open: 1.084, high: 1.0846, low: 1.0838, close: 1.0843, volume: 12 },
    { time: baseTime + 60, open: 1.0843, high: 1.085, low: 1.0841, close: 1.0848, volume: 18 },
    { time: baseTime + 120, open: 1.0848, high: 1.0852, low: 1.0845, close: 1.0849, volume: 9 },
  ];
  const m2Bars = aggregateCandles(m1Bars, TIMEFRAME_SECONDS.M2, 5);
  assert.equal(m2Bars.length, 2);
  assert.equal(m2Bars[0].time, baseTime);
  assert.equal(m2Bars[0].open, 1.084);
  assert.equal(m2Bars[0].high, 1.085);
  assert.equal(m2Bars[0].low, 1.0838);
  assert.equal(m2Bars[0].close, 1.0848);
  assert.equal(m2Bars[0].volume, 30);

  // Verify Monday UTC weekly alignment
  const wednesdaySec = Math.floor(Date.UTC(2025, 0, 8, 12, 0, 0) / 1000);
  const expectedMondaySec = Math.floor(Date.UTC(2025, 0, 6, 0, 0, 0) / 1000);
  const weekly = aggregateCandles(
    [{ time: wednesdaySec, open: 100, high: 105, low: 99, close: 102, volume: 50 }],
    TIMEFRAME_SECONDS.W1,
    2
  );
  assert.equal(weekly[0].time, expectedMondaySec);
});

test('Live quote updates merge into active candle with rollover and /api/market/candles never fabricates Math.sin mock data', async () => {
  marketData.updateExternalQuote('EURUSD', 1.09125, 1.09137, 'UnitTest Broker Feed');
  const nowSec = Math.floor(Date.now() / 1000);
  const currentBucket = nowSec - (nowSec % 300);
  const prevBucket = currentBucket - 300;

  // Test update on existing current candle
  const updatedSameBar = marketData.mergeQuoteIntoCandles('EURUSD', 'M5', [
    { time: prevBucket, open: 1.09, high: 1.0908, low: 1.0895, close: 1.0905, volume: 25 },
    { time: currentBucket, open: 1.0905, high: 1.0909, low: 1.0902, close: 1.0906, volume: 10 },
  ]);
  assert.equal(updatedSameBar.length, 2);
  assert.equal(updatedSameBar[1].close, 1.09125);
  assert.equal(updatedSameBar[1].high, 1.09125);

  // Test rollover to new active bar when latest bar is from previous bucket
  const rolledOver = marketData.mergeQuoteIntoCandles('EURUSD', 'M5', [
    { time: prevBucket, open: 1.09, high: 1.0908, low: 1.0895, close: 1.0905, volume: 25 },
  ]);
  assert.equal(rolledOver.length, 2);
  assert.equal(rolledOver[1].time, currentBucket);
  assert.equal(rolledOver[1].open, 1.0905);
  assert.equal(rolledOver[1].close, 1.09125);

  // Verify /api/market/candles never returns synthetic 'Spot-Anchored' bars when upstream feeds fail
  const trader = await store.createUser({
    email: `candles-test-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Candles Tester',
    passwordHash: hashPassword('CandlesPass!1'),
    roleName: 'trader',
    status: 'active',
  });
  const jti = `jti-cndl-${generateId().slice(0, 8)}`;
  await store.createSession({
    userId: trader.id,
    tokenJti: jti,
    isAdminSession: false,
    ipAddress: '127.0.0.1',
    userAgent: 'node-test',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const token = signToken({
    sub: trader.id,
    email: trader.email,
    role: 'trader',
    jti,
    isAdmin: false,
  });

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  const originalFetch = globalThis.fetch;
  try {
    // Stub outbound fetch only for external hosts while allowing local test server calls
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith(`http://127.0.0.1:${port}`)) {
        return originalFetch(input, init);
      }
      throw new Error('Offline simulated');
    }) as typeof fetch;

    const res = await originalFetch(
      `http://127.0.0.1:${port}/api/market/candles?symbol=AAPL&timeframe=M10&count=50`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      symbol: string;
      timeframe: string;
      candles: unknown[];
      source: string;
    };
    assert.equal(data.symbol, 'AAPL');
    assert.equal(data.timeframe, 'M10');
    assert.equal(Array.isArray(data.candles), true);
    assert.equal(data.source.includes('Spot-Anchored'), false);
    assert.equal(data.source, 'Market Feed Unavailable');
    assert.equal(data.candles.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});


test('MT5 21-timeframe aggregation and broker timeframe mappings cover all timeframes accurately', () => {
  const all21Tfs = [
    'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M10', 'M12', 'M15', 'M20', 'M30',
    'H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'H12', 'D1', 'W1', 'MN',
  ];

  for (const tf of all21Tfs) {
    assert.ok(TIMEFRAME_SECONDS[tf] > 0, `Missing TIMEFRAME_SECONDS for ${tf}`);
    const metaTf = mapMt4TimeframeToMetaApi(tf);
    assert.ok(metaTf.length >= 2, `Invalid MetaApi timeframe for ${tf}`);
    const oandaTf = toOandaGranularity(tf);
    assert.ok(oandaTf.granularity.length >= 1, `Invalid OANDA granularity for ${tf}`);
  }

  assert.equal(mapMt4TimeframeToMetaApi('M2'), '2m');
  assert.equal(mapMt4TimeframeToMetaApi('M20'), '20m');
  assert.equal(mapMt4TimeframeToMetaApi('H12'), '12h');
  assert.equal(mapMt4TimeframeToMetaApi('MN'), '1mn');
  assert.equal(toOandaGranularity('M3').needsAggregation, true);
  assert.equal(toOandaGranularity('H2').granularity, 'H2');
  assert.equal(toOandaGranularity('H2').needsAggregation, false);

  // Verify exact OHLCV bucket aggregation (two 1m bars into one 2m bar)
  const baseTime = 1735689600; // aligned to 120s
  const m1Bars = [
    { time: baseTime, open: 1.084, high: 1.0846, low: 1.0838, close: 1.0843, volume: 12 },
    { time: baseTime + 60, open: 1.0843, high: 1.085, low: 1.0841, close: 1.0848, volume: 18 },
    { time: baseTime + 120, open: 1.0848, high: 1.0852, low: 1.0845, close: 1.0849, volume: 9 },
  ];
  const m2Bars = aggregateCandles(m1Bars, TIMEFRAME_SECONDS.M2, 5);
  assert.equal(m2Bars.length, 2);
  assert.equal(m2Bars[0].time, baseTime);
  assert.equal(m2Bars[0].open, 1.084);
  assert.equal(m2Bars[0].high, 1.085);
  assert.equal(m2Bars[0].low, 1.0838);
  assert.equal(m2Bars[0].close, 1.0848);
  assert.equal(m2Bars[0].volume, 30);

  // Verify Monday UTC weekly alignment
  const wednesdaySec = Math.floor(Date.UTC(2025, 0, 8, 12, 0, 0) / 1000);
  const expectedMondaySec = Math.floor(Date.UTC(2025, 0, 6, 0, 0, 0) / 1000);
  const weekly = aggregateCandles(
    [{ time: wednesdaySec, open: 100, high: 105, low: 99, close: 102, volume: 50 }],
    TIMEFRAME_SECONDS.W1,
    2
  );
  assert.equal(weekly[0].time, expectedMondaySec);
});

test('Live quote updates merge into active candle with rollover and /api/market/candles never fabricates Math.sin mock data', async () => {
  marketData.updateExternalQuote('EURUSD', 1.09125, 1.09137, 'UnitTest Broker Feed');
  const nowSec = Math.floor(Date.now() / 1000);
  const currentBucket = nowSec - (nowSec % 300);
  const prevBucket = currentBucket - 300;

  // Test update on existing current candle
  const updatedSameBar = marketData.mergeQuoteIntoCandles('EURUSD', 'M5', [
    { time: prevBucket, open: 1.09, high: 1.0908, low: 1.0895, close: 1.0905, volume: 25 },
    { time: currentBucket, open: 1.0905, high: 1.0909, low: 1.0902, close: 1.0906, volume: 10 },
  ]);
  assert.equal(updatedSameBar.length, 2);
  assert.equal(updatedSameBar[1].close, 1.09125);
  assert.equal(updatedSameBar[1].high, 1.09125);

  // Test rollover to new active bar when latest bar is from previous bucket
  const rolledOver = marketData.mergeQuoteIntoCandles('EURUSD', 'M5', [
    { time: prevBucket, open: 1.09, high: 1.0908, low: 1.0895, close: 1.0905, volume: 25 },
  ]);
  assert.equal(rolledOver.length, 2);
  assert.equal(rolledOver[1].time, currentBucket);
  assert.equal(rolledOver[1].open, 1.0905);
  assert.equal(rolledOver[1].close, 1.09125);

  // Verify /api/market/candles never returns synthetic 'Spot-Anchored' bars when upstream feeds fail
  const trader = await store.createUser({
    email: `candles-test-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Candles Tester',
    passwordHash: hashPassword('CandlesPass!1'),
    roleName: 'trader',
    status: 'active',
  });
  const jti = `jti-cndl-${generateId().slice(0, 8)}`;
  await store.createSession({
    userId: trader.id,
    tokenJti: jti,
    isAdminSession: false,
    ipAddress: '127.0.0.1',
    userAgent: 'node-test',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const token = signToken({
    sub: trader.id,
    email: trader.email,
    role: 'trader',
    jti,
    isAdmin: false,
  });

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  const originalFetch = globalThis.fetch;
  try {
    // Stub outbound fetch only for external hosts while allowing local test server calls
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith(`http://127.0.0.1:${port}`)) {
        return originalFetch(input, init);
      }
      throw new Error('Offline simulated');
    }) as typeof fetch;

    const res = await originalFetch(
      `http://127.0.0.1:${port}/api/market/candles?symbol=AAPL&timeframe=M10&count=50`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      symbol: string;
      timeframe: string;
      candles: unknown[];
      source: string;
    };
    assert.equal(data.symbol, 'AAPL');
    assert.equal(data.timeframe, 'M10');
    assert.equal(Array.isArray(data.candles), true);
    assert.equal(data.source.includes('Spot-Anchored'), false);
    assert.equal(data.source, 'Market Feed Unavailable');
    assert.equal(data.candles.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});

test('Admin Strategy CRUD, authorization enforcement, and system strategy deletion guard', async () => {
  const trader = await store.createUser({
    email: `strat-trader-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Strategy NonAdmin',
    passwordHash: hashPassword('TraderPass!123'),
    roleName: 'trader',
    status: 'active',
  });
  const admin = await store.createUser({
    email: `strat-admin-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Strategy Admin',
    passwordHash: hashPassword('AdminPass!1234'),
    roleName: 'super_admin',
    status: 'active',
  });
  const exp = new Date(Date.now() + 3600_000).toISOString();
  const traderJti = `jti-trd-${generateId().slice(0, 8)}`;
  const adminJti = `jti-adm-${generateId().slice(0, 8)}`;
  await store.createSession({ userId: trader.id, tokenJti: traderJti, isAdminSession: false, ipAddress: '127.0.0.1', userAgent: 'test', expiresAt: exp });
  await store.createSession({ userId: admin.id, tokenJti: adminJti, isAdminSession: true, ipAddress: '127.0.0.1', userAgent: 'test', expiresAt: exp });

  const traderToken = signToken({ sub: trader.id, email: trader.email, role: 'trader', jti: traderJti, isAdmin: false });
  const adminToken = signToken({ sub: admin.id, email: admin.email, role: 'super_admin', jti: adminJti, isAdmin: true });

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    // Non-admin trader cannot manage strategies
    const deniedRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/strategies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traderToken}` },
      body: JSON.stringify({ code: 'UNAUTHORIZED', name: 'Nope', baseEngine: 'TREND' }),
    });
    assert.equal(deniedRes.status, 403);

    const customCode = `CUSTOM_SCALP_${generateId().slice(0, 6).toUpperCase()}`;

    // Admin creates custom strategy
    const createRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/strategies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        code: customCode,
        name: 'Custom EMA Scalper',
        description: 'M5 EMA crossover',
        baseEngine: 'TREND',
        timeframe: 'M5',
        allowedSymbols: ['EURUSD'],
        parameters: { lotSize: 0.03, stopLossPoints: 150, takeProfitPoints: 300 },
        isActive: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { strategy: { code: string; isSystem: boolean; isActive: boolean } };
    assert.equal(created.strategy.code, customCode);
    assert.equal(created.strategy.isActive, true);

    // Admin edits & toggles active status
    const patchRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/strategies/${customCode}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isActive: false, parameters: { lotSize: 0.04, takeProfitPoints: 360 } }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as { strategy: { isActive: boolean; parameters: { lotSize: number } } };
    assert.equal(patched.strategy.isActive, false);
    assert.equal(patched.strategy.parameters.lotSize, 0.04);

    // Built-in system strategy cannot be deleted
    const delSysRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/strategies/TREND`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delSysRes.status, 400);

    // Custom strategy can be deleted
    const delCustomRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/strategies/${customCode}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delCustomRes.status, 200);
  } finally {
    server.close();
  }
});

test('Secure EX4/EX5 binary upload validation, SHA-256 verification, and cloud hosting enforcement', async () => {
  const admin = await store.createUser({
    email: `upload-admin-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Upload Admin',
    passwordHash: hashPassword('UploadPass!123'),
    roleName: 'super_admin',
    status: 'active',
  });
  const trader = await store.createUser({
    email: `upload-trader-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Upload Trader',
    passwordHash: hashPassword('TraderPass!123'),
    roleName: 'trader',
    status: 'active',
  });
  const brokers = await store.listBrokers();
  const servers = await store.listServers();
  const mt4Srv = servers.find((s) => s.platform === 'mt4') ?? servers[0];
  const broker = brokers.find((b) => b.id === mt4Srv.brokerId) ?? brokers[0];
  const mt4Acc = await store.createAccount({
    userId: trader.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt4Srv.id,
    serverName: mt4Srv.serverName,
    adapterType: 'paper_clearing',
    platform: 'mt4',
    accountNumber: `5566${generateId().slice(0, 4)}`,
    accountName: 'Upload Test MT4',
    actualAccountType: 'demo',
    currency: 'USD',
    leverage: 100,
    balance: 10000,
    credit: 0,
    equity: 10000,
    margin: 0,
    freeMargin: 10000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: true,
  });

  const adminJti = `jti-upl-${generateId().slice(0, 8)}`;
  await store.createSession({
    userId: admin.id,
    tokenJti: adminJti,
    isAdminSession: true,
    ipAddress: '127.0.0.1',
    userAgent: 'test',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const adminToken = signToken({ sub: admin.id, email: admin.email, role: 'super_admin', jti: adminJti, isAdmin: true });

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    // Reject non-EX4/EX5 extension
    const badExt = await fetch(`http://127.0.0.1:${port}/api/admin/ea/registry/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        filename: 'malware.js',
        contentBase64: Buffer.from('console.log(1234567890);').toString('base64'),
      }),
    });
    assert.equal(badExt.status, 400);

    // Reject script masquerading as .ex4
    const badScript = await fetch(`http://127.0.0.1:${port}/api/admin/ea/registry/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        filename: 'fake.ex4',
        contentBase64: Buffer.from('<script>alert("xss")</script>12345').toString('base64'),
      }),
    });
    assert.equal(badScript.status, 400);

    // Upload valid compiled .ex4 and .ex5 payloads
    const ex4Buf = Buffer.concat([Buffer.from('EX-MT4TEST'), Buffer.alloc(64, 0x05)]);
    const okEx4 = await fetch(`http://127.0.0.1:${port}/api/admin/ea/registry/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        filename: 'AlphaGrid.ex4',
        name: 'Alpha Grid MT4',
        version: '2.1',
        contentBase64: ex4Buf.toString('base64'),
      }),
    });
    assert.equal(okEx4.status, 201);
    const ex4Json = (await okEx4.json()) as { ea: { id: string; sha256: string; compatibleHosting: string; binaryFormat: string } };
    assert.equal(ex4Json.ea.binaryFormat, 'ex4');
    assert.equal(ex4Json.ea.sha256.length, 64);
    assert.equal(ex4Json.ea.compatibleHosting, 'METAAPI_G1_OR_WINDOWS_VPS');

    const ex5Buf = Buffer.concat([Buffer.from('EX5MT5TEST'), Buffer.alloc(64, 0x07)]);
    const okEx5 = await fetch(`http://127.0.0.1:${port}/api/admin/ea/registry/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        filename: 'MomentumPro.ex5',
        name: 'Momentum Pro MT5',
        version: '3.0',
        contentBase64: ex5Buf.toString('base64'),
      }),
    });
    assert.equal(okEx5.status, 201);
    const ex5Json = (await okEx5.json()) as { ea: { id: string; compatibleHosting: string; binaryFormat: string } };
    assert.equal(ex5Json.ea.binaryFormat, 'ex5');
    assert.equal(ex5Json.ea.compatibleHosting, 'WINDOWS_VPS_MT5');

    // Uploaded EX4 binary MUST NOT run via BACKEND_METAAPI engine
    const badAssign = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        userId: trader.id,
        brokerAccountId: mt4Acc.id,
        eaId: ex4Json.ea.id,
        executionEngine: 'BACKEND_METAAPI',
        selectedStrategy: 'TREND',
      }),
    });
    assert.equal(badAssign.status, 400);

    // Deactivate & delete custom uploaded EAs
    const patchEa = await fetch(`http://127.0.0.1:${port}/api/admin/ea/registry/${encodeURIComponent(ex4Json.ea.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isActive: false }),
    });
    assert.equal(patchEa.status, 200);

    const delEx4 = await fetch(`http://127.0.0.1:${port}/api/admin/ea/registry/${encodeURIComponent(ex4Json.ea.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delEx4.status, 200);

    const delEx5 = await fetch(`http://127.0.0.1:${port}/api/admin/ea/registry/${encodeURIComponent(ex5Json.ea.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delEx5.status, 200);
  } finally {
    server.close();
  }
});

test('Backend Strategy Engine signals, MetaApi/adapter execution, duplicate-order prevention, auto-trade toggle & manual MT5 isolation', async () => {
  // 1. Verify all 4 strategy signal engines produce accurate signals on synthetic OHLC series
  const baseTs = 1735689600;
  const trendBars = Array.from({ length: 30 }, (_, i) => {
    const close = i < 29 ? 1.1 - i * 0.0005 : 1.135;
    return { time: baseTs + i * 300, open: close - 0.0002, high: close + 0.0004, low: close - 0.0004, close, volume: 100 };
  });
  const trendSig = evaluateStrategySignal({ baseEngine: 'TREND', bars: trendBars, useLatestBar: true });
  assert.equal(trendSig.side, 'buy');

  const breakoutBars = Array.from({ length: 30 }, (_, i) => {
    const close = i < 29 ? 1.09 : 1.098;
    return { time: baseTs + i * 300, open: 1.089, high: i < 29 ? 1.091 : 1.0985, low: 1.088, close, volume: 100 };
  });
  const breakoutSig = evaluateStrategySignal({ baseEngine: 'BREAKOUT', bars: breakoutBars, useLatestBar: true });
  assert.equal(breakoutSig.side, 'buy');

  const mrBars = Array.from({ length: 30 }, (_, i) => {
    const close = i < 29 ? 1.2 - i * 0.004 : 1.088; // sharp drop to oversold RSI then rebound
    return { time: baseTs + i * 300, open: close, high: close + 0.0005, low: close - 0.0005, close, volume: 100 };
  });
  const mrSig = evaluateStrategySignal({ baseEngine: 'MEAN_REVERSION', bars: mrBars, useLatestBar: true });
  assert.equal(mrSig.side, 'buy');

  // 2. End-to-end backend automated execution, duplicate-order prevention, and manual trade isolation
  const trader = await store.createUser({
    email: `engine-trader-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Engine Trader',
    passwordHash: hashPassword('EnginePass!123'),
    roleName: 'trader',
    status: 'active',
  });
  const admin = await store.createUser({
    email: `engine-admin-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Engine Admin',
    passwordHash: hashPassword('EngineAdmin!123'),
    roleName: 'super_admin',
    status: 'active',
  });
  const brokers = await store.listBrokers();
  const servers = await store.listServers();
  const mt5Srv = servers.find((s) => s.platform === 'mt5') ?? servers[0];
  const broker = brokers.find((b) => b.id === mt5Srv.brokerId) ?? brokers[0];
  const acc = await store.createAccount({
    userId: trader.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt5Srv.id,
    serverName: mt5Srv.serverName,
    adapterType: 'paper_clearing',
    platform: 'mt5',
    accountNumber: `6677${generateId().slice(0, 4)}`,
    accountName: 'Engine Test MT5',
    actualAccountType: 'demo',
    currency: 'USD',
    leverage: 100,
    balance: 20000,
    credit: 0,
    equity: 20000,
    margin: 0,
    freeMargin: 20000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: true,
  });

  const exp = new Date(Date.now() + 3600_000).toISOString();
  const traderJti = `jti-eng-t-${generateId().slice(0, 8)}`;
  const adminJti = `jti-eng-a-${generateId().slice(0, 8)}`;
  await store.createSession({ userId: trader.id, tokenJti: traderJti, isAdminSession: false, ipAddress: '127.0.0.1', userAgent: 'test', expiresAt: exp });
  await store.createSession({ userId: admin.id, tokenJti: adminJti, isAdminSession: true, ipAddress: '127.0.0.1', userAgent: 'test', expiresAt: exp });

  const traderToken = signToken({ sub: trader.id, email: trader.email, role: 'trader', jti: traderJti, isAdmin: false });
  const adminToken = signToken({ sub: admin.id, email: admin.email, role: 'super_admin', jti: adminJti, isAdmin: true });

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  const origGetCandles = marketData.getCandles.bind(marketData);
  try {
    // Seed live quote & deterministic candles for EURUSD M5
    marketData.updateExternalQuote('EURUSD', 1.106, 1.10612, 'UnitTest Live Feed');
    marketData.getCandles = async () => ({ candles: trendBars, source: 'UnitTest Candles' });

    // Assign BACKEND_METAAPI strategy-only (eaId = null)
    const assignRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        userId: trader.id,
        brokerAccountId: acc.id,
        eaId: null,
        executionEngine: 'BACKEND_METAAPI',
        selectedStrategy: 'TREND',
        symbol: 'EURUSD',
        timeframe: 'M5',
      }),
    });
    assert.equal(assignRes.status, 201);
    const assignJson = (await assignRes.json()) as { assignment: { id: string; activationStatus: string; tradingEnabled: boolean } };
    assert.equal(assignJson.assignment.activationStatus, 'inactive');
    assert.equal(assignJson.assignment.tradingEnabled, false);

    // Activate backend strategy
    const actRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments/${assignJson.assignment.id}/activate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(actRes.status, 200);

    // Run backend strategy engine tick -> opens 1 real trade
    const tick1 = await strategyEngine.runTick({ useLatestBar: true });
    assert.equal(tick1.tradesExecuted >= 1, true);
    const posAfterTick1 = await store.listPositionsByAccount(acc.id);
    assert.equal(posAfterTick1.length, 1);
    assert.ok(posAfterTick1[0].comment.startsWith('AUTO:TREND'));

    const updatedAssign = await store.getEaAssignmentById(assignJson.assignment.id);
    assert.equal(updatedAssign?.lastBarTime, trendBars[trendBars.length - 1].time);
    assert.ok(updatedAssign?.lastSignalKey);

    // Run second tick on same bar -> duplicate-order guard prevents second trade
    const tick2 = await strategyEngine.runTick({ useLatestBar: true });
    assert.equal(tick2.tradesExecuted, 0);
    assert.equal((await store.listPositionsByAccount(acc.id)).length, 1);

    // Admin disables automated trading permission -> user retains full manual MT5 trading
    const permRes = await fetch(
      `http://127.0.0.1:${port}/api/admin/ea/assignments/${assignJson.assignment.id}/trading-permission`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ tradingEnabled: false }),
      }
    );
    assert.equal(permRes.status, 200);
    const permJson = (await permRes.json()) as { assignment: { tradingEnabled: boolean } };
    assert.equal(permJson.assignment.tradingEnabled, false);

    // Normal manual MT5 order STILL succeeds while automated trading is OFF
    const manualRes = await fetch(`http://127.0.0.1:${port}/api/trading/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traderToken}` },
      body: JSON.stringify({
        accountId: acc.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.05,
      }),
    });
    assert.equal(manualRes.status, 201);

    // Paginated admin routes return pagination metadata
    const [uPageRes, aPageRes, logPageRes] = await Promise.all([
      fetch(`http://127.0.0.1:${port}/api/admin/users?page=1&limit=2`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      fetch(`http://127.0.0.1:${port}/api/admin/accounts?page=1&limit=2`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      fetch(`http://127.0.0.1:${port}/api/admin/audit-logs?page=1&limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
    ]);
    assert.equal(uPageRes.status, 200);
    assert.equal(aPageRes.status, 200);
    assert.equal(logPageRes.status, 200);
    const uPageJson = (await uPageRes.json()) as { users: unknown[]; pagination: { limit: number; total: number } };
    assert.ok(uPageJson.users.length <= 2);
    assert.ok(uPageJson.pagination.total >= 2);
  } finally {
    marketData.getCandles = origGetCandles;
    server.close();
  }
});

test('Audit fixes: uploaded EX4/EX5 end-to-end worker deployment, atomic signal lock, cron auth, WS expiry, MetaApi refs & 0007 migration', async () => {
  const migration0007 = path.resolve(process.cwd(), 'db/migrations/0007_audit_constraints_and_reliability.sql');
  assert.equal(fs.existsSync(migration0007), true);
  const sql0007 = fs.readFileSync(migration0007, 'utf8');
  assert.ok(sql0007.includes("'TRADING'"));
  assert.ok(sql0007.includes('ALTER COLUMN ex4_sha256 DROP NOT NULL'));
  assert.ok(sql0007.includes('ON UPDATE CASCADE ON DELETE SET DEFAULT'));

  const admin = await store.createUser({
    email: `audit-admin-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Audit Admin',
    passwordHash: hashPassword('AuditAdmin!123'),
    roleName: 'super_admin',
    status: 'active',
  });
  const trader = await store.createUser({
    email: `audit-trader-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Audit Trader',
    passwordHash: hashPassword('AuditTrader!123'),
    roleName: 'trader',
    status: 'active',
  });
  const brokers = await store.listBrokers();
  const servers = await store.listServers();
  const mt4Srv = servers.find((s) => s.platform === 'mt4') ?? servers[0];
  const mt5Srv = servers.find((s) => s.platform === 'mt5') ?? servers[0];
  const broker4 = brokers.find((b) => b.id === mt4Srv.brokerId) ?? brokers[0];
  const broker5 = brokers.find((b) => b.id === mt5Srv.brokerId) ?? brokers[0];

  const mt4Acc = await store.createAccount({
    userId: trader.id,
    brokerId: broker4.id,
    brokerName: broker4.name,
    serverId: mt4Srv.id,
    serverName: mt4Srv.serverName,
    adapterType: 'paper_clearing',
    platform: 'mt4',
    accountNumber: `4010${generateId().slice(0, 4)}`,
    accountName: 'Audit MT4 Demo',
    actualAccountType: 'demo',
    currency: 'USD',
    leverage: 100,
    balance: 10000,
    credit: 0,
    equity: 10000,
    margin: 0,
    freeMargin: 10000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: false,
  });

  const mt5Acc = await store.createAccount({
    userId: trader.id,
    brokerId: broker5.id,
    brokerName: broker5.name,
    serverId: mt5Srv.id,
    serverName: mt5Srv.serverName,
    adapterType: 'paper_clearing',
    platform: 'mt5',
    accountNumber: `5010${generateId().slice(0, 4)}`,
    accountName: 'Audit MT5 Demo',
    actualAccountType: 'demo',
    currency: 'USD',
    leverage: 100,
    balance: 10000,
    credit: 0,
    equity: 10000,
    margin: 0,
    freeMargin: 10000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: true,
  });

  const activeExp = new Date(Date.now() + 3600_000).toISOString();
  const expiredExp = new Date(Date.now() - 60_000).toISOString();
  const adminJti = `jti-aud-a-${generateId().slice(0, 8)}`;
  const traderJti = `jti-aud-t-${generateId().slice(0, 8)}`;
  const expiredJti = `jti-aud-exp-${generateId().slice(0, 8)}`;

  await store.createSession({ userId: admin.id, tokenJti: adminJti, isAdminSession: true, ipAddress: '127.0.0.1', userAgent: 'test', expiresAt: activeExp });
  await store.createSession({ userId: trader.id, tokenJti: traderJti, isAdminSession: false, ipAddress: '127.0.0.1', userAgent: 'test', expiresAt: activeExp });
  await store.createSession({ userId: trader.id, tokenJti: expiredJti, isAdminSession: false, ipAddress: '127.0.0.1', userAgent: 'test', expiresAt: expiredExp });

  const adminToken = signToken({ sub: admin.id, email: admin.email, role: 'super_admin', jti: adminJti, isAdmin: true });
  const traderToken = signToken({ sub: trader.id, email: trader.email, role: 'trader', jti: traderJti, isAdmin: false });
  const expiredToken = signToken({ sub: trader.id, email: trader.email, role: 'trader', jti: expiredJti, isAdmin: false });

  const prevCronSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'audit-cron-secret-value-2026';

  const app = createApp();
  const server = app.listen(0);
  wsHub.attach(server);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    // 1. Uploaded EX4 and EX5 end-to-end assign -> activate -> worker binary download & SHA-256 check
    const uploadTag = generateId().slice(0, 6);
    const ex4Raw = Buffer.concat([Buffer.from(`EX-AUDIT4-${uploadTag}`), Buffer.alloc(64, 0x11)]);
    const ex4Hash = crypto.createHash('sha256').update(ex4Raw).digest('hex');
    const up4 = await fetch(`http://127.0.0.1:${port}/api/admin/ea/registry/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ filename: `AuditScalper4_${uploadTag}.ex4`, name: `Audit Scalper 4 ${uploadTag}`, contentBase64: ex4Raw.toString('base64') }),
    });
    assert.equal(up4.status, 201);
    const up4Json = (await up4.json()) as { ea: { id: string; code: string } };

    const ex5Raw = Buffer.concat([Buffer.from(`EX5AUDIT5-${uploadTag}`), Buffer.alloc(64, 0x22)]);
    const ex5Hash = crypto.createHash('sha256').update(ex5Raw).digest('hex');
    const up5 = await fetch(`http://127.0.0.1:${port}/api/admin/ea/registry/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ filename: `AuditTrend5_${uploadTag}.ex5`, name: `Audit Trend 5 ${uploadTag}`, contentBase64: ex5Raw.toString('base64') }),
    });
    assert.equal(up5.status, 201);
    const up5Json = (await up5.json()) as { ea: { id: string; code: string } };

    const assign4Res = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        userId: trader.id,
        brokerAccountId: mt4Acc.id,
        eaId: up4Json.ea.id,
        executionEngine: 'WINDOWS_VPS',
        selectedStrategy: 'TREND',
      }),
    });
    assert.equal(assign4Res.status, 201);
    const assign4Json = (await assign4Res.json()) as { assignment: { id: string } };

    const assign5Res = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        userId: trader.id,
        brokerAccountId: mt5Acc.id,
        eaId: up5Json.ea.id,
        executionEngine: 'WINDOWS_VPS',
        selectedStrategy: 'TREND',
      }),
    });
    assert.equal(assign5Res.status, 201);
    const assign5Json = (await assign5Res.json()) as { assignment: { id: string } };

    const act4 = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments/${assign4Json.assignment.id}/activate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(act4.status, 200);

    const act5 = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments/${assign5Json.assignment.id}/activate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(act5.status, 200);

    const signGet = (workerId: string) => {
      const ts = String(Date.now());
      return {
        'x-worker-id': workerId,
        'x-worker-timestamp': ts,
        'x-worker-signature': signWorkerPayload(workerId, ts, ''),
      };
    };

    const dl4 = await fetch(`http://127.0.0.1:${port}/api/worker/ex4/${up4Json.ea.code}`, {
      headers: signGet('vps-audit-01'),
    });
    assert.equal(dl4.status, 200);
    const dl4Buf = Buffer.from(await dl4.arrayBuffer());
    assert.equal(crypto.createHash('sha256').update(dl4Buf).digest('hex'), ex4Hash);

    const dl5 = await fetch(`http://127.0.0.1:${port}/api/worker/ex5/${up5Json.ea.code}`, {
      headers: signGet('vps-audit-01'),
    });
    assert.equal(dl5.status, 200);
    const dl5Buf = Buffer.from(await dl5.arrayBuffer());
    assert.equal(crypto.createHash('sha256').update(dl5Buf).digest('hex'), ex5Hash);

    // Worker heartbeat lists binaryFormat & downloadPath
    const hbBody = JSON.stringify({ hostname: 'win-audit', activeTerminals: 0, status: 'online' });
    const hbTs = String(Date.now());
    const hbRes = await fetch(`http://127.0.0.1:${port}/api/worker/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-id': 'vps-audit-01',
        'x-worker-timestamp': hbTs,
        'x-worker-signature': signWorkerPayload('vps-audit-01', hbTs, hbBody),
      },
      body: hbBody,
    });
    assert.equal(hbRes.status, 200);
    const hbJson = (await hbRes.json()) as {
      assignments: Array<{ assignmentId: string; binaryFormat: string | null; downloadPath: string | null }>;
    };
    const hb5 = hbJson.assignments.find((a) => a.assignmentId === assign5Json.assignment.id);
    assert.equal(hb5?.binaryFormat, 'ex5');
    assert.ok(hb5?.downloadPath?.includes(`/api/worker/ex5/${up5Json.ea.code}`));

    // 2. Atomic concurrent signal claim & release
    const [claim1, claim2] = await Promise.all([
      store.claimStrategySignal(assign5Json.assignment.id, 1735699999, 'TREND:EURUSD:M5:buy:1735699999'),
      store.claimStrategySignal(assign5Json.assignment.id, 1735699999, 'TREND:EURUSD:M5:buy:1735699999'),
    ]);
    assert.equal(Number(claim1) + Number(claim2), 1);
    await store.releaseStrategySignal(assign5Json.assignment.id, 'TREND:EURUSD:M5:buy:1735699999');
    const claim3 = await store.claimStrategySignal(assign5Json.assignment.id, 1735699999, 'TREND:EURUSD:M5:buy:1735699999');
    assert.equal(claim3, true);

    // 3. Cron security enforcement
    const cronUnauth = await fetch(`http://127.0.0.1:${port}/api/cron/strategy-tick`);
    assert.equal(cronUnauth.status, 401);
    const cronBad = await fetch(`http://127.0.0.1:${port}/api/cron/worker-health`, {
      headers: { Authorization: 'Bearer wrong-secret' },
    });
    assert.equal(cronBad.status, 401);
    const cronOk = await fetch(`http://127.0.0.1:${port}/api/cron/strategy-tick`, {
      headers: { Authorization: 'Bearer audit-cron-secret-value-2026' },
    });
    assert.equal(cronOk.status, 200);
    const cronAdminOk = await fetch(`http://127.0.0.1:${port}/api/cron/worker-health`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(cronAdminOk.status, 200);

    // 4. WebSocket rejects expired token for user-private events while accepting active session
    const expiredSocket = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(expiredToken)}`);
    const activeSocket = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(traderToken)}`);
    const expiredEvents: unknown[] = [];
    const activeEvents: unknown[] = [];

    await Promise.all([
      new Promise<void>((resolve, reject) => {
        expiredSocket.once('open', () => resolve());
        expiredSocket.once('error', reject);
      }),
      new Promise<void>((resolve, reject) => {
        activeSocket.once('open', () => resolve());
        activeSocket.once('error', reject);
      }),
    ]);

    expiredSocket.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as { type?: string };
      if (msg.type === 'audit:private') expiredEvents.push(msg);
    });
    activeSocket.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as { type?: string };
      if (msg.type === 'audit:private') activeEvents.push(msg);
    });

    await new Promise((r) => setTimeout(r, 80));
    wsHub.sendToUser(trader.id, { type: 'audit:private', secret: 'ok' });
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(expiredEvents.length, 0);
    assert.equal(activeEvents.length, 1);

    expiredSocket.close();
    activeSocket.close();

    // 5. MetaApi rejects modify/close/cancel when external refs are missing (no silent false local execution)
    const prevMetaToken = process.env.METAAPI_TOKEN;
    process.env.METAAPI_TOKEN = 'dummy-token-for-ref-guard';
    await assert.rejects(() =>
      metaApiAdapter.closePosition({
        account: { ...mt5Acc, adapterType: 'metaapi', externalAccountRef: null },
        position: {
          id: 'pos-missing-ref',
          ticketNumber: 1,
          accountId: mt5Acc.id,
          userId: trader.id,
          orderId: 'ord-1',
          symbol: 'EURUSD',
          side: 'buy',
          volume: 0.01,
          openPrice: 1.08,
          currentPrice: 1.081,
          stopLoss: null,
          takeProfit: null,
          swap: 0,
          commission: 0,
          profit: 1,
          comment: 'test',
          externalPositionId: null,
          openedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      })
    );
    if (prevMetaToken === undefined) delete process.env.METAAPI_TOKEN;
    else process.env.METAAPI_TOKEN = prevMetaToken;
  } finally {
    if (prevCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevCronSecret;
    wsHub.close();
    server.close();
  }
});

function buildTrendPullbackSeries(count: number, startPrice = 1.08, stepUp = 0.00028) {
  const baseTs = 1735689600;
  const bars: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const cycle = i % 10;
    const prev = price;
    if (cycle === 3) {
      // Short 1-bar pullback dip below fast EMA without triggering wide stop, setting up reclaim signal
      price = prev - 0.0011;
      bars.push({
        time: baseTs + i * 300,
        open: prev,
        high: prev + 0.0002,
        low: price - 0.0002,
        close: price,
        volume: 120,
      });
    } else if (cycle === 4) {
      // Reclaim bar -> triggers TREND BUY signal, followed by strong upside continuation hitting TP
      price = prev + 0.0017;
      bars.push({
        time: baseTs + i * 300,
        open: prev,
        high: price + 0.0004,
        low: prev - 0.0001,
        close: price,
        volume: 160,
      });
    } else {
      price = prev + stepUp;
      bars.push({
        time: baseTs + i * 300,
        open: prev,
        high: price + 0.0006,
        low: prev - 0.0002,
        close: price,
        volume: 110,
      });
    }
  }
  return bars;
}

function buildWhipsawLosingSeries(count: number, centerPrice = 1.12) {
  const baseTs = 1735689600;
  const bars: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> = [];
  let prevClose = centerPrice;
  for (let i = 0; i < count; i++) {
    const phase = i % 6;
    const target =
      phase === 0
        ? centerPrice + 0.0025
        : phase === 1
          ? centerPrice - 0.0028
          : phase === 2
            ? centerPrice + 0.0026
            : phase === 3
              ? centerPrice - 0.0027
              : phase === 4
                ? centerPrice + 0.0022
                : centerPrice - 0.0024;
    const high = Math.max(prevClose, target) + 0.0022;
    const low = Math.min(prevClose, target) - 0.0022;
    bars.push({
      time: baseTs + i * 300,
      open: prevClose,
      high,
      low,
      close: target,
      volume: 150,
    });
    prevClose = target;
  }
  return bars;
}

test('Strategy Intelligence Centre: migration 0008, realistic cost deduction, screening gates, win-rate independence & non-guarantee disclaimer', async () => {
  const migration0008 = path.resolve(process.cwd(), 'db/migrations/0008_strategy_intelligence_validation.sql');
  assert.equal(fs.existsSync(migration0008), true);
  const sql0008 = fs.readFileSync(migration0008, 'utf8');
  assert.ok(sql0008.includes('strategy_evaluations'));
  assert.ok(sql0008.includes('strategy_alerts'));
  assert.ok(sql0008.includes('live_approved'));

  const baseStrategy = (await store.getEaStrategyByIdOrCode('TREND'))!;
  assert.ok(baseStrategy);
  const strat = {
    ...baseStrategy,
    id: 'strat-eval-test',
    code: 'TEST_TREND_PRO',
    isActive: true,
    classification: 'INSUFFICIENT_EVIDENCE' as const,
    parameters: { fastEmaPeriod: 5, slowEmaPeriod: 15, lotSize: 0.05, stopLossPoints: 180, takeProfitPoints: 260 },
  };

  // 1. Insufficient evidence when < 200 completed backtest trades
  const shortCandles = buildTrendPullbackSeries(180);
  const insuff = evaluateStrategyFromCandles({
    strategy: strat,
    candleSets: [{ symbol: 'EURUSD', candles: shortCandles, source: 'Test Feed' }],
    accounts: [],
    users: [],
    assignments: [],
    history: [],
  });
  assert.equal(insuff.evaluation.classification, 'INSUFFICIENT_EVIDENCE');
  assert.equal(insuff.evaluation.screeningChecks.minTrades200, false);
  assert.ok(insuff.evaluation.disclaimer.toLowerCase().includes('do not guarantee'));

  // 2. Realistic broker costs (spread, commission, slippage) meaningfully reduce net profit vs zero-cost
  const richCandles1 = buildTrendPullbackSeries(1900, 1.05, 0.00028);
  const richCandles2 = buildTrendPullbackSeries(1900, 1.24, 0.00028);
  const zeroCostEval = evaluateStrategyFromCandles({
    strategy: strat,
    candleSets: [
      { symbol: 'EURUSD', candles: richCandles1, source: 'HistFeed' },
      { symbol: 'GBPUSD', candles: richCandles2, source: 'HistFeed' },
    ],
    accounts: [],
    users: [],
    assignments: [],
    history: [],
    spreadPoints: 0,
    commissionPerLotUsd: 0,
    slippagePoints: 0,
  });
  const costedEval = evaluateStrategyFromCandles({
    strategy: strat,
    candleSets: [
      { symbol: 'EURUSD', candles: richCandles1, source: 'HistFeed' },
      { symbol: 'GBPUSD', candles: richCandles2, source: 'HistFeed' },
    ],
    accounts: [],
    users: [],
    assignments: [],
    history: [],
    spreadPoints: 15,
    commissionPerLotUsd: 7,
    slippagePoints: 3,
  });
  assert.ok(costedEval.evaluation.backtestTrades >= 200, `Expected >=200 IS trades, got ${costedEval.evaluation.backtestTrades}`);
  assert.ok(costedEval.evaluation.backtestNetProfit < zeroCostEval.evaluation.backtestNetProfit);
  assert.equal(costedEval.evaluation.screeningChecks.minTrades200, true);
  assert.equal(costedEval.evaluation.screeningChecks.profitFactorAbove130, true);
  assert.equal(costedEval.evaluation.screeningChecks.maxDrawdownBelow15, true);
  assert.equal(costedEval.evaluation.screeningChecks.positiveNetExpectancy, true);
  assert.equal(costedEval.evaluation.screeningChecks.positiveOutOfSample, true);
  assert.equal(costedEval.evaluation.screeningChecks.forwardDemo48Hours, false);
  assert.equal(costedEval.evaluation.screeningChecks.winRateThresholdImposed, false);
  // Passes historical & OOS gates, waits in TESTING for 48-hour forward demo
  assert.equal(costedEval.evaluation.classification, 'TESTING');

  // 3. Rejects strategy with >= 200 trades that fails PF > 1.30 / positive expectancy / OOS
  const whipsawA = buildWhipsawLosingSeries(1800, 1.12);
  const whipsawB = buildWhipsawLosingSeries(1800, 1.28);
  const rejectedEval = evaluateStrategyFromCandles({
    strategy: {
      ...strat,
      code: 'TEST_WHIPSAW_BAD',
      parameters: { fastEmaPeriod: 3, slowEmaPeriod: 7, lotSize: 0.1, stopLossPoints: 80, takeProfitPoints: 220 },
    },
    candleSets: [
      { symbol: 'EURUSD', candles: whipsawA, source: 'WhipsawFeed' },
      { symbol: 'GBPUSD', candles: whipsawB, source: 'WhipsawFeed' },
    ],
    accounts: [],
    users: [],
    assignments: [],
    history: [],
  });
  assert.ok(rejectedEval.evaluation.backtestTrades >= 200, `Expected >=200 bad trades, got ${rejectedEval.evaluation.backtestTrades}`);
  assert.equal(rejectedEval.evaluation.classification, 'REJECTED');

  // 4. Forward demo >= 4 weeks (28 days) and >= 10 verified trades promotes TESTING -> ELIGIBLE
  const nowMs = Date.now();
  const demoUser = {
    id: 'usr-demo-1',
    email: 'demo1@test.local',
    fullName: 'Demo One',
    passwordHash: 'x',
    roleId: 'role-trader',
    roleName: 'trader' as const,
    status: 'active' as const,
    watchlistSymbols: ['EURUSD'],
    preferences: {},
    lastLoginAt: new Date(nowMs).toISOString(),
    lastActivityAt: new Date(nowMs).toISOString(),
    createdAt: new Date(nowMs - 40 * 86400_000).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  };
  const demoAcc = {
    id: 'acc-demo-1',
    userId: demoUser.id,
    brokerId: 'brk-1',
    brokerName: 'MetaQuotes',
    serverId: 'srv-1',
    serverName: 'MetaQuotes-Demo',
    adapterType: 'paper_clearing' as const,
    platform: 'mt5' as const,
    metaapiCloudType: null,
    executionEngine: 'BACKEND_METAAPI' as const,
    accountNumber: '112233',
    accountName: 'Demo 1',
    actualAccountType: 'demo' as const,
    currency: 'USD',
    leverage: 100,
    balance: 10000,
    credit: 0,
    equity: 10450,
    margin: 0,
    freeMargin: 10450,
    marginLevel: 0,
    connectionStatus: 'connected' as const,
    externalAccountRef: null,
    encryptedCredentials: 'enc',
    isActive: true,
    isSelected: true,
    lastSyncedAt: new Date(nowMs).toISOString(),
    createdAt: new Date(nowMs - 40 * 86400_000).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  };
  const demoHistory = Array.from({ length: 12 }, (_, idx) => {
    const daysAgo = 35 - idx * 3;
    // Only 5 wins out of 12 (~41.7% win rate), yet strong positive R:R -> net profitable!
    // Proves accurate win-rate tracking without imposing an arbitrary minimum win-rate gate.
    const isWin = idx % 3 === 0 || idx === 1;
    return {
      id: `hist-d-${idx}`,
      dealTicket: 90000 + idx,
      orderTicket: 91000 + idx,
      positionTicket: 92000 + idx,
      accountId: demoAcc.id,
      userId: demoUser.id,
      symbol: 'EURUSD',
      side: 'buy' as const,
      entryType: 'out' as const,
      volume: 0.05,
      openPrice: 1.09,
      closePrice: isWin ? 1.096 : 1.0888,
      stopLoss: 1.0885,
      takeProfit: 1.096,
      swap: 0,
      commission: -0.35,
      profit: isWin ? 90 : -20,
      comment: `AUTO:${strat.code}:M5`,
      openedAt: new Date(nowMs - daysAgo * 86400_000).toISOString(),
      closedAt: new Date(nowMs - daysAgo * 86400_000 + 3600_000).toISOString(),
    };
  });
  const eligibleEval = evaluateStrategyFromCandles({
    strategy: strat,
    candleSets: [
      { symbol: 'EURUSD', candles: richCandles1, source: 'HistFeed' },
      { symbol: 'GBPUSD', candles: richCandles2, source: 'HistFeed' },
    ],
    accounts: [demoAcc],
    users: [demoUser],
    assignments: [],
    history: demoHistory,
    nowMs,
  });
  assert.equal(eligibleEval.evaluation.classification, 'ELIGIBLE');
  assert.ok(eligibleEval.evaluation.demoWinRate < 50, `Expected <50% win rate in demo fixture, got ${eligibleEval.evaluation.demoWinRate}`);
  assert.equal(eligibleEval.evaluation.screeningChecks.winRateThresholdImposed, false);
  assert.equal(eligibleEval.evaluation.screeningChecks.forwardDemo48Hours, true);
  assert.ok(eligibleEval.evaluation.demoHoursCompleted >= 48);
  assert.equal(eligibleEval.evaluation.demoRemainingHours, 0);
  assert.equal(eligibleEval.evaluation.demoDaysCompleted, 35);
  assert.equal(eligibleEval.evaluation.demoTrades, 12);
});

test('Strategy Intelligence governance: real-account gate, promotion blocking, per-user isolation, and deterioration auto-pause', async () => {
  const admin = await store.createUser({
    email: `si-admin-${generateId().slice(0, 6)}@test.local`,
    fullName: 'SI Admin',
    passwordHash: hashPassword('SiAdminPass!1'),
    roleName: 'super_admin',
    status: 'active',
  });
  const traderA = await store.createUser({
    email: `si-user-a-${generateId().slice(0, 6)}@test.local`,
    fullName: 'SI User A',
    passwordHash: hashPassword('SiUserPass!1'),
    roleName: 'trader',
    status: 'active',
  });
  const traderB = await store.createUser({
    email: `si-user-b-${generateId().slice(0, 6)}@test.local`,
    fullName: 'SI User B',
    passwordHash: hashPassword('SiUserPass!2'),
    roleName: 'trader',
    status: 'active',
  });

  const brokers = await store.listBrokers();
  const servers = await store.listServers();
  const mt5Srv = servers.find((s) => s.platform === 'mt5') ?? servers[0];
  const broker = brokers.find((b) => b.id === mt5Srv.brokerId) ?? brokers[0];

  const demoAccA = await store.createAccount({
    userId: traderA.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt5Srv.id,
    serverName: mt5Srv.serverName,
    adapterType: 'paper_clearing',
    platform: 'mt5',
    accountNumber: `7701${generateId().slice(0, 4)}`,
    accountName: 'SI Demo A',
    actualAccountType: 'demo',
    currency: 'USD',
    leverage: 100,
    balance: 10000,
    credit: 0,
    equity: 10000,
    margin: 0,
    freeMargin: 10000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: true,
  });

  const demoAccB = await store.createAccount({
    userId: traderB.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt5Srv.id,
    serverName: mt5Srv.serverName,
    adapterType: 'paper_clearing',
    platform: 'mt5',
    accountNumber: `7702${generateId().slice(0, 4)}`,
    accountName: 'SI Demo B',
    actualAccountType: 'demo',
    currency: 'USD',
    leverage: 100,
    balance: 10000,
    credit: 0,
    equity: 10000,
    margin: 0,
    freeMargin: 10000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: true,
  });

  const realAccA = await store.createAccount({
    userId: traderA.id,
    brokerId: broker.id,
    brokerName: broker.name,
    serverId: mt5Srv.id,
    serverName: mt5Srv.serverName,
    adapterType: 'paper_clearing',
    platform: 'mt5',
    accountNumber: `7703${generateId().slice(0, 4)}`,
    accountName: 'SI Real A',
    actualAccountType: 'real',
    currency: 'USD',
    leverage: 100,
    balance: 15000,
    credit: 0,
    equity: 15000,
    margin: 0,
    freeMargin: 15000,
    marginLevel: 0,
    connectionStatus: 'connected',
    isActive: true,
    isSelected: false,
  });

  const exp = new Date(Date.now() + 3600_000).toISOString();
  const adminJti = `jti-si-adm-${generateId().slice(0, 8)}`;
  const traderJti = `jti-si-trd-${generateId().slice(0, 8)}`;
  await store.createSession({ userId: admin.id, tokenJti: adminJti, isAdminSession: true, ipAddress: '127.0.0.1', userAgent: 'test', expiresAt: exp });
  await store.createSession({ userId: traderA.id, tokenJti: traderJti, isAdminSession: false, ipAddress: '127.0.0.1', userAgent: 'test', expiresAt: exp });

  const adminToken = signToken({ sub: admin.id, email: admin.email, role: 'super_admin', jti: adminJti, isAdmin: true });
  const traderToken = signToken({ sub: traderA.id, email: traderA.email, role: 'trader', jti: traderJti, isAdmin: false });

  const stratCode = `SI_STRAT_${generateId().slice(0, 6).toUpperCase()}`;
  const app = createApp();
  const server = app.listen(0);
  // Prevent Node's default 5s keepAliveTimeout from closing pooled loopback sockets during >5s monitor runs
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  const origGetCandles = marketData.getCandles.bind(marketData);
  try {
    // Seed historical candles so evaluateStrategy builds real >= 200 IS + OOS trades
    const seriesA = buildTrendPullbackSeries(1900, 1.06, 0.00028);
    const seriesB = buildTrendPullbackSeries(1900, 1.25, 0.00028);
    marketData.getCandles = async (symbol: string) => ({
      candles: symbol === 'GBPUSD' ? seriesB : seriesA,
      source: 'UnitTest MultiSymbol Feed',
    });

    // Non-admin blocked from Strategy Intelligence endpoints
    const nonAdminRank = await fetch(`http://127.0.0.1:${port}/api/admin/ea/strategies/rankings`, {
      headers: { Authorization: `Bearer ${traderToken}` },
    });
    assert.equal(nonAdminRank.status, 403);

    // Admin creates custom strategy
    const createRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/strategies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        code: stratCode,
        name: 'SI Verified Trend',
        description: 'Multi-stage test strategy',
        baseEngine: 'TREND',
        timeframe: 'M5',
        allowedSymbols: ['EURUSD', 'GBPUSD'],
        parameters: { fastEmaPeriod: 5, slowEmaPeriod: 15, lotSize: 0.05, stopLossPoints: 180, takeProfitPoints: 260 },
        isActive: true,
      }),
    });
    assert.equal(createRes.status, 201);

    // Unvalidated strategy cannot be live-approved (400 + promotion_blocked alert)
    const blockApproveRes = await fetch(
      `http://127.0.0.1:${port}/api/admin/ea/strategies/${stratCode}/live-approve`,
      { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(blockApproveRes.status, 400);

    // Evaluate before 48h demo -> TESTING (allowed on demo, blocked on real)
    const evalTestingRes = await fetch(
      `http://127.0.0.1:${port}/api/admin/ea/strategies/${stratCode}/evaluate`,
      { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(evalTestingRes.status, 200);
    const evalTestingJson = (await evalTestingRes.json()) as { evaluation: { classification: string } };
    assert.equal(evalTestingJson.evaluation.classification, 'TESTING');

    const realBlockedRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        userId: traderA.id,
        brokerAccountId: realAccA.id,
        eaId: null,
        executionEngine: 'BACKEND_METAAPI',
        selectedStrategy: stratCode,
      }),
    });
    assert.equal(realBlockedRes.status, 400);

    // Demo assignment succeeds for TESTING
    const demoAssignRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        userId: traderA.id,
        brokerAccountId: demoAccA.id,
        eaId: null,
        executionEngine: 'BACKEND_METAAPI',
        selectedStrategy: stratCode,
      }),
    });
    assert.equal(demoAssignRes.status, 201);

    // Record isolated per-user demo history (32 days span) + unrelated manual trade on demoAccA (must NOT pollute strategy stats!)
    const now = Date.now();
    for (let i = 0; i < 12; i++) {
      const daysAgo = 34 - i * 3;
      const win = i % 4 !== 3;
      await store.createHistoryRecord({
        accountId: demoAccA.id,
        userId: traderA.id,
        dealTicket: 80100 + i,
        orderTicket: 81100 + i,
        positionTicket: 82100 + i,
        symbol: 'EURUSD',
        side: 'buy',
        entryType: 'out',
        volume: 0.05,
        openPrice: 1.09,
        closePrice: win ? 1.094 : 1.0885,
        stopLoss: 1.088,
        takeProfit: 1.094,
        swap: 0,
        commission: -0.35,
        profit: win ? 55 : -20,
        comment: `AUTO:${stratCode}:M5`,
        openedAt: new Date(now - daysAgo * 86400_000).toISOString(),
        closedAt: new Date(now - daysAgo * 86400_000 + 3600_000).toISOString(),
      });
    }
    // User B isolated demo trades (smaller positive set)
    for (let i = 0; i < 3; i++) {
      await store.createHistoryRecord({
        accountId: demoAccB.id,
        userId: traderB.id,
        dealTicket: 80200 + i,
        orderTicket: 81200 + i,
        positionTicket: 82200 + i,
        symbol: 'EURUSD',
        side: 'buy',
        entryType: 'out',
        volume: 0.05,
        openPrice: 1.09,
        closePrice: 1.093,
        stopLoss: 1.088,
        takeProfit: 1.093,
        swap: 0,
        commission: -0.35,
        profit: 32,
        comment: `AUTO:${stratCode}:M5`,
        openedAt: new Date(now - (10 - i) * 86400_000).toISOString(),
        closedAt: new Date(now - (10 - i) * 86400_000 + 3600_000).toISOString(),
      });
    }
    // Manual trade without AUTO: prefix -> must stay excluded from strategy metrics
    await store.createHistoryRecord({
      accountId: demoAccA.id,
      userId: traderA.id,
      dealTicket: 80999,
      orderTicket: 81999,
      positionTicket: 82999,
      symbol: 'EURUSD',
      side: 'sell',
      entryType: 'out',
      volume: 1.0,
      openPrice: 1.09,
      closePrice: 1.15,
      stopLoss: null,
      takeProfit: null,
      swap: 0,
      commission: 0,
      profit: -6000,
      comment: 'Manual user trade',
      openedAt: new Date(now - 2 * 86400_000).toISOString(),
      closedAt: new Date(now - 2 * 86400_000 + 1800_000).toISOString(),
    });

    // Re-evaluate -> now ELIGIBLE with isolated per-user metrics (manual -6000 excluded!)
    const evalEligRes = await fetch(
      `http://127.0.0.1:${port}/api/admin/ea/strategies/${stratCode}/evaluate`,
      { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(evalEligRes.status, 200);
    const evalEligJson = (await evalEligRes.json()) as {
      evaluation: {
        classification: string;
        demoTrades: number;
        demoNetProfit: number;
        perUserMetrics: Array<{ userId: string; actualAccountType: string; trades: number; netProfit: number }>;
      };
    };
    assert.equal(evalEligJson.evaluation.classification, 'ELIGIBLE');
    assert.equal(evalEligJson.evaluation.demoTrades, 15);
    assert.ok(evalEligJson.evaluation.demoNetProfit > 0);
    const userAMetric = evalEligJson.evaluation.perUserMetrics.find((m) => m.userId === traderA.id && m.actualAccountType === 'demo');
    const userBMetric = evalEligJson.evaluation.perUserMetrics.find((m) => m.userId === traderB.id && m.actualAccountType === 'demo');
    assert.equal(userAMetric?.trades, 12);
    assert.equal(userBMetric?.trades, 3);

    // Admin approves ELIGIBLE strategy for live trading -> real account assignment now succeeds
    const approveRes = await fetch(
      `http://127.0.0.1:${port}/api/admin/ea/strategies/${stratCode}/live-approve`,
      { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(approveRes.status, 200);

    const realAssignRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        userId: traderA.id,
        brokerAccountId: realAccA.id,
        eaId: null,
        executionEngine: 'BACKEND_METAAPI',
        selectedStrategy: stratCode,
      }),
    });
    assert.equal(realAssignRes.status, 201);
    const realAssignJson = (await realAssignRes.json()) as { assignment: { id: string } };
    await store.updateEaAssignment(realAssignJson.assignment.id, {
      activationStatus: 'active',
      tradingEnabled: true,
      liveApproved: true,
    });

    // Simulate live deterioration (drawdown >= 15% on real account) -> lightweight monitor auto-pauses strategy & revokes live
    await store.createHistoryRecord({
      accountId: realAccA.id,
      userId: traderA.id,
      dealTicket: 80501,
      orderTicket: 81501,
      positionTicket: 82501,
      symbol: 'EURUSD',
      side: 'buy',
      entryType: 'out',
      volume: 1.0,
      openPrice: 1.1,
      closePrice: 1.07,
      stopLoss: 1.07,
      takeProfit: 1.12,
      swap: 0,
      commission: -7,
      profit: -3200, // 32% drawdown on 10k monitor capital
      comment: `AUTO:${stratCode}:M5`,
      openedAt: new Date(now - 3600_000).toISOString(),
      closedAt: new Date(now - 1800_000).toISOString(),
    });

    const mon = await strategyEvaluator.runLightweightMonitorIfDue(true);
    assert.equal(mon.ran, true);
    assert.ok(mon.alertsTriggered >= 1);

    const pausedStrat = await store.getEaStrategyByIdOrCode(stratCode);
    assert.equal(pausedStrat?.classification, 'PAUSED');
    assert.equal(pausedStrat?.liveApproved, false);

    const haltedRealAssign = await store.getEaAssignmentById(realAssignJson.assignment.id);
    assert.equal(haltedRealAssign?.tradingEnabled, false);
    assert.equal(haltedRealAssign?.activationStatus, 'paused');

    // Rankings dashboard lists PAUSED classification and unacknowledged alert, then acknowledge works
    const rankRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/strategies/rankings`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(rankRes.status, 200);
    const rankJson = (await rankRes.json()) as {
      rankings: Array<{ strategy: { code: string }; classification: string; liveApproved: boolean }>;
      alerts: Array<{ id: string; strategyCode: string; acknowledged: boolean }>;
      disclaimer: string;
    };
    const entry = rankJson.rankings.find((r) => r.strategy.code === stratCode);
    assert.equal(entry?.classification, 'PAUSED');
    assert.equal(entry?.liveApproved, false);
    assert.ok(rankJson.disclaimer.toLowerCase().includes('do not guarantee'));

    const openAlert = rankJson.alerts.find((a) => a.strategyCode === stratCode && !a.acknowledged);
    assert.ok(openAlert);

    const ackRes = await fetch(`http://127.0.0.1:${port}/api/admin/ea/alerts/${openAlert.id}/acknowledge`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(ackRes.status, 200);
  } finally {
    marketData.getCandles = origGetCandles;
    server.close();
  }
});

test('48-hour consecutive forward demo timer enforcement, invalidation resets, Vercel Hobby crons & worker tick', async () => {
  const migration0009 = path.resolve(process.cwd(), 'db/migrations/0009_48h_demo_validation_and_worker.sql');
  assert.equal(fs.existsSync(migration0009), true);

  // 1. Verify vercel.json complies with Vercel Hobby daily cron limits (no */5 or sub-daily schedule)
  const vercelCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
    crons?: Array<{ path: string; schedule: string }>;
  };
  assert.ok(Array.isArray(vercelCfg.crons) && vercelCfg.crons.length >= 2);
  for (const cron of vercelCfg.crons) {
    assert.ok(!cron.schedule.includes('*/'), `Sub-daily cron schedule forbidden on Vercel Hobby: ${cron.schedule}`);
    const parts = cron.schedule.trim().split(/\s+/);
    assert.equal(parts.length, 5);
    assert.ok(parts[0] !== '*' && parts[1] !== '*', `Cron ${cron.path} must run at most once daily (${cron.schedule})`);
  }

  // 2. Verify exact 48-hour boundary: 47.5h stays TESTING; 48.0h promotes to ELIGIBLE
  const baseStrategy = (await store.getEaStrategyByIdOrCode('TREND'))!;
  const strat = {
    ...baseStrategy,
    id: 'strat-48h-boundary',
    code: 'TEST_48H_BOUNDARY',
    isActive: true,
    classification: 'INSUFFICIENT_EVIDENCE' as const,
    parameters: { fastEmaPeriod: 5, slowEmaPeriod: 15, lotSize: 0.05, stopLossPoints: 180, takeProfitPoints: 260 },
  };
  const rich1 = buildTrendPullbackSeries(1900, 1.05, 0.00028);
  const rich2 = buildTrendPullbackSeries(1900, 1.24, 0.00028);

  const nowMs = Date.now();
  const demoUser = {
    id: 'usr-48h-1',
    email: 'demo48@test.local',
    fullName: 'Demo 48h',
    passwordHash: 'x',
    roleId: 'role-trader',
    roleName: 'trader' as const,
    status: 'active' as const,
    watchlistSymbols: ['EURUSD'],
    preferences: {},
    lastLoginAt: new Date(nowMs).toISOString(),
    lastActivityAt: new Date(nowMs).toISOString(),
    createdAt: new Date(nowMs - 5 * 86400_000).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  };
  const demoAcc = {
    id: 'acc-48h-1',
    userId: demoUser.id,
    brokerId: 'brk-1',
    brokerName: 'MetaQuotes',
    serverId: 'srv-1',
    serverName: 'MetaQuotes-Demo',
    adapterType: 'metaapi' as const,
    platform: 'mt5' as const,
    metaapiCloudType: 'cloud-g2' as const,
    executionEngine: 'BACKEND_METAAPI' as const,
    accountNumber: '484848',
    accountName: 'MetaApi Demo 48h',
    actualAccountType: 'demo' as const,
    currency: 'USD',
    leverage: 100,
    balance: 10000,
    credit: 0,
    equity: 10350,
    margin: 0,
    freeMargin: 10350,
    marginLevel: 0,
    connectionStatus: 'connected' as const,
    externalAccountRef: 'metaapi-acc-48h',
    encryptedCredentials: 'enc',
    isActive: true,
    isSelected: true,
    lastSyncedAt: new Date(nowMs).toISOString(),
    createdAt: new Date(nowMs - 5 * 86400_000).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  };

  const makeTradesStartingHoursAgo = (startHoursAgo: number) =>
    Array.from({ length: 10 }, (_, idx) => {
      const openedMs = nowMs - (startHoursAgo - idx * 4) * 3_600_000;
      return {
        id: `hist-48h-${startHoursAgo}-${idx}`,
        dealTicket: 70000 + idx,
        orderTicket: 71000 + idx,
        positionTicket: 72000 + idx,
        accountId: demoAcc.id,
        userId: demoUser.id,
        symbol: 'EURUSD',
        side: 'buy' as const,
        entryType: 'out' as const,
        volume: 0.05,
        openPrice: 1.09,
        closePrice: 1.093,
        stopLoss: 1.088,
        takeProfit: 1.093,
        swap: 0,
        commission: -0.35,
        profit: 35,
        comment: `AUTO:${strat.code}:M5`,
        openedAt: new Date(openedMs).toISOString(),
        closedAt: new Date(openedMs + 1800_000).toISOString(),
      };
    });

  // 47.5 hours -> MUST remain TESTING
  const at475 = evaluateStrategyFromCandles({
    strategy: strat,
    candleSets: [
      { symbol: 'EURUSD', candles: rich1, source: 'HistFeed' },
      { symbol: 'GBPUSD', candles: rich2, source: 'HistFeed' },
    ],
    accounts: [demoAcc],
    users: [demoUser],
    assignments: [],
    history: makeTradesStartingHoursAgo(47.5),
    nowMs,
  });
  assert.equal(at475.evaluation.classification, 'TESTING');
  assert.equal(at475.evaluation.screeningChecks.forwardDemo48Hours, false);
  assert.equal(at475.evaluation.demoHoursCompleted, 47.5);
  assert.equal(at475.evaluation.demoRemainingHours, 0.5);
  assert.equal(at475.evaluation.demoTimerValid, true);

  // 48.0 hours -> ELIGIBLE with MetaApi Cloud execution source recorded
  const at480 = evaluateStrategyFromCandles({
    strategy: strat,
    candleSets: [
      { symbol: 'EURUSD', candles: rich1, source: 'HistFeed' },
      { symbol: 'GBPUSD', candles: rich2, source: 'HistFeed' },
    ],
    accounts: [demoAcc],
    users: [demoUser],
    assignments: [],
    history: makeTradesStartingHoursAgo(48.0),
    nowMs,
  });
  assert.equal(at480.evaluation.classification, 'ELIGIBLE');
  assert.equal(at480.evaluation.screeningChecks.forwardDemo48Hours, true);
  assert.equal(at480.evaluation.demoHoursCompleted, 48);
  assert.equal(at480.evaluation.demoRemainingHours, 0);
  assert.ok(at480.evaluation.demoExecutionSources.includes('MetaApi Cloud'));

  // 3. Invalid execution evidence (incomplete MetaApi ref or broker error) resets 48h timer
  const corruptedMetaAcc = { ...demoAcc, externalAccountRef: null };
  const activeDemoAssign = {
    id: 'assign-48h-err',
    userId: demoUser.id,
    brokerAccountId: demoAcc.id,
    eaId: null,
    executionEngine: 'BACKEND_METAAPI' as const,
    workerId: null,
    activationStatus: 'active' as const,
    tradingEnabled: true,
    selectedStrategy: strat.code,
    runtimeState: 'MONITORING' as const,
    adminApproved: true,
    liveApproved: false,
    liveApprovedBy: null,
    liveApprovedAt: null,
    magicNumber: 740999,
    instanceId: null,
    presetName: 'Default',
    symbol: 'EURUSD',
    timeframe: 'M5',
    sessionLockToken: null,
    activatedBy: null,
    activatedAt: new Date(nowMs - 48 * 3_600_000).toISOString(),
    pausedAt: null,
    revokedAt: null,
    emergencyStoppedAt: null,
    createdAt: new Date(nowMs - 48 * 3_600_000).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  };
  const resetByInvalidMeta = evaluateStrategyFromCandles({
    strategy: strat,
    candleSets: [
      { symbol: 'EURUSD', candles: rich1, source: 'HistFeed' },
      { symbol: 'GBPUSD', candles: rich2, source: 'HistFeed' },
    ],
    accounts: [corruptedMetaAcc],
    users: [demoUser],
    assignments: [activeDemoAssign],
    history: makeTradesStartingHoursAgo(48.0),
    nowMs,
  });
  assert.equal(resetByInvalidMeta.evaluation.classification, 'TESTING');
  assert.equal(resetByInvalidMeta.evaluation.screeningChecks.forwardDemo48Hours, false);
  assert.equal(resetByInvalidMeta.evaluation.demoTimerValid, false);
  assert.equal(resetByInvalidMeta.evaluation.demoHoursCompleted, 0);
  assert.equal(resetByInvalidMeta.evaluation.demoRemainingHours, 48);
  assert.ok(resetByInvalidMeta.evaluation.demoTimerResetReason?.includes('48-hour demo testing timer reset'));

  // 4. Test /api/cron/strategy-reconcile & /api/worker/strategy-tick endpoints + strategy rule edit timer reset
  const prevCronSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'hobby-cron-reconcile-secret-2026';
  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const recUnauth = await fetch(`http://127.0.0.1:${port}/api/cron/strategy-reconcile`);
    assert.equal(recUnauth.status, 401);

    const recAuth = await fetch(`http://127.0.0.1:${port}/api/cron/strategy-reconcile`, {
      headers: { Authorization: 'Bearer hobby-cron-reconcile-secret-2026' },
    });
    assert.equal(recAuth.status, 200);
    const recJson = (await recAuth.json()) as { ok: boolean; ran: boolean };
    assert.equal(recJson.ok, true);
    assert.equal(recJson.ran, true);

    const tickUnauth = await fetch(`http://127.0.0.1:${port}/api/worker/strategy-tick`, { method: 'POST' });
    assert.equal(tickUnauth.status, 401);

    const ts = String(Date.now());
    const tickBody = JSON.stringify({ trigger: 'smoke' });
    const tickAuth = await fetch(`http://127.0.0.1:${port}/api/worker/strategy-tick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-id': 'backend-strategy-worker-01',
        'x-worker-timestamp': ts,
        'x-worker-signature': signWorkerPayload('backend-strategy-worker-01', ts, tickBody),
      },
      body: tickBody,
    });
    assert.equal(tickAuth.status, 200);
    const tickJson = (await tickAuth.json()) as { ok: boolean; workerKey: string };
    assert.equal(tickJson.ok, true);
    assert.equal(tickJson.workerKey, 'backend-strategy-worker-01');
  } finally {
    if (prevCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevCronSecret;
    server.close();
  }
});

test('MetaApi keyword resolution and provisioning error formatting for Deriv MT5 accounts', () => {
  const keywords = buildMetaApiKeywords({
    brokerName: 'Deriv (SVG) LLC',
    brokerCompany: 'DerivSVG',
    serverName: 'DerivSVG-Server',
  });
  assert.ok(keywords.length <= 3);
  assert.ok(keywords.includes('DerivSVG'));
  assert.ok(keywords.includes('Deriv'));
  assert.ok(keywords.includes('DerivSVG-Server'));

  const formatted = formatMetaApiConnectError(
    'We were not able to connect to your broker using credentials provided. Please check that servers.dat file you uploaded to your provisioning profile is correct, your MetaTrader login, password and server name. (6a62a9c40b2e431baa76f3b910731ab6).',
    { serverName: 'DerivSVG-Server', platform: 'mt5', brokerName: 'Deriv (SVG) LLC' }
  );
  assert.ok(formatted.includes('DerivSVG-Demo'));
  assert.ok(formatted.includes('DerivSVG-Server-02'));
  assert.ok(formatted.includes('6a62a9c40b2e431baa76f3b910731ab6'));
  assert.ok(formatted.includes('servers.dat'));

  const validationFormatted = formatMetaApiConnectError(
    {
      message: 'Validation failed (99ad9afdefb341e689f7f3e725714b60). Request URL: https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts',
      details: [{ parameter: 'keywords', message: 'must NOT have more than 3 items' }],
    },
    { serverName: 'DerivSVG-Server', platform: 'mt5' }
  );
  assert.ok(validationFormatted.includes('keywords: must NOT have more than 3 items'));
  assert.equal(validationFormatted.includes('Request URL:'), false);

  const topUpFormatted = formatMetaApiConnectError(
    'To allow trading account deployment please top up your account. (6497b01178714c6693a23d4377ab4784). Request URL: https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts/4e1a1def-e8e9-4206-bd35-0e55ae706c0d/deploy',
    { serverName: 'DerivSVG-Server', platform: 'mt5' }
  );
  assert.ok(topUpFormatted.includes('METAAPI_TOKEN'));
  assert.ok(topUpFormatted.includes('app.metaapi.cloud'));
  assert.ok(topUpFormatted.includes('6497b01178714c6693a23d4377ab4784'));
  assert.equal(topUpFormatted.includes('Request URL:'), false);
});

test('Deriv WebSocket message parser handles active_symbols and live ticks with authority over slower feeds', async () => {
  marketData.handleDerivMessage(
    JSON.stringify({
      msg_type: 'active_symbols',
      active_symbols: [
        {
          symbol: 'R_75',
          display_name: 'Volatility 75 Index',
          market: 'synthetic_index',
          submarket: 'random_index',
          pip: 0.01,
          exchange_is_open: 1,
          is_trading_suspended: 0,
        },
        {
          symbol: 'frxEURUSD',
          display_name: 'EUR/USD',
          market: 'forex',
          submarket: 'major_pairs',
          pip: 0.00001,
          exchange_is_open: 1,
          is_trading_suspended: 0,
        },
      ],
    })
  );

  const active = marketData.getDerivActiveSymbols();
  assert.ok(active.some((s) => s.symbol === 'R_75'));
  assert.ok(active.some((s) => s.symbol === 'frxEURUSD'));

  marketData.handleDerivMessage(
    JSON.stringify({
      msg_type: 'tick',
      tick: { symbol: '1HZ10V', quote: 9123.45, epoch: Math.floor(Date.now() / 1000), pip_size: 2 },
    })
  );
  const v10 = marketData.getQuote('Volatility 10 (1s) Index');
  assert.ok(v10);
  assert.equal(v10.isLive, true);
  assert.equal(v10.feedSource, 'Deriv WS Live');
  assert.ok(v10.bid > 9100);

  marketData.handleDerivMessage(
    JSON.stringify({
      msg_type: 'tick',
      tick: { symbol: 'frxEURUSD', quote: 1.0955, epoch: Math.floor(Date.now() / 1000), pip_size: 5 },
    })
  );
  const eurBefore = marketData.getQuote('EURUSD');
  assert.equal(eurBefore?.feedSource, 'Deriv WS Live');
  assert.equal(eurBefore?.isLive, true);

  marketData.updateExternalQuote('EURUSD', 1.0500, 1.0502, 'Yahoo Finance Live');
  const eurAfter = marketData.getQuote('EURUSD');
  assert.equal(eurAfter?.feedSource, 'Deriv WS Live');
  assert.ok(Math.abs((eurAfter?.bid ?? 0) - 1.0955) < 0.01);

  const status = marketData.getDerivStatus();
  assert.equal(typeof status.connected, 'boolean');
  assert.ok(status.activeSymbolsCount >= 2);
});

test('OAuth/SSO helper security: state+nonce binding, CSRF Origin check, SSRF guard, zero-token postMessage HTML', () => {
  const created = createStateToken('deriv_oauth', 'pkce-verifier-123');
  assert.ok(created.state.length > 20);
  assert.ok(created.nonce.length > 16);

  const verified = verifyStateToken(created.state, created.cookiePayload);
  assert.equal(verified.valid, true);
  assert.equal(verified.provider, 'deriv_oauth');
  assert.equal(verified.codeVerifier, 'pkce-verifier-123');

  assert.equal(verifyStateToken(created.state, 'wrong-nonce|deriv_oauth|bad').valid, false);
  assert.equal(verifyStateToken(`${created.state}x`, created.cookiePayload).valid, false);

  const parsed = parseCookies('a=1; oauth_state_nonce=abc%20def; b=hello=world');
  assert.equal(parsed.a, '1');
  assert.equal(parsed.oauth_state_nonce, 'abc def');
  assert.equal(parsed.b, 'hello=world');

  assert.equal(validateExternalHttpsUrl('http://oauth.deriv.com/oauth2/authorize'), null);
  assert.equal(validateExternalHttpsUrl('https://127.0.0.1/callback'), null);
  assert.equal(validateExternalHttpsUrl('https://169.254.169.254/latest/meta-data'), null);
  assert.equal(validateExternalHttpsUrl('https://localhost:3000/auth'), null);
  assert.equal(validateExternalHttpsUrl('https://10.0.0.1/internal'), null);
  assert.equal(
    validateExternalHttpsUrl('https://oauth.deriv.com/oauth2/authorize'),
    'https://oauth.deriv.com/oauth2/authorize'
  );

  const prevAppUrl = process.env.APP_URL;
  try {
    delete process.env.APP_URL;
    const okReq = {
      headers: { origin: 'https://metat5.example.com', host: 'metat5.example.com' },
      protocol: 'https',
      get: (h: string) => (h.toLowerCase() === 'host' ? 'metat5.example.com' : undefined),
    } as any;
    assert.equal(isOriginAllowedForCookieMutation(okReq), true);

    const evilReq = {
      headers: { origin: 'https://evil.example.net', host: 'metat5.example.com' },
      protocol: 'https',
      get: (h: string) => (h.toLowerCase() === 'host' ? 'metat5.example.com' : undefined),
    } as any;
    assert.equal(isOriginAllowedForCookieMutation(evilReq), false);

    // When APP_URL is configured, only exact canonical APP_URL origin is permitted
    process.env.APP_URL = 'https://canonical.metat5.app';
    assert.equal(isOriginAllowedForCookieMutation(okReq), false);
    const canonicalReq = {
      headers: { origin: 'https://canonical.metat5.app', host: 'canonical.metat5.app' },
      protocol: 'https',
      get: (h: string) => (h.toLowerCase() === 'host' ? 'canonical.metat5.app' : undefined),
    } as any;
    assert.equal(isOriginAllowedForCookieMutation(canonicalReq), true);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }

  const html = renderOAuthCallbackHtml({
    ok: true,
    provider: 'deriv_oauth',
  });
  assert.ok(html.includes('OAUTH_AUTH_SUCCESS'));
  assert.equal(html.includes('access_token'), false);
  assert.equal(html.includes('Bearer '), false);
  assert.equal(html.includes('token:'), false);
});

test('TRADE DERIV SSO HTTP routes: assertion exchange, 0.00 CFD account provisioning, session cookie, CSRF logout & deriv_oauth deprecation', async () => {
  const prevSecret = process.env.TRADE_DERIV_SSO_JWT_SECRET;
  const prevIss = process.env.TRADE_DERIV_SSO_ISSUER;
  const prevAud = process.env.TRADE_DERIV_SSO_AUDIENCE;
  const ssoSecret = 'unit-test-trade-deriv-sso-secret-32chars!';
  process.env.TRADE_DERIV_SSO_JWT_SECRET = ssoSecret;
  process.env.TRADE_DERIV_SSO_ISSUER = 'trade-deriv.test';
  process.env.TRADE_DERIV_SSO_AUDIENCE = 'metat5-terminal';

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const signHs256Jwt = (payload: Record<string, unknown>, secret: string) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${sig}`;
  };

  try {
    const statusRes = await fetch(`${baseUrl}/api/auth/sso/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as any;
    assert.equal(statusJson.brokerAuthority, 'trade_deriv');
    assert.equal(statusJson.defaultProvider, 'trade_deriv_oidc');
    assert.equal(statusJson.jwtAssertionConfigured, true);
    assert.equal(statusJson.officialDerivAccountAuthEnabled, false);
    assert.equal(statusJson.officialDerivTradingEnabled, false);
    assert.equal(statusJson.officialDerivBalanceAccessEnabled, false);
    assert.equal(statusJson.autoGrantDefaultCapital, false);
    assert.equal(statusJson.defaultVirtualCapital, null);
    assert.equal(statusJson.marketDataSource, 'deriv_public_ws_only');

    // Deprecated official Deriv OAuth routes must strictly return 410 Gone
    const derivUrlRes = await fetch(`${baseUrl}/api/auth/sso/url?provider=deriv_oauth`);
    assert.equal(derivUrlRes.status, 410);
    const derivLoginRes = await fetch(`${baseUrl}/api/auth/sso/login?provider=deriv_oauth`, { redirect: 'manual' });
    assert.equal(derivLoginRes.status, 410);

    const badCbRes = await fetch(`${baseUrl}/auth/callback?state=forged&acct1=CR123&token1=secret-deriv-tok`);
    assert.equal(badCbRes.status, 400);
    const badCbHtml = await badCbRes.text();
    assert.ok(badCbHtml.includes('OAUTH_AUTH_ERROR'));
    assert.equal(badCbHtml.includes('secret-deriv-tok'), false);

    const badEx1 = await fetch(`${baseUrl}/api/auth/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assertion: 'not-a-jwt' }),
    });
    assert.ok(badEx1.status === 400 || badEx1.status === 401);

    const nowSec = Math.floor(Date.now() / 1000);
    const expiredJwt = signHs256Jwt(
      { sub: 'td-u1', iss: 'trade-deriv.test', aud: 'metat5-terminal', exp: nowSec - 60 },
      ssoSecret
    );
    const badEx2 = await fetch(`${baseUrl}/api/auth/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assertion: expiredJwt }),
    });
    assert.equal(badEx2.status, 401);

    const extId = `td-user-${crypto.randomBytes(4).toString('hex')}`;
    const extEmail = `${extId}@tradederiv.test`;
    const validJwt = signHs256Jwt(
      {
        sub: extId,
        email: extEmail,
        name: 'Deriv SSO Trader',
        iss: 'trade-deriv.test',
        aud: 'metat5-terminal',
        jti: `jti-${crypto.randomUUID()}`,
        iat: nowSec,
        exp: nowSec + 60,
      },
      ssoSecret
    );

    const exRes = await fetch(`${baseUrl}/api/auth/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assertion: validJwt }),
    });
    assert.equal(exRes.status, 200);
    const exJson = (await exRes.json()) as any;
    assert.ok(exJson.token);
    assert.equal(exJson.user.email, extEmail);
    assert.equal(exJson.brokerAuthority, 'trade_deriv');
    assert.equal(exJson.officialDerivTradingEnabled, false);
    const sessionCookieRaw = (exRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(sessionCookieRaw.startsWith('oauth_session='));

    const accRes = await fetch(`${baseUrl}/api/brokers/accounts`, {
      headers: { Authorization: `Bearer ${exJson.token}` },
    });
    assert.equal(accRes.status, 200);
    const accJson = (await accRes.json()) as any;
    assert.equal(accJson.accounts.length, 1);
    const cfdAcc = accJson.accounts[0];
    // No automatic $10,000 demo grant: TRADE DERIV CFD accounts start strictly at 0.00
    assert.equal(cfdAcc.balance, 0);
    assert.equal(cfdAcc.equity, 0);
    assert.equal(cfdAcc.adapterType, 'trade_deriv_cfd');
    assert.equal(cfdAcc.externalAccountRef, extId);
    assert.equal(cfdAcc.serverName, 'TRADE-DERIV-CFD');

    const dbUser =
      (await store.getUserByExternalIdentity('trade_deriv_oidc', extId)) ??
      (await store.getUserByExternalIdentity('trade_deriv', extId));
    assert.ok(dbUser);
    assert.equal(dbUser.passwordHash.includes('secret-deriv-tok'), false);

    const sessRes = await fetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: sessionCookieRaw },
    });
    assert.equal(sessRes.status, 200);
    const sessJson = (await sessRes.json()) as any;
    assert.equal(sessJson.authenticated, true);
    assert.ok(sessJson.token);
    assert.equal(sessJson.user.id, dbUser.id);

    const prevAppUrl = process.env.APP_URL;
    process.env.APP_URL = baseUrl;
    try {
      const csrfLogout = await fetch(`${baseUrl}/api/auth/sso/logout`, {
        method: 'POST',
        headers: { Cookie: sessionCookieRaw, Origin: 'https://attacker.example' },
      });
      assert.equal(csrfLogout.status, 403);

      const okLogout = await fetch(`${baseUrl}/api/auth/sso/logout`, {
        method: 'POST',
        headers: { Cookie: sessionCookieRaw, Origin: baseUrl },
      });
      assert.equal(okLogout.status, 200);
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }

    const postLogoutSess = await fetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: sessionCookieRaw },
    });
    const postLogoutJson = (await postLogoutSess.json()) as any;
    assert.equal(postLogoutJson.authenticated, false);
  } finally {
    server.close();
    if (prevSecret === undefined) delete process.env.TRADE_DERIV_SSO_JWT_SECRET;
    else process.env.TRADE_DERIV_SSO_JWT_SECRET = prevSecret;
    if (prevIss === undefined) delete process.env.TRADE_DERIV_SSO_ISSUER;
    else process.env.TRADE_DERIV_SSO_ISSUER = prevIss;
    if (prevAud === undefined) delete process.env.TRADE_DERIV_SSO_AUDIENCE;
    else process.env.TRADE_DERIV_SSO_AUDIENCE = prevAud;
  }
});

test('Internal paper-trading engine: live-quote guard, volumeStep, stop-limit two-stage fill, partial close, stop-out, reset & isolation', async () => {
  const app = createApp();
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const suffix = crypto.randomBytes(4).toString('hex');
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `paper-a-${suffix}@test.local`,
        password: 'StrongPassword123!',
        fullName: 'Paper Trader A',
      }),
    });
    const authA = (await regA.json()) as any;
    assert.equal(regA.status, 201);
    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `paper-b-${suffix}@test.local`,
        password: 'StrongPassword123!',
        fullName: 'Paper Trader B',
      }),
    });
    const authB = (await regB.json()) as any;
    assert.equal(regB.status, 201);

    const virtRes = await fetch(`${baseUrl}/api/brokers/accounts/virtual`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ initialCapital: 10000, createNew: true }),
    });
    assert.equal(virtRes.status, 201);
    const virtAcc = ((await virtRes.json()) as any).account;
    assert.equal(virtAcc.balance, 10000);
    assert.equal(virtAcc.adapterType, 'paper_clearing');

    const bResetRes = await fetch(`${baseUrl}/api/brokers/accounts/${virtAcc.id}/reset`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authB.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(bResetRes.status, 404);

    const { broker, server: virtSrv } = await store.ensureDerivPaperBrokerServer();
    const forcedRes = await fetch(`${baseUrl}/api/brokers/accounts/connect`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authB.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        brokerId: broker.id,
        serverId: virtSrv.id,
        connectionMode: 'metaapi',
        initialDeposit: 10000,
      }),
    });
    assert.equal(forcedRes.status, 201);
    const forcedAcc = ((await forcedRes.json()) as any).account;
    assert.equal(forcedAcc.adapterType, 'paper_clearing');
    assert.equal(forcedAcc.externalAccountRef ?? null, null);

    const paper = new PaperClearingAdapter();
    const dbAccA = (await store.getAccountById(virtAcc.id))!;
    const rawSynth = marketData.getQuote('Volatility 100 (1s) Index');
    if (rawSynth && rawSynth.isLive === false) {
      await assert.rejects(
        () =>
          paper.placeOrder({
            account: dbAccA,
            symbol: 'Volatility 100 (1s) Index',
            side: 'buy',
            type: 'market',
            volume: 0.5,
          }),
        /not yet available/i
      );
    }

    marketData.handleDerivMessage(
      JSON.stringify({
        msg_type: 'tick',
        tick: { symbol: 'frxEURUSD', quote: 1.1000, epoch: Math.floor(Date.now() / 1000), pip_size: 5 },
      })
    );
    const liveEur = marketData.getQuote('EURUSD')!;
    assert.equal(liveEur.isLive, true);

    const badVolRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountId: virtAcc.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.015,
      }),
    });
    assert.equal(badVolRes.status, 400);

    const orderRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountId: virtAcc.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.2,
        stopLoss: 1.09,
        takeProfit: 1.12,
      }),
    });
    assert.equal(orderRes.status, 201);
    const openedPos = ((await orderRes.json()) as any).position;
    assert.ok(openedPos);

    marketData.handleDerivMessage(
      JSON.stringify({
        msg_type: 'tick',
        tick: { symbol: 'frxEURUSD', quote: 1.1050, epoch: Math.floor(Date.now() / 1000), pip_size: 5 },
      })
    );
    const partialRes = await fetch(`${baseUrl}/api/trading/positions/${openedPos.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ volume: 0.1 }),
    });
    assert.equal(partialRes.status, 200);
    const partialJson = (await partialRes.json()) as any;
    assert.equal(partialJson.history.volume, 0.1);
    assert.ok(partialJson.history.profit > 40);
    const remainingPos = await store.getPositionById(openedPos.id);
    assert.equal(remainingPos?.volume, 0.1);

    const slOrderRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountId: virtAcc.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'buy_stop_limit',
        volume: 0.1,
        requestedPrice: 1.1080,
        limitPrice: 1.1060,
      }),
    });
    assert.equal(slOrderRes.status, 201);
    const slOrder = ((await slOrderRes.json()) as any).order;
    assert.equal(slOrder.status, 'pending');

    await processLiveTickForSymbol({
      ...liveEur,
      symbol: 'EURUSD',
      bid: 1.1084,
      ask: 1.1086,
      isLive: true,
      feedSource: 'Deriv WebSocket Live',
    });
    const afterStage1 = await store.getOrderById(slOrder.id);
    assert.equal(afterStage1?.status, 'pending');
    assert.ok(afterStage1?.stopTriggeredAt);

    const fillQuote = {
      ...liveEur,
      symbol: 'EURUSD',
      bid: 1.1056,
      ask: 1.1058,
      isLive: true,
      feedSource: 'Deriv WebSocket Live',
    };
    await Promise.all([
      processLiveTickForSymbol(fillQuote),
      processLiveTickForSymbol(fillQuote),
      processLiveTickForSymbol(fillQuote),
    ]);
    const afterStage2 = await store.getOrderById(slOrder.id);
    assert.equal(afterStage2?.status, 'filled');
    const aPositions = await store.listPositionsByAccount(virtAcc.id);
    assert.equal(aPositions.filter((p) => p.orderId === slOrder.id).length, 1);

    const resetRes = await fetch(`${baseUrl}/api/brokers/accounts/${virtAcc.id}/reset`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ initialCapital: 10000 }),
    });
    assert.equal(resetRes.status, 200);
    const resetAcc = ((await resetRes.json()) as any).account;
    assert.equal(resetAcc.balance, 10000);
    assert.equal(resetAcc.equity, 10000);
    assert.equal(resetAcc.margin, 0);
    assert.equal(resetAcc.resetCount, 1);
    assert.equal((await store.listPositionsByAccount(virtAcc.id)).length, 0);
  } finally {
    server.close();
  }
});

test('Deriv v1 public market-data hardening: v1 field mapping, cryLTCUSD exclusion, InvalidSymbol, RateLimit backoff & pong health', () => {
  const statusBefore = marketData.getDerivStatus();
  assert.equal(statusBefore.endpointUrl, 'wss://api.derivws.com/trading/v1/options/ws/public');
  assert.equal(marketData.isDerivSymbolUnsupported('cryLTCUSD'), true);

  const ltcSpec = marketData.getSpec('LTCUSD');
  assert.ok(ltcSpec);
  assert.equal(ltcSpec.derivSymbol, undefined);

  // v1 active_symbols payload uses underlying_symbol / underlying_symbol_name / pip_size
  marketData.handleDerivMessage(
    JSON.stringify({
      msg_type: 'active_symbols',
      active_symbols: [
        {
          underlying_symbol: 'R_100',
          underlying_symbol_name: 'Volatility 100 Index',
          market: 'synthetic_index',
          submarket: 'random_index',
          pip_size: 0.01,
          exchange_is_open: 1,
          is_trading_suspended: 0,
        },
        {
          underlying_symbol: 'cryBTCUSD',
          underlying_symbol_name: 'BTC/USD',
          market: 'cryptocurrency',
          submarket: 'non_stable_coin',
          pip_size: 0.01,
          exchange_is_open: 1,
          is_trading_suspended: 0,
        },
      ],
    })
  );
  const active = marketData.getDerivActiveSymbols();
  assert.ok(active.some((s) => s.symbol === 'R_100' && s.displayName === 'Volatility 100 Index'));
  assert.ok(active.some((s) => s.symbol === 'cryBTCUSD' && s.pip === 0.01));

  // Dynamic InvalidSymbol error marks symbol unsupported without breaking other symbols
  marketData.handleDerivMessage(
    JSON.stringify({
      msg_type: 'error',
      error: { code: 'InvalidSymbol', message: 'Symbol cryTESTBAD is invalid' },
      echo_req: { ticks: 'cryTESTBAD' },
    })
  );
  assert.equal(marketData.isDerivSymbolUnsupported('cryTESTBAD'), true);
  assert.equal(marketData.getDerivStatus().unsupportedSymbolsCount >= 2, true);

  // Rate limit error triggers backoff counter & cooldown timestamp
  const rlBefore = marketData.getDerivStatus().rateLimitEvents;
  marketData.handleDerivMessage(
    JSON.stringify({
      msg_type: 'error',
      error: { code: 'RateLimit', message: 'You have reached the rate limit' },
      echo_req: { ticks: 'frxGBPUSD' },
    })
  );
  const statusAfterRl = marketData.getDerivStatus();
  assert.ok(statusAfterRl.rateLimitEvents >= rlBefore + 1);
  assert.ok(statusAfterRl.rateLimitedUntil !== null);

  // Real Deriv WS ping response updates connection liveness timestamp
  marketData.handleDerivMessage(JSON.stringify({ msg_type: 'ping', ping: 'pong' }));
  assert.ok(marketData.getDerivStatus().lastPongAt !== null);
});

test('SSO hardening: atomic single-use tickets, concurrent race protection, strict iss/aud/jti/iat/<=120s TTL & safe redirect handoff', async () => {
  const prevSecret = process.env.TRADE_DERIV_SSO_JWT_SECRET;
  const prevIss = process.env.TRADE_DERIV_SSO_ISSUER;
  const prevAud = process.env.TRADE_DERIV_SSO_AUDIENCE;
  const prevStrict = process.env.STRICT_SSO_VALIDATION;

  const ssoSecret = 'hardened-sso-test-secret-minimum-32chars!!';
  process.env.TRADE_DERIV_SSO_JWT_SECRET = ssoSecret;
  process.env.TRADE_DERIV_SSO_ISSUER = 'https://auth.tradederiv.example';
  process.env.TRADE_DERIV_SSO_AUDIENCE = 'https://metat5.example';
  process.env.STRICT_SSO_VALIDATION = 'true';

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const signJwt = (payload: Record<string, unknown>, secret = ssoSecret) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${sig}`;
  };

  try {
    assert.equal(MAX_SSO_TICKET_TTL_SECONDS, 120);
    assert.equal(sanitizeSafeReturnPath('https://evil.example/steal'), '/');
    assert.equal(sanitizeSafeReturnPath('//evil.example/steal'), '/');
    assert.equal(sanitizeSafeReturnPath('/\\evil.example'), '/');
    assert.equal(sanitizeSafeReturnPath('/terminal?tab=chart&ticket=leak123'), '/terminal?tab=chart');

    const statusRes = await fetch(`${baseUrl}/api/auth/sso/status`);
    const statusJson = (await statusRes.json()) as any;
    assert.equal(statusJson.strictSsoMode, true);
    assert.equal(statusJson.issuerConfigured, true);
    assert.equal(statusJson.audienceConfigured, true);
    assert.equal(statusJson.maxTicketTtlSeconds, 120);
    assert.equal(statusJson.handoffPath, '/api/auth/sso/handoff');

    const nowSec = Math.floor(Date.now() / 1000);
    const baseClaims = (overrides: Record<string, unknown> = {}) => ({
      sub: `td-hard-${crypto.randomBytes(4).toString('hex')}`,
      email: `td-hard-${crypto.randomBytes(4).toString('hex')}@tradederiv.example`,
      name: 'Hardened SSO Trader',
      iss: 'https://auth.tradederiv.example',
      aud: 'https://metat5.example',
      jti: `jti-${crypto.randomUUID()}`,
      iat: nowSec,
      exp: nowSec + 60,
      ...overrides,
    });

    // Reject missing jti, missing iat, TTL > 120s, wrong iss, wrong aud, expired
    const rejectedCases = [
      baseClaims({ jti: undefined }),
      baseClaims({ iat: undefined }),
      baseClaims({ exp: nowSec + 180 }),
      baseClaims({ iss: 'https://wrong.issuer' }),
      baseClaims({ aud: 'https://wrong.audience' }),
      baseClaims({ iat: nowSec - 120, exp: nowSec - 10 }),
    ];
    for (const bad of rejectedCases) {
      const r = await fetch(`${baseUrl}/api/auth/sso/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assertion: signJwt(bad) }),
      });
      assert.equal(r.status, 401, `Expected 401 for bad claims: ${JSON.stringify(bad)}`);
    }

    // Atomic single-use: simultaneous redemptions must produce strictly ONE 200 and ONE 401
    const raceTicket = signJwt(baseClaims());
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/auth/sso/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assertion: raceTicket }),
      }),
      fetch(`${baseUrl}/api/auth/sso/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assertion: raceTicket }),
      }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 401]);

    // Sequential replay rejected
    const r3 = await fetch(`${baseUrl}/api/auth/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assertion: raceTicket }),
    });
    assert.equal(r3.status, 401);

    // Fail closed (503) in strict mode when issuer/audience env vars are missing
    delete process.env.TRADE_DERIV_SSO_ISSUER;
    const missingIssRes = await fetch(`${baseUrl}/api/auth/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assertion: signJwt(baseClaims()) }),
    });
    assert.equal(missingIssRes.status, 503);
    process.env.TRADE_DERIV_SSO_ISSUER = 'https://auth.tradederiv.example';

    // Single-use browser redirect handoff sets HttpOnly cookie, Referrer-Policy: no-referrer, and strips ticket from URL
    const handoffTicket = signJwt(baseClaims());
    const handoffRes = await fetch(
      `${baseUrl}/api/auth/sso/handoff?ticket=${encodeURIComponent(handoffTicket)}&returnTo=${encodeURIComponent('https://evil.example/phish')}`,
      { redirect: 'manual' }
    );
    assert.equal(handoffRes.status, 302);
    assert.equal(handoffRes.headers.get('location'), '/');
    assert.equal(handoffRes.headers.get('referrer-policy'), 'no-referrer');
    assert.ok((handoffRes.headers.get('cache-control') || '').includes('no-store'));
    const handoffCookie = handoffRes.headers.get('set-cookie') || '';
    assert.ok(handoffCookie.includes('oauth_session='));
    assert.ok(handoffCookie.includes('HttpOnly'));

    // Replaying handoff ticket must return 401
    const handoffReplay = await fetch(
      `${baseUrl}/api/auth/sso/handoff?ticket=${encodeURIComponent(handoffTicket)}`,
      { redirect: 'manual' }
    );
    assert.equal(handoffReplay.status, 401);
  } finally {
    server.close();
    if (prevSecret === undefined) delete process.env.TRADE_DERIV_SSO_JWT_SECRET;
    else process.env.TRADE_DERIV_SSO_JWT_SECRET = prevSecret;
    if (prevIss === undefined) delete process.env.TRADE_DERIV_SSO_ISSUER;
    else process.env.TRADE_DERIV_SSO_ISSUER = prevIss;
    if (prevAud === undefined) delete process.env.TRADE_DERIV_SSO_AUDIENCE;
    else process.env.TRADE_DERIV_SSO_AUDIENCE = prevAud;
    if (prevStrict === undefined) delete process.env.STRICT_SSO_VALIDATION;
    else process.env.STRICT_SSO_VALIDATION = prevStrict;
  }
});

test('Immutable paper_ledger: migration 0011, lifecycle audit trail, idempotency, non-destructive reset, archive-on-delete & isolation', async () => {
  const migrationSql = fs.readFileSync(
    path.join(process.cwd(), 'db/migrations/0011_deriv_v1_sso_tickets_and_paper_ledger.sql'),
    'utf8'
  );
  assert.ok(migrationSql.includes('CREATE TABLE IF NOT EXISTS sso_consumed_tickets'));
  assert.ok(migrationSql.includes('CREATE TABLE IF NOT EXISTS paper_ledger'));
  assert.ok(migrationSql.includes('prevent_paper_ledger_mutation'));
  assert.ok(migrationSql.includes('prevent_trading_history_mutation'));
  assert.ok(migrationSql.includes('ON DELETE RESTRICT'));

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const suffix = crypto.randomBytes(4).toString('hex');
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `ledger-a-${suffix}@test.local`,
        password: 'StrongPassword123!',
        fullName: 'Ledger Trader A',
      }),
    });
    const authA = (await regA.json()) as any;
    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `ledger-b-${suffix}@test.local`,
        password: 'StrongPassword123!',
        fullName: 'Ledger Trader B',
      }),
    });
    const authB = (await regB.json()) as any;

    // Create virtual $10,000 account -> must append initial_capital entry
    const createRes = await fetch(`${baseUrl}/api/brokers/accounts/virtual`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ initialCapital: 10000, createNew: true }),
    });
    const acc = ((await createRes.json()) as any).account;

    // Seed live EURUSD tick
    marketData.handleDerivMessage(
      JSON.stringify({
        msg_type: 'tick',
        tick: { symbol: 'frxEURUSD', quote: 1.1000, epoch: Math.floor(Date.now() / 1000), pip_size: 5 },
      })
    );

    // Execute market buy (0.20 lots) -> appends order_execution entry
    const ordRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: acc.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.2,
      }),
    });
    const pos = ((await ordRes.json()) as any).position;
    assert.ok(pos);

    // Partial close 0.10 lots -> appends partial_close entry
    marketData.handleDerivMessage(
      JSON.stringify({
        msg_type: 'tick',
        tick: { symbol: 'frxEURUSD', quote: 1.1020, epoch: Math.floor(Date.now() / 1000), pip_size: 5 },
      })
    );
    const partRes = await fetch(`${baseUrl}/api/trading/positions/${pos.id}/close`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ volume: 0.1 }),
    });
    assert.equal(partRes.status, 200);

    // Also place a pending order so reset must cancel it explicitly
    const pendRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: acc.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'buy_limit',
        volume: 0.1,
        requestedPrice: 1.0900,
      }),
    });
    const pendOrder = ((await pendRes.json()) as any).order;

    // Duplicate idempotency key must NOT double-credit balance
    const balBeforeDup = (await store.getAccountById(acc.id))!.balance;
    const tx1 = await store.applyPaperBalanceTransaction({
      accountId: acc.id,
      userId: authA.user.id,
      idempotencyKey: `idem-test-${suffix}`,
      eventType: 'balance_adjustment',
      amount: 50,
      notes: 'First adjustment',
    });
    const tx2 = await store.applyPaperBalanceTransaction({
      accountId: acc.id,
      userId: authA.user.id,
      idempotencyKey: `idem-test-${suffix}`,
      eventType: 'balance_adjustment',
      amount: 50,
      notes: 'Duplicate adjustment',
    });
    assert.equal(tx1.duplicate, false);
    assert.equal(tx2.duplicate, true);
    assert.equal((await store.getAccountById(acc.id))!.balance, Number((balBeforeDup + 50).toFixed(2)));

    // Reset with 1 open position (remaining 0.10 lot) + 1 pending order:
    // MUST close open position into trading_history + position_cancelled_on_reset ledger entry,
    // cancel pending order, and append account_reset ledger entry restoring $10,000
    const resetRes = await fetch(`${baseUrl}/api/brokers/accounts/${acc.id}/reset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ initialCapital: 10000 }),
    });
    assert.equal(resetRes.status, 200);
    const resetJson = (await resetRes.json()) as any;
    assert.equal(resetJson.closedPositionsCount, 1);
    assert.equal(resetJson.cancelledOrdersCount, 1);
    assert.equal(resetJson.ledgerEntriesCreated, 2);
    assert.equal(resetJson.account.balance, 10000);
    assert.equal((await store.getOrderById(pendOrder.id))?.status, 'cancelled');

    const history = await store.listHistoryByAccount(acc.id);
    assert.equal(history.length, 2); // partial close + reset close preserved!

    // User A can read ledger; User B is isolated (404)
    const ledgerB = await fetch(`${baseUrl}/api/trading/ledger?accountId=${acc.id}`, {
      headers: { Authorization: `Bearer ${authB.token}` },
    });
    assert.equal(ledgerB.status, 404);

    const ledgerA = await fetch(`${baseUrl}/api/trading/ledger?accountId=${acc.id}`, {
      headers: { Authorization: `Bearer ${authA.token}` },
    });
    assert.equal(ledgerA.status, 200);
    const ledgerJson = (await ledgerA.json()) as any;
    const types = new Set(ledgerJson.entries.map((e: any) => e.eventType));
    assert.ok(types.has('initial_capital'));
    assert.ok(types.has('order_execution'));
    assert.ok(types.has('partial_close'));
    assert.ok(types.has('balance_adjustment'));
    assert.ok(types.has('position_cancelled_on_reset'));
    assert.ok(types.has('account_reset'));

    // Frozen records in store prevent accidental in-memory mutation
    const rawEntries = await store.listPaperLedgerByAccount(acc.id);
    assert.equal(Object.isFrozen(rawEntries[0]), true);

    // Deleting account with history/ledger must archive (soft-deactivate), NOT erase financial records
    await store.deleteAccount(acc.id);
    const archivedAcc = await store.getAccountById(acc.id);
    assert.ok(archivedAcc);
    assert.equal(archivedAcc.isActive, false);
    assert.equal((await store.listHistoryByAccount(acc.id)).length, 2);
    assert.equal((await store.listPaperLedgerByAccount(acc.id)).length, rawEntries.length);
  } finally {
    server.close();
  }
});

test('TRADE DERIV CFD integration: zero Deriv OAuth, migration 0012, S2S HMAC auth, allocations, margin-aware withdrawals, trading, pending trigger, reset block & reconciliation', async () => {
  // 1. Confirm official Deriv OAuth / identity-verification code is absent from SSO router
  const ssoSource = fs.readFileSync(path.join(process.cwd(), 'server/routes/sso.ts'), 'utf8');
  assert.equal(ssoSource.includes('oauth.deriv.com'), false);
  assert.equal(ssoSource.includes('verifyDerivIdentityOnly'), false);
  assert.equal(ssoSource.includes('ensureVirtualPaperAccountForUser'), false);

  // 2. Verify migration 0012 defines authoritative CFD link, immutable wallet_transfers, reconciliation_runs & policy flags
  const migration0012 = fs.readFileSync(
    path.join(process.cwd(), 'db/migrations/0012_trade_deriv_cfd_integration.sql'),
    'utf8'
  );
  assert.ok(migration0012.includes('CREATE TABLE IF NOT EXISTS trade_deriv_cfd_links'));
  assert.ok(migration0012.includes('CREATE TABLE IF NOT EXISTS wallet_transfers'));
  assert.ok(migration0012.includes('prevent_wallet_transfers_mutation'));
  assert.ok(migration0012.includes('CREATE TABLE IF NOT EXISTS reconciliation_runs'));
  assert.ok(migration0012.includes('TRADE-DERIV-CFD'));
  assert.ok(migration0012.includes('auto_grant_default_capital'));

  const prevSsoSecret = process.env.TRADE_DERIV_SSO_JWT_SECRET;
  const prevSsoIss = process.env.TRADE_DERIV_SSO_ISSUER;
  const prevSsoAud = process.env.TRADE_DERIV_SSO_AUDIENCE;
  const prevS2sSecret = process.env.TRADE_DERIV_S2S_SECRET;
  const prevExecMode = process.env.TRADE_DERIV_EXECUTION_MODE;

  const ssoSecret = 'cfd-integ-sso-secret-minimum-32-chars!!';
  const s2sSecret = 'cfd-integ-s2s-hmac-secret-32-chars-min!';
  process.env.TRADE_DERIV_SSO_JWT_SECRET = ssoSecret;
  process.env.TRADE_DERIV_SSO_ISSUER = 'https://auth.tradederiv.test';
  process.env.TRADE_DERIV_SSO_AUDIENCE = 'https://metat5.test';
  process.env.TRADE_DERIV_EXECUTION_MODE = 'local_internal';
  delete process.env.TRADE_DERIV_S2S_SECRET;

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const signJwt = (payload: Record<string, unknown>) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', ssoSecret).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${sig}`;
  };

  const s2sFetch = async (
    method: string,
    pathOnly: string,
    body?: unknown,
    opts?: { timestamp?: string; nonce?: string; signatureOverride?: string }
  ) => {
    const rawBody = body === undefined ? '' : JSON.stringify(body);
    const timestamp = opts?.timestamp ?? String(Math.floor(Date.now() / 1000));
    const nonce = opts?.nonce ?? crypto.randomBytes(18).toString('base64url');
    const signature =
      opts?.signatureOverride ??
      signTradeDerivS2SPayload({
        secret: s2sSecret,
        timestamp,
        nonce,
        method,
        path: pathOnly,
        rawBody,
      });
    return fetch(`${baseUrl}${pathOnly}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        'X-MetaT5-Key-Id': 'metat5-primary',
        'X-MetaT5-Timestamp': timestamp,
        'X-MetaT5-Nonce': nonce,
        'X-MetaT5-Signature': signature,
      },
      body: body !== undefined ? rawBody : undefined,
    });
  };

  try {
    // 3. Public status reports TRADE DERIV authority and zero official Deriv access
    const tdStatusRes = await fetch(`${baseUrl}/api/trade-deriv/status`);
    assert.equal(tdStatusRes.status, 200);
    const tdStatus = (await tdStatusRes.json()) as any;
    assert.equal(tdStatus.brokerAuthority, 'trade_deriv');
    assert.equal(tdStatus.officialDerivAccountAuthEnabled, false);
    assert.equal(tdStatus.officialDerivTradingEnabled, false);
    assert.equal(tdStatus.officialDerivBalanceAccessEnabled, false);
    assert.equal(tdStatus.autoGrantDefaultCapital, false);
    assert.equal(tdStatus.marketDataSource, 'deriv_public_ws_only');
    assert.equal(tdStatus.s2sInboundConfigured, false);

    // 4. Fail closed (503) when TRADE_DERIV_S2S_SECRET is unset
    const noSecretRes = await fetch(`${baseUrl}/api/trade-deriv/allocations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(noSecretRes.status, 503);

    // Enable S2S secret and test HMAC guards
    process.env.TRADE_DERIV_S2S_SECRET = s2sSecret;

    const missingHdrRes = await fetch(`${baseUrl}/api/trade-deriv/allocations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missingHdrRes.status, 401);

    const badSigRes = await s2sFetch('POST', '/api/trade-deriv/allocations', { test: 1 }, {
      signatureOverride: 'deadbeef'.repeat(8),
    });
    assert.equal(badSigRes.status, 401);

    const expiredTsRes = await s2sFetch('POST', '/api/trade-deriv/allocations', { test: 1 }, {
      timestamp: String(Math.floor(Date.now() / 1000) - 600),
    });
    assert.equal(expiredTsRes.status, 401);

    // 5. SSO provisions TRADE DERIV CFD account starting strictly at 0.00 USD
    const extUserId = `td-cfd-${crypto.randomBytes(4).toString('hex')}`;
    const nowSec = Math.floor(Date.now() / 1000);
    const ssoRes = await fetch(`${baseUrl}/api/auth/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assertion: signJwt({
          sub: extUserId,
          email: `${extUserId}@tradederiv.test`,
          name: 'CFD Real Trader',
          iss: 'https://auth.tradederiv.test',
          aud: 'https://metat5.test',
          jti: `jti-${crypto.randomUUID()}`,
          iat: nowSec,
          exp: nowSec + 60,
        }),
      }),
    });
    assert.equal(ssoRes.status, 200);
    const ssoJson = (await ssoRes.json()) as any;
    const traderToken = ssoJson.token as string;
    const cfdAccountId = ssoJson.account.id as string;
    assert.equal(ssoJson.account.balance, 0);
    assert.equal(ssoJson.account.equity, 0);
    assert.equal(ssoJson.account.adapterType, 'trade_deriv_cfd');
    assert.equal(ssoJson.account.serverName, 'TRADE-DERIV-CFD');

    // Seed live EURUSD quote from public Deriv feed handler
    marketData.handleDerivMessage(
      JSON.stringify({
        msg_type: 'tick',
        tick: { symbol: 'frxEURUSD', quote: 1.1000, epoch: Math.floor(Date.now() / 1000), pip_size: 5 },
      })
    );

    // 6. Trading MUST be rejected when CFD allocation is 0.00
    const zeroBalOrderRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${traderToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: cfdAccountId,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.1,
      }),
    });
    assert.equal(zeroBalOrderRes.status, 400);

    // 7. Initial CFD allocation ($500.00 USD) + replay nonce rejection + idempotent duplicate protection
    const allocNonce = `nonce-alloc-${crypto.randomBytes(12).toString('hex')}`;
    const allocPayload = {
      externalUserId: extUserId,
      idempotencyKey: `alloc-init-${extUserId}`,
      externalTransferId: `td-tx-init-${extUserId}`,
      metat5AccountRef: `mt5-ref-${extUserId}`,
      amount: 500,
      currency: 'USD',
      notes: 'Initial wallet-to-CFD allocation',
    };
    const alloc1Res = await s2sFetch('POST', '/api/trade-deriv/allocations', allocPayload, { nonce: allocNonce });
    assert.equal(alloc1Res.status, 201);
    const alloc1 = (await alloc1Res.json()) as any;
    assert.equal(alloc1.duplicate, false);
    assert.equal(alloc1.account.balance, 500);

    // Exact nonce replay MUST be rejected (401)
    const replayNonceRes = await s2sFetch('POST', '/api/trade-deriv/allocations', allocPayload, { nonce: allocNonce });
    assert.equal(replayNonceRes.status, 401);

    // Fresh nonce with same idempotencyKey MUST return 200 duplicate:true with NO double-credit
    const allocDupRes = await s2sFetch('POST', '/api/trade-deriv/allocations', allocPayload);
    assert.equal(allocDupRes.status, 200);
    const allocDup = (await allocDupRes.json()) as any;
    assert.equal(allocDup.duplicate, true);
    assert.equal(allocDup.account.balance, 500);

    // Currency mismatch MUST be rejected (400)
    const badCurrRes = await s2sFetch('POST', '/api/trade-deriv/allocations', {
      externalUserId: extUserId,
      idempotencyKey: `alloc-eur-${extUserId}`,
      amount: 100,
      currency: 'EUR',
    });
    assert.equal(badCurrRes.status, 400);

    // Additional CFD allocation ($250.00 -> total $750.00)
    const alloc2Res = await s2sFetch('POST', '/api/trade-deriv/allocations', {
      externalUserId: extUserId,
      idempotencyKey: `alloc-add-${extUserId}`,
      externalTransferId: `td-tx-add-${extUserId}`,
      amount: 250,
      currency: 'USD',
      notes: 'Top-up CFD allocation',
    });
    assert.equal(alloc2Res.status, 201);
    assert.equal(((await alloc2Res.json()) as any).account.balance, 750);

    // 8. Market BUY 0.10 EURUSD (reserves margin ~$110 at 1:100 leverage)
    const buyRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${traderToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: cfdAccountId,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.1,
        stopLoss: 1.09,
        takeProfit: 1.12,
      }),
    });
    assert.equal(buyRes.status, 201);
    const buyJson = (await buyRes.json()) as any;
    assert.ok(buyJson.position);
    assert.ok(buyJson.account.margin > 50);

    // 9. Oversized withdrawal ($700.00 violates safe 120% margin buffer) MUST return 409 and record 'rejected' audit transfer
    const badWithdrawRes = await s2sFetch('POST', '/api/trade-deriv/withdrawals', {
      externalUserId: extUserId,
      idempotencyKey: `wd-too-large-${extUserId}`,
      amount: 700,
      currency: 'USD',
      safeMarginLevelPct: 120,
    });
    assert.equal(badWithdrawRes.status, 409);
    const badWd = (await badWithdrawRes.json()) as any;
    assert.equal(badWd.allowed, false);
    assert.equal(badWd.transfer.status, 'rejected');

    // Valid withdrawal ($50.00 -> balance $700.00)
    const okWithdrawRes = await s2sFetch('POST', '/api/trade-deriv/withdrawals', {
      externalUserId: extUserId,
      idempotencyKey: `wd-ok-${extUserId}`,
      externalTransferId: `td-wd-${extUserId}`,
      amount: 50,
      currency: 'USD',
      safeMarginLevelPct: 120,
    });
    assert.equal(okWithdrawRes.status, 201);
    const okWd = (await okWithdrawRes.json()) as any;
    assert.equal(okWd.allowed, true);
    assert.equal(okWd.account.balance, 700);

    // 10. Partial close 0.05 lot -> move price to 1.1020
    marketData.handleDerivMessage(
      JSON.stringify({
        msg_type: 'tick',
        tick: { symbol: 'frxEURUSD', quote: 1.1020, epoch: Math.floor(Date.now() / 1000), pip_size: 5 },
      })
    );
    const partialCloseRes = await fetch(`${baseUrl}/api/trading/positions/${buyJson.position.id}/close`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${traderToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ volume: 0.05 }),
    });
    assert.equal(partialCloseRes.status, 200);

    // 11. Pending Buy Limit order triggered by live tick + closed by Take Profit
    const pendOrderRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${traderToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: cfdAccountId,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'buy_limit',
        volume: 0.05,
        requestedPrice: 1.1000,
        takeProfit: 1.1050,
      }),
    });
    assert.equal(pendOrderRes.status, 201);
    const pendOrder = ((await pendOrderRes.json()) as any).order;

    const eurQuote = marketData.getQuote('EURUSD')!;
    await processLiveTickForSymbol({
      ...eurQuote,
      symbol: 'EURUSD',
      bid: 1.0996,
      ask: 1.0998,
      isLive: true,
      feedSource: 'Deriv WS Live',
    });
    assert.equal((await store.getOrderById(pendOrder.id))?.status, 'filled');

    // Trigger TP on the newly filled pending order
    await processLiveTickForSymbol({
      ...eurQuote,
      symbol: 'EURUSD',
      bid: 1.1055,
      ask: 1.1057,
      isLive: true,
      feedSource: 'Deriv WS Live',
    });

    // Full close the remaining original 0.05 lot position
    const remainingOpen = await store.listPositionsByAccount(cfdAccountId);
    for (const pos of remainingOpen) {
      const clsRes = await fetch(`${baseUrl}/api/trading/positions/${pos.id}/close`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${traderToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(clsRes.status, 200);
    }

    // 12. Demo reset MUST be forbidden (403) on authoritative TRADE DERIV CFD accounts
    const resetBlockedRes = await fetch(`${baseUrl}/api/brokers/accounts/${cfdAccountId}/reset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${traderToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ initialCapital: 10000 }),
    });
    assert.equal(resetBlockedRes.status, 403);

    // 13. Live account snapshot + reconciliation + full ledger audit event types
    const snapRes = await s2sFetch('GET', `/api/trade-deriv/accounts/${encodeURIComponent(extUserId)}`);
    assert.equal(snapRes.status, 200);
    const snap = (await snapRes.json()) as any;
    assert.equal(snap.openPositionsCount, 0);
    assert.equal(snap.margin, 0);
    assert.equal(snap.withdrawableAmount, snap.balance);
    assert.ok(snap.balance > 700); // profitable closes added to $700

    const reconRes = await s2sFetch('GET', `/api/trade-deriv/reconciliation/${encodeURIComponent(extUserId)}`);
    assert.equal(reconRes.status, 200);
    const recon = ((await reconRes.json()) as any).reconciliation;
    assert.equal(recon.ledgerConsistent, true);
    assert.equal(recon.status, 'local_only_unconfigured');
    assert.equal(recon.metat5Balance, snap.balance);
    assert.equal(recon.ledgerNetSum, snap.balance);

    const ledgerRes = await fetch(`${baseUrl}/api/trading/ledger?accountId=${cfdAccountId}`, {
      headers: { Authorization: `Bearer ${traderToken}` },
    });
    assert.equal(ledgerRes.status, 200);
    const ledgerTypes = new Set(((await ledgerRes.json()) as any).entries.map((e: any) => e.eventType));
    assert.ok(ledgerTypes.has('initial_cfd_allocation'));
    assert.ok(ledgerTypes.has('cfd_allocation'));
    assert.ok(ledgerTypes.has('cfd_withdrawal'));
    assert.ok(ledgerTypes.has('margin_reserve'));
    assert.ok(ledgerTypes.has('order_execution'));
    assert.ok(ledgerTypes.has('partial_close'));
    assert.ok(ledgerTypes.has('full_close'));
    assert.ok(ledgerTypes.has('margin_release'));

    const transfers = await store.listWalletTransfersByAccount(cfdAccountId);
    assert.equal(transfers.filter((t) => t.status === 'completed' && t.direction === 'allocation_in').length, 2);
    assert.equal(transfers.filter((t) => t.status === 'rejected' && t.direction === 'withdrawal_out').length, 1);
    assert.equal(transfers.filter((t) => t.status === 'completed' && t.direction === 'withdrawal_out').length, 1);
  } finally {
    server.close();
    if (prevSsoSecret === undefined) delete process.env.TRADE_DERIV_SSO_JWT_SECRET;
    else process.env.TRADE_DERIV_SSO_JWT_SECRET = prevSsoSecret;
    if (prevSsoIss === undefined) delete process.env.TRADE_DERIV_SSO_ISSUER;
    else process.env.TRADE_DERIV_SSO_ISSUER = prevSsoIss;
    if (prevSsoAud === undefined) delete process.env.TRADE_DERIV_SSO_AUDIENCE;
    else process.env.TRADE_DERIV_SSO_AUDIENCE = prevSsoAud;
    if (prevS2sSecret === undefined) delete process.env.TRADE_DERIV_S2S_SECRET;
    else process.env.TRADE_DERIV_S2S_SECRET = prevS2sSecret;
    if (prevExecMode === undefined) delete process.env.TRADE_DERIV_EXECUTION_MODE;
    else process.env.TRADE_DERIV_EXECUTION_MODE = prevExecMode;
  }
});

test('Canonical TRADE DERIV /api/metat5/* contract: METAT5_* env config, sso_code+state redemption, replay guard, handoff & signed S2S calls', async () => {
  const savedEnv = {
    METAT5_URL: process.env.METAT5_URL,
    METAT5_SSO_ISSUER: process.env.METAT5_SSO_ISSUER,
    METAT5_SSO_AUDIENCE: process.env.METAT5_SSO_AUDIENCE,
    METAT5_SSO_SHARED_SECRET: process.env.METAT5_SSO_SHARED_SECRET,
    METAT5_SSO_TICKET_TTL_SEC: process.env.METAT5_SSO_TICKET_TTL_SEC,
    TRADEDERIV_BASE_URL: process.env.TRADEDERIV_BASE_URL,
    TRADE_DERIV_API_BASE_URL: process.env.TRADE_DERIV_API_BASE_URL,
    METAT5_HMAC_SECRET: process.env.METAT5_HMAC_SECRET,
    TRADE_DERIV_S2S_SECRET: process.env.TRADE_DERIV_S2S_SECRET,
    STRICT_SSO_VALIDATION: process.env.STRICT_SSO_VALIDATION,
  };

  const ssoSharedSecret = 'canonical-metat5-sso-secret-32chars-ok!';
  const s2sSecret = 'canonical-metat5-s2s-secret-32chars-ok!';

  // Check config validator flags missing vars cleanly without exposing secrets
  delete process.env.METAT5_SSO_SHARED_SECRET;
  delete process.env.METAT5_HMAC_SECRET;
  delete process.env.TRADE_DERIV_S2S_SECRET;
  delete process.env.TRADEDERIV_BASE_URL;
  delete process.env.TRADE_DERIV_API_BASE_URL;
  const missingReport = validateIntegrationConfig();
  assert.equal(missingReport.ok, false);
  assert.ok(missingReport.missingRequired.includes('METAT5_SSO_SHARED_SECRET'));
  assert.ok(missingReport.missingRequired.includes('METAT5_HMAC_SECRET'));
  assert.ok(missingReport.missingRequired.includes('TRADEDERIV_BASE_URL'));

  process.env.METAT5_URL = 'https://metat5.onrender.com';
  process.env.METAT5_SSO_ISSUER = 'https://app.dqianalyser.site';
  process.env.METAT5_SSO_AUDIENCE = 'https://metat5.onrender.com';
  process.env.METAT5_SSO_SHARED_SECRET = ssoSharedSecret;
  process.env.METAT5_SSO_TICKET_TTL_SEC = '120';
  process.env.TRADEDERIV_BASE_URL = 'https://app.dqianalyser.site';
  process.env.METAT5_HMAC_SECRET = s2sSecret;
  process.env.TRADE_DERIV_S2S_SECRET = s2sSecret;
  process.env.STRICT_SSO_VALIDATION = 'true';

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const originalFetch = globalThis.fetch;
  const capturedUpstream: Array<{
    method: string;
    path: string;
    headers: Record<string, string>;
    rawBody: string;
  }> = [];

  let mockRedeemHandler = (body: Record<string, any>) => ({
    status: 200,
    json: {
      iss: 'https://app.dqianalyser.site',
      aud: 'https://metat5.onrender.com',
      state: body.state,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      user: {
        externalUserId: `td-code-user-${body.sso_code}`,
        email: `code-${body.sso_code}@dqianalyser.test`,
        fullName: 'Canonical SSO Trader',
      },
    },
  });

  let mockUpstreamStatus = 200;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://app.dqianalyser.site/')) {
      const parsed = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      const hdrs: Record<string, string> = {};
      if (init?.headers && typeof init.headers === 'object') {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          hdrs[k.toLowerCase()] = String(v);
        }
      }
      capturedUpstream.push({ method, path: parsed.pathname, headers: hdrs, rawBody });

      if (parsed.pathname === CANONICAL_TRADE_DERIV_PATHS.ssoRedeem) {
        const body = rawBody ? (JSON.parse(rawBody) as Record<string, any>) : {};
        const out = mockRedeemHandler(body);
        return new Response(JSON.stringify(out.json), {
          status: out.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (mockUpstreamStatus !== 200) {
        return new Response(JSON.stringify({ error: 'Upstream failure' }), {
          status: mockUpstreamStatus,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (parsed.pathname.startsWith('/api/integrations/metat5/accounts/by-user/')) {
        return new Response(
          JSON.stringify({
            account: {
              externalUserId: parsed.searchParams.get('externalUserId') || 'td-u',
              currency: 'USD',
              allocatedBalance: 1250.5,
              reservedMargin: 100,
              freeMargin: 1150.5,
              equity: 1250.5,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    // 1. Missing state in strict mode MUST return 400
    const noStateRes = await originalFetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: 'code-missing-state-01' }),
    });
    assert.equal(noStateRes.status, 400);

    // 2. Valid sso_code + state redeems through canonical POST /api/metat5/sso/redeem with valid HMAC signature
    const okCode = `ok${crypto.randomBytes(6).toString('hex')}`;
    const okState = `st_${crypto.randomBytes(8).toString('hex')}`;
    const redeemRes = await originalFetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: okCode, state: okState }),
    });
    assert.equal(redeemRes.status, 200);
    const redeemJson = (await redeemRes.json()) as any;
    assert.ok(redeemJson.token);
    assert.equal(redeemJson.brokerAuthority, 'trade_deriv');
    assert.equal(redeemJson.account.adapterType, 'trade_deriv_cfd');
    assert.equal(redeemJson.account.balance, 1250.5);
    assert.ok((redeemRes.headers.get('set-cookie') || '').includes('oauth_session='));

    const redeemCall = capturedUpstream.find((c) => c.path === CANONICAL_TRADE_DERIV_PATHS.ssoRedeem);
    assert.ok(redeemCall);
    const expectedRedeemSig = signTradeDerivS2SPayload({
      secret: ssoSharedSecret,
      timestamp: redeemCall.headers['x-metat5-timestamp'],
      nonce: redeemCall.headers['x-metat5-nonce'],
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.ssoRedeem,
      rawBody: redeemCall.rawBody,
    });
    assert.equal(redeemCall.headers['x-metat5-signature'], expectedRedeemSig);
    assert.equal(redeemCall.headers['x-tradederiv-signature'], undefined);
    assert.equal(redeemCall.headers['x-metat5-service-key-id'], undefined);

    // 3. Replaying the same sso_code MUST return 401
    const replayRes = await originalFetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: okCode, state: okState }),
    });
    assert.equal(replayRes.status, 401);

    // 4. Issuer mismatch MUST return 401
    mockRedeemHandler = (body) => ({
      status: 200,
      json: {
        iss: 'https://evil.issuer.example',
        aud: 'https://metat5.onrender.com',
        state: body.state,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        user: { externalUserId: 'td-bad-iss', email: 'bad@iss.test', fullName: 'Bad' },
      },
    });
    const badIssRes = await originalFetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: `badiss${crypto.randomBytes(4).toString('hex')}`, state: 'st-bad' }),
    });
    assert.equal(badIssRes.status, 401);

    // 5. Handoff redirect supports ?sso_code=&state= and strips sensitive params
    mockRedeemHandler = (body) => ({
      status: 200,
      json: {
        iss: 'https://app.dqianalyser.site',
        aud: 'https://metat5.onrender.com',
        state: body.state,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        user: {
          externalUserId: `td-hoff-${body.sso_code}`,
          email: `hoff-${body.sso_code}@dqianalyser.test`,
          fullName: 'Handoff Trader',
        },
      },
    });
    const hCode = `hf${crypto.randomBytes(6).toString('hex')}`;
    const hoffRes = await originalFetch(
      `${baseUrl}/api/auth/sso/handoff?sso_code=${encodeURIComponent(hCode)}&state=st-handoff-1`,
      { redirect: 'manual' }
    );
    assert.equal(hoffRes.status, 302);
    assert.equal(hoffRes.headers.get('location'), '/');
    assert.equal(hoffRes.headers.get('referrer-policy'), 'no-referrer');
    assert.ok((hoffRes.headers.get('set-cookie') || '').includes('HttpOnly'));

    // 6. Verify canonical /api/integrations/metat5/* S2S client calls & v1= HMAC + Idempotency-Key headers
    process.env.METAT5_HMAC_SECRET = s2sSecret;
    const accRes = await tradeDerivClient.fetchAuthoritativeCfdAccount('td-ext-123');
    assert.equal(accRes.ok, true);
    if (accRes.ok) {
      assert.equal(accRes.snapshot.allocatedBalance, 1250.5);
      assert.equal(accRes.snapshot.freeMargin, 1150.5);
    }
    await tradeDerivClient.fetchPositions('9001234');
    await tradeDerivClient.fetchOrders('9001234');
    await tradeDerivClient.fetchLedger({ externalUserId: 'td-ext-123' });
    await tradeDerivClient.createOrder('9001234', { symbol: 'EURUSD', volume: 0.1 }, 'idem-open-1');
    await tradeDerivClient.modifyPosition('9001234', 'pos-uid-1', { stopLoss: 1.09 }, 'idem-mod-1');
    await tradeDerivClient.closePosition('9001234', 'pos-uid-1', { volume: 0.05 }, 'idem-cls-1');
    await tradeDerivClient.requestFundsTransfer({
      externalUserId: 'td-ext-123',
      direction: 'allocation_in',
      amount: 200,
      currency: 'USD',
      idempotencyKey: 'idem-xfer-1',
    });

    const openCall = capturedUpstream.find((c) => c.path === '/api/integrations/metat5/accounts/9001234/orders' && c.method === 'POST');
    assert.ok(openCall);
    assert.equal(openCall.headers['idempotency-key'], 'idem-open-1');
    assert.equal(openCall.headers['x-tradederiv-signature'], undefined);
    const expectedS2sSig = signTradeDerivS2SPayload({
      secret: s2sSecret,
      timestamp: openCall.headers['x-metat5-timestamp'],
      nonce: openCall.headers['x-metat5-nonce'],
      method: 'POST',
      path: '/api/integrations/metat5/accounts/9001234/orders',
      rawBody: openCall.rawBody,
    });
    assert.equal(openCall.headers['x-metat5-signature'], expectedS2sSig);
    assert.match(openCall.headers['x-metat5-signature'], S2S_SIGNATURE_PATTERN);
    assert.match(openCall.headers['x-metat5-nonce'], S2S_NONCE_PATTERN);

    const modCall = capturedUpstream.find((c) => c.path === '/api/integrations/metat5/accounts/9001234/positions/pos-uid-1' && c.method === 'PATCH');
    assert.ok(modCall);
    assert.equal(modCall.headers['idempotency-key'], 'idem-mod-1');

    // 7. Never fabricate success when authoritative upstream returns HTTP 500
    mockUpstreamStatus = 500;
    const failedXfer = await tradeDerivClient.requestFundsTransfer({
      externalUserId: 'td-ext-123',
      direction: 'withdrawal_out',
      amount: 50,
      currency: 'USD',
      idempotencyKey: 'idem-fail-1',
    });
    assert.equal(failedXfer.ok, false);

    // 8. Canonical status endpoint exposes canonicalTradeDerivPaths
    const statusRes = await originalFetch(`${baseUrl}/api/trade-deriv/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as any;
    assert.equal(statusJson.endpoints.ssoRedeem, '/api/auth/sso/redeem');
    assert.equal(statusJson.canonicalTradeDerivPaths.ssoRedeem, '/api/integrations/metat5/sso/redeem');
    assert.equal(statusJson.canonicalTradeDerivPaths.streamToken, '/api/integrations/metat5/stream/token');
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Direct TRADE DERIV login federation, broker-authoritative execution, stale-quote guard & WS sequencing/resync', async () => {
  const savedEnv = {
    METAT5_URL: process.env.METAT5_URL,
    METAT5_SSO_ISSUER: process.env.METAT5_SSO_ISSUER,
    METAT5_SSO_AUDIENCE: process.env.METAT5_SSO_AUDIENCE,
    METAT5_SSO_SHARED_SECRET: process.env.METAT5_SSO_SHARED_SECRET,
    TRADEDERIV_BASE_URL: process.env.TRADEDERIV_BASE_URL,
    TRADE_DERIV_API_BASE_URL: process.env.TRADE_DERIV_API_BASE_URL,
    METAT5_HMAC_SECRET: process.env.METAT5_HMAC_SECRET,
    TRADE_DERIV_S2S_SECRET: process.env.TRADE_DERIV_S2S_SECRET,
    TRADEDERIV_AUTH_LOGIN_PATH: process.env.TRADEDERIV_AUTH_LOGIN_PATH,
    TRADE_DERIV_AUTH_LOGIN_PATH: process.env.TRADE_DERIV_AUTH_LOGIN_PATH,
    TRADE_DERIV_EXECUTION_MODE: process.env.TRADE_DERIV_EXECUTION_MODE,
    TRADE_DERIV_REJECT_STALE_QUOTES: process.env.TRADE_DERIV_REJECT_STALE_QUOTES,
  };

  const s2sSecret = 'broker-auth-exec-s2s-secret-32chars!';
  const ssoSecret = 'broker-auth-exec-sso-secret-32chars!';
  const loginPath = '/api/metat5/internal/auth/login-test';

  process.env.METAT5_URL = 'https://metat5.onrender.com';
  process.env.METAT5_SSO_ISSUER = 'https://app.dqianalyser.site';
  process.env.METAT5_SSO_AUDIENCE = 'https://metat5.onrender.com';
  process.env.METAT5_SSO_SHARED_SECRET = ssoSecret;
  process.env.TRADEDERIV_BASE_URL = 'https://app.dqianalyser.site';
  process.env.METAT5_HMAC_SECRET = s2sSecret;
  process.env.TRADE_DERIV_S2S_SECRET = s2sSecret;
  process.env.TRADE_DERIV_EXECUTION_MODE = 'broker_authoritative';
  process.env.TRADE_DERIV_REJECT_STALE_QUOTES = 'true';

  // Confirm default unset TRADE_DERIV_AUTH_LOGIN_PATH now uses confirmed canonical path
  delete process.env.TRADE_DERIV_AUTH_LOGIN_PATH;
  delete process.env.TRADEDERIV_AUTH_LOGIN_PATH;
  assert.equal(tradeDerivClient.isDirectLoginConfigured(), true);
  const defaultReport = validateIntegrationConfig();
  assert.equal(defaultReport.configured.directBrokerLogin, true);
  assert.equal(defaultReport.authLoginPath, DEFAULT_TRADE_DERIV_AUTH_LOGIN_PATH);
  assert.equal(defaultReport.executionMode, 'broker_authoritative');

  // Malformed override fails closed
  process.env.TRADEDERIV_AUTH_LOGIN_PATH = 'https://evil.example/login';
  assert.equal(tradeDerivClient.isDirectLoginConfigured(), false);
  const badPathReport = validateIntegrationConfig();
  assert.equal(badPathReport.configured.directBrokerLogin, false);

  process.env.TRADEDERIV_AUTH_LOGIN_PATH = loginPath;
  assert.equal(tradeDerivClient.isDirectLoginConfigured(), true);
  assert.equal(tradeDerivClient.isBrokerAuthoritativeExecutionEnabled(), true);

  const extUserId = `td-fed-${crypto.randomBytes(5).toString('hex')}`;
  const fedEmail = `fed-${crypto.randomBytes(4).toString('hex')}@dqianalyser.test`;
  const fedPassword = 'BrokerOnlyPassword!99';

  const app = createApp();
  const server = app.listen(0);
  wsHub.attach(server);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const originalFetch = globalThis.fetch;
  const upstreamCalls: Array<{
    method: string;
    path: string;
    headers: Record<string, string>;
    body: Record<string, any>;
  }> = [];

  let mockAuthMode: 'ok' | 'invalid' | 'disabled' | 'down' = 'ok';
  let mockOpenMode: 'fill' | 'rejected' | 'error500' = 'fill';
  let mockModifyOk = true;
  let mockCloseMode: 'ok' | 'error500' = 'ok';
  let brokerBalance = 2500.0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://app.dqianalyser.site/')) {
      const parsed = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      const hdrs: Record<string, string> = {};
      if (init?.headers && typeof init.headers === 'object') {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          hdrs[k.toLowerCase()] = String(v);
        }
      }
      const parsedBody = rawBody ? (JSON.parse(rawBody) as Record<string, any>) : {};
      upstreamCalls.push({ method, path: parsed.pathname, headers: hdrs, body: parsedBody });

      if (parsed.pathname === loginPath) {
        if (mockAuthMode === 'invalid') {
          return new Response(JSON.stringify({ error: 'Bad credentials' }), { status: 401 });
        }
        if (mockAuthMode === 'disabled') {
          return new Response(JSON.stringify({ error: 'Account suspended' }), { status: 403 });
        }
        if (mockAuthMode === 'down') {
          return new Response(JSON.stringify({ error: 'Auth service unavailable' }), { status: 503 });
        }
        return new Response(
          JSON.stringify({
            user: {
              externalUserId: extUserId,
              email: fedEmail,
              fullName: 'Federated Broker Trader',
              status: 'active',
            },
            currency: 'USD',
            leverage: 100,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (parsed.pathname.startsWith('/api/integrations/metat5/accounts/by-user/')) {
        return new Response(
          JSON.stringify({
            account: {
              externalUserId: extUserId,
              currency: 'USD',
              allocatedBalance: brokerBalance,
              freeMargin: brokerBalance,
              equity: brokerBalance,
              leverage: 100,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (parsed.pathname.endsWith('/orders') && method === 'POST') {
        if (mockOpenMode === 'error500') {
          return new Response(JSON.stringify({ error: 'Execution engine down' }), { status: 500 });
        }
        if (mockOpenMode === 'rejected') {
          return new Response(JSON.stringify({ status: 'rejected', reason: 'Margin check failed at broker' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            status: 'filled',
            positionUid: 'td-pos-uid-9001',
            filledPrice: 1.0952,
            volume: parsedBody.volume,
            commission: -0.7,
            balanceAfter: brokerBalance,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (parsed.pathname.includes('/positions/') && method === 'PATCH') {
        if (!mockModifyOk) {
          return new Response(JSON.stringify({ error: 'SL/TP rejected by broker' }), { status: 422 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      if (parsed.pathname.endsWith('/close')) {
        if (mockCloseMode === 'error500') {
          return new Response(JSON.stringify({ error: 'Close unavailable at broker' }), { status: 500 });
        }
        const isPartial = Boolean(parsedBody.partial);
        const realizedPnl = isPartial ? 18.5 : 22.25;
        brokerBalance = Number((brokerBalance + realizedPnl - 0.35).toFixed(2));
        return new Response(
          JSON.stringify({
            ok: true,
            closePrice: 1.0972,
            realizedPnl,
            commission: -0.35,
            swap: 0,
            balanceAfter: brokerBalance,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  marketData.updateExternalQuote('EURUSD', 1.0950, 1.0952, 'UnitTest Broker Feed');
  const liveQuoteRef = marketData.getQuote('EURUSD');
  const origQuoteTs = liveQuoteRef?.timestamp;

  try {
    // 1. Direct status reflects configured direct login & broker_authoritative mode
    const statusRes = await originalFetch(`${baseUrl}/api/trade-deriv/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as any;
    assert.equal(statusJson.directBrokerLoginConfigured, true);
    assert.equal(statusJson.executionMode, 'broker_authoritative');

    // 2. Valid direct login federates to TRADE DERIV, syncs $2,500 balance, and NEVER stores submitted password
    const loginRes = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: fedEmail, password: fedPassword }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as any;
    assert.equal(loginJson.brokerAuthority, 'trade_deriv');
    assert.equal(loginJson.authMode, 'broker_federated');
    assert.equal(loginJson.account.balance, 2500);
    assert.ok((loginRes.headers.get('set-cookie') || '').includes('oauth_session='));

    const storedUser = await store.getUserByEmail(fedEmail);
    assert.ok(storedUser);
    assert.equal(storedUser.externalUserId, extUserId);
    assert.equal(verifyPassword(fedPassword, storedUser.passwordHash), false);

    const token = loginJson.token as string;
    const cfdAccountId = loginJson.account.id as string;

    // 3. Invalid credentials -> 401, disabled -> 403, upstream 503 -> 503 (never falls back to local DB)
    mockAuthMode = 'invalid';
    const invRes = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: fedEmail, password: 'wrong' }),
    });
    assert.equal(invRes.status, 401);

    mockAuthMode = 'disabled';
    const disRes = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: fedEmail, password: fedPassword }),
    });
    assert.equal(disRes.status, 403);

    mockAuthMode = 'down';
    const downRes = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: fedEmail, password: fedPassword }),
    });
    assert.equal(downRes.status, 503);

    // 4. Broker rejected order and upstream HTTP 500 NEVER create local positions or fake fills
    mockOpenMode = 'rejected';
    const rejOrdRes = await originalFetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Idempotency-Key': 'idem-rej-001',
      },
      body: JSON.stringify({ accountId: cfdAccountId, symbol: 'EURUSD', side: 'buy', type: 'market', volume: 0.1 }),
    });
    assert.ok(rejOrdRes.status >= 400);
    assert.equal((await store.listPositionsByAccount(cfdAccountId)).length, 0);

    mockOpenMode = 'error500';
    const errOrdRes = await originalFetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ accountId: cfdAccountId, symbol: 'EURUSD', side: 'buy', type: 'market', volume: 0.1 }),
    });
    assert.ok(errOrdRes.status >= 400);
    assert.equal((await store.listPositionsByAccount(cfdAccountId)).length, 0);

    // 5. Stale quote (>60s) rejects market order before contacting broker
    mockOpenMode = 'fill';
    const openCallsBeforeStale = upstreamCalls.filter((c) => c.path.endsWith('/orders') && c.method === 'POST').length;
    if (liveQuoteRef) liveQuoteRef.timestamp = new Date(Date.now() - 120_000).toISOString();
    const staleRes = await originalFetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ accountId: cfdAccountId, symbol: 'EURUSD', side: 'buy', type: 'market', volume: 0.1 }),
    });
    assert.ok(staleRes.status >= 400);
    const staleJson = (await staleRes.json()) as any;
    assert.ok(String(staleJson.error || '').toLowerCase().includes('stale'));
    assert.equal(
      upstreamCalls.filter((c) => c.path.endsWith('/orders') && c.method === 'POST').length,
      openCallsBeforeStale
    );
    if (liveQuoteRef) liveQuoteRef.timestamp = new Date().toISOString();

    // 6. Broker-confirmed open sends Idempotency-Key & stores broker positionUid
    const openRes = await originalFetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Idempotency-Key': 'idem-open-auth-1',
      },
      body: JSON.stringify({ accountId: cfdAccountId, symbol: 'EURUSD', side: 'buy', type: 'market', volume: 0.1 }),
    });
    assert.equal(openRes.status, 201);
    const openJson = (await openRes.json()) as any;
    assert.equal(openJson.position.externalPositionId, 'td-pos-uid-9001');
    const lastOpenCall = [...upstreamCalls]
      .reverse()
      .find((c) => c.path.endsWith('/orders') && c.method === 'POST');
    assert.equal(lastOpenCall?.headers['idempotency-key'], 'idem-open-auth-1');

    const posId = openJson.position.id as string;

    // 7. Broker-authoritative modify forwards to /modify and fails cleanly on rejection
    mockModifyOk = false;
    const modFail = await originalFetch(`${baseUrl}/api/trading/positions/${posId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ stopLoss: 1.09, takeProfit: 1.105 }),
    });
    assert.ok(modFail.status >= 400);

    mockModifyOk = true;
    const modOk = await originalFetch(`${baseUrl}/api/trading/positions/${posId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Idempotency-Key': 'idem-mod-auth-1',
      },
      body: JSON.stringify({ stopLoss: 1.09, takeProfit: 1.105 }),
    });
    assert.equal(modOk.status, 200);
    const modCall = [...upstreamCalls]
      .reverse()
      .find((c) => c.path.includes('/positions/td-pos-uid-9001') && c.method === 'PATCH');
    assert.ok(modCall);
    assert.equal(modCall.headers['idempotency-key'], 'idem-mod-auth-1');

    // 8. Broker-authoritative close rejects cleanly on upstream 500 without deleting position, then supports partial + full close
    mockCloseMode = 'error500';
    const clsFail = await originalFetch(`${baseUrl}/api/trading/positions/${posId}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ volume: 0.05 }),
    });
    assert.ok(clsFail.status >= 400);
    assert.equal((await store.listPositionsByAccount(cfdAccountId)).length, 1);

    mockCloseMode = 'ok';
    const partCls = await originalFetch(`${baseUrl}/api/trading/positions/${posId}/close`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Idempotency-Key': 'idem-cls-part-1',
      },
      body: JSON.stringify({ volume: 0.04 }),
    });
    assert.equal(partCls.status, 200);
    const partJson = (await partCls.json()) as any;
    assert.equal(partJson.history.closePrice, 1.0972);
    assert.equal(partJson.history.profit, 18.5);
    assert.equal(partJson.account.balance, 2518.15);

    const fullCls = await originalFetch(`${baseUrl}/api/trading/positions/${posId}/close`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Idempotency-Key': 'idem-cls-full-1',
      },
      body: JSON.stringify({}),
    });
    assert.equal(fullCls.status, 200);
    const fullJson = (await fullCls.json()) as any;
    assert.equal(fullJson.history.profit, 22.25);
    assert.equal(fullJson.account.balance, 2540.05);
    assert.equal((await store.listPositionsByAccount(cfdAccountId)).length, 0);

    // 9. WebSocket envelope: monotonic seq, stale quote flag, and trade:resync_required on authenticated connect
    if (liveQuoteRef) liveQuoteRef.timestamp = new Date(Date.now() - 120_000).toISOString();
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws?token=${encodeURIComponent(token)}`);
    const received: Array<Record<string, any>> = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS messages')), 3000);
      ws.on('message', (raw) => {
        received.push(JSON.parse(raw.toString()) as Record<string, any>);
        if (received.length >= 2) {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    ws.close();

    const initMsg = received.find((m) => m.type === 'init');
    const resyncMsg = received.find((m) => m.type === 'trade:resync_required');
    assert.ok(initMsg);
    assert.ok(resyncMsg);
    assert.equal(typeof initMsg.seq, 'number');
    assert.equal(typeof initMsg.serverTime, 'string');
    assert.equal(resyncMsg.reason, 'ws_connected');
    assert.ok(resyncMsg.seq > initMsg.seq);
    const eurQuote = (initMsg.quotes as Array<Record<string, any>>).find((q) => q.symbol === 'EURUSD');
    assert.equal(eurQuote?.stale, true);
  } finally {
    if (liveQuoteRef && origQuoteTs !== undefined) liveQuoteRef.timestamp = origQuoteTs;
    wsHub.close();
    globalThis.fetch = originalFetch;
    server.close();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Render Free & Neon Free optimizations: pool separation, dead red.derivws.com override, idle lifecycle, circuit breaker, cancelOrder, WS sinceSeq recovery & gzip metrics', async () => {
  const savedEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    DIRECT_URL: process.env.DIRECT_URL,
    DERIV_WS_URL: process.env.DERIV_WS_URL,
    ALLOW_LEGACY_DERIV_WS: process.env.ALLOW_LEGACY_DERIV_WS,
    TRADEDERIV_BASE_URL: process.env.TRADEDERIV_BASE_URL,
    TRADE_DERIV_API_BASE_URL: process.env.TRADE_DERIV_API_BASE_URL,
    METAT5_HMAC_SECRET: process.env.METAT5_HMAC_SECRET,
    TRADE_DERIV_S2S_SECRET: process.env.TRADE_DERIV_S2S_SECRET,
    TRADE_DERIV_EXECUTION_MODE: process.env.TRADE_DERIV_EXECUTION_MODE,
    TRADE_DERIV_EVENTS_PATH: process.env.TRADE_DERIV_EVENTS_PATH,
  };

  // 1. Pooled vs direct migration URL separation & bounded pool stats
  process.env.DATABASE_URL = 'postgresql://user:pass@ep-cool-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require';
  process.env.DIRECT_URL = 'postgresql://user:pass@ep-cool.us-east-2.aws.neon.tech/neondb?sslmode=require';
  assert.equal(isUsingPooledUrl(), true);
  assert.equal(getDirectMigrationUrl(), process.env.DIRECT_URL);
  const poolStats = getNeonPoolStats();
  assert.equal(poolStats.usingPooledUrl, true);
  assert.equal(poolStats.directMigrationUrlConfigured, true);
  assert.ok(poolStats.maxConnections <= 3);

  // 2. Dead legacy red.derivws.com auto-overrides to Deriv v1 public WS endpoint
  process.env.DERIV_WS_URL = 'wss://red.derivws.com/websockets/v3?app_id=1089';
  delete process.env.ALLOW_LEGACY_DERIV_WS;
  const derivStatus = marketData.getDerivStatus();
  assert.equal(derivStatus.endpointHost, 'api.derivws.com');
  assert.equal(derivStatus.legacyOverrideApplied, true);

  // 3. Idle-aware market data does not start polling/WS when 0 consumers exist
  marketData.stop();
  marketData.start({ idleAware: true });
  const idleStatus = marketData.getDerivStatus();
  assert.equal(idleStatus.idleAware, true);
  assert.equal(idleStatus.activeConsumers, 0);
  assert.equal(idleStatus.streamingActive, false);

  // 4. Verify TRADE DERIV circuit breaker opens after 5 consecutive 5xx outages and fails fast
  process.env.TRADEDERIV_BASE_URL = 'https://app.dqianalyser.site';
  process.env.METAT5_HMAC_SECRET = 'circuit-breaker-s2s-secret-32chars!';
  process.env.TRADE_DERIV_S2S_SECRET = 'circuit-breaker-s2s-secret-32chars!';
  process.env.TRADE_DERIV_EXECUTION_MODE = 'broker_authoritative';
  delete process.env.TRADE_DERIV_EVENTS_PATH;
  tradeDerivClient.resetCircuitBreaker();

  const originalFetch = globalThis.fetch;
  let upstreamHitCount = 0;
  let cancelShouldFail = true;

  // Canonical v2 events endpoint is always configured at /api/integrations/metat5/accounts/:accountRef/events
  let eventsPathCalled = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://app.dqianalyser.site/')) {
      upstreamHitCount += 1;
      const parsed = new URL(urlStr);
      if (parsed.pathname.endsWith('/events')) {
        eventsPathCalled = parsed.pathname;
        return new Response(JSON.stringify({ error: 'Broker unavailable' }), { status: 503 });
      }
      if (parsed.pathname.endsWith('/cancel')) {
        return cancelShouldFail
          ? new Response(JSON.stringify({ error: 'Cancel rejected by broker' }), { status: 422 })
          : new Response(JSON.stringify({ ok: true, status: 'cancelled' }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Broker unavailable' }), { status: 503 });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  const evRes = await tradeDerivClient.fetchEventsSince('td-u1', 0);
  assert.equal(evRes.ok, false);
  assert.equal(evRes.configured, true);
  assert.equal(eventsPathCalled, '/api/integrations/metat5/accounts/td-u1/events');

  const trader = await store.createUser({
    email: `opt-trader-${generateId().slice(0, 6)}@test.local`,
    fullName: 'Free Tier Trader',
    passwordHash: hashPassword('OptPass!12345'),
    roleName: 'trader',
    status: 'active',
    externalUserId: `td-opt-${generateId().slice(0, 6)}`,
  });
  const jti = `jti-opt-${generateId().slice(0, 8)}`;
  await store.createSession({
    userId: trader.id,
    tokenJti: jti,
    isAdminSession: false,
    ipAddress: '127.0.0.1',
    userAgent: 'node-test',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const token = signToken({ sub: trader.id, email: trader.email, role: 'trader', jti, isAdmin: false });

  // Create a pending CFD order to verify broker-authoritative cancellation
  const brokers = await store.listBrokers();
  const servers = await store.listServers();
  const cfdSrv = servers.find((s) => s.serverName === 'TRADE-DERIV-CFD') ?? servers[0];
  const cfdBroker = brokers.find((b) => b.id === cfdSrv.brokerId) ?? brokers[0];
  const cfdAcc = await store.createAccount({
    userId: trader.id,
    brokerId: cfdBroker.id,
    brokerName: cfdBroker.name,
    serverId: cfdSrv.id,
    serverName: cfdSrv.serverName,
    adapterType: 'trade_deriv_cfd',
    platform: 'mt5',
    accountNumber: `9988${generateId().slice(0, 4)}`,
    accountName: 'Opt CFD',
    actualAccountType: 'real',
    currency: 'USD',
    leverage: 100,
    balance: 1000,
    credit: 0,
    equity: 1000,
    margin: 0,
    freeMargin: 1000,
    marginLevel: 0,
    connectionStatus: 'connected',
    tradeDerivUserId: trader.externalUserId,
    isActive: true,
    isSelected: true,
  });
  const pendingOrder = await store.createOrder({
    ticketNumber: 881234,
    accountId: cfdAcc.id,
    userId: trader.id,
    symbol: 'EURUSD',
    side: 'buy',
    type: 'buy_limit',
    volume: 0.1,
    requestedPrice: 1.08,
    limitPrice: null,
    stopTriggeredAt: null,
    stopLoss: null,
    takeProfit: null,
    deviation: 10,
    comment: 'pending test',
    status: 'pending',
    filledPrice: null,
    filledAt: null,
    externalOrderId: 'td-ord-uid-777',
  });

  const app = createApp();
  const server = app.listen(0);
  wsHub.attach(server);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 5. Broker-authoritative cancel rejects locally when broker returns 422
    const cnlFail = await originalFetch(`${baseUrl}/api/trading/orders/${pendingOrder.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.ok(cnlFail.status >= 400);
    assert.equal((await store.getOrderById(pendingOrder.id))?.status, 'pending');

    cancelShouldFail = false;
    const cnlOk = await originalFetch(`${baseUrl}/api/trading/orders/${pendingOrder.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(cnlOk.status, 200);
    assert.equal((await store.getOrderById(pendingOrder.id))?.status, 'cancelled');

    // 6. Trigger circuit breaker with 5xx failures
    for (let i = 0; i < 4; i += 1) {
      await tradeDerivClient.fetchPositions(trader.externalUserId!);
    }
    const cbOpen = tradeDerivClient.getCircuitState();
    assert.equal(cbOpen.state, 'open');
    const hitsWhenOpen = upstreamHitCount;
    const fastFail = await tradeDerivClient.fetchPositions(trader.externalUserId!);
    assert.equal(fastFail.ok, false);
    assert.equal(upstreamHitCount, hitsWhenOpen); // zero network calls while open

    // 7. Health endpoint returns bounded resources, freeTierMode, and supports gzip compression
    runtimeMetrics.resetForTest();
    const healthRes = await originalFetch(`${baseUrl}/api/health`, {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('content-encoding'), 'gzip');
    const healthJson = (await healthRes.json()) as any;
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.freeTierMode.renderIdleSpinDownAllowed, true);
    assert.equal(healthJson.freeTierMode.neonAutosuspendAllowed, true);
    assert.equal(healthJson.freeTierMode.brokerSideRiskRequired, true);
    assert.ok(healthJson.resources.neonPool);
    assert.ok(healthJson.resources.websocket);
    assert.equal(healthJson.resources.brokerCircuit.state, 'open');

    // 8. WebSocket per-socket symbol subscription & incremental sinceSeq replay
    wsHub.sendToUser(trader.id, { type: 'trade:update', marker: 'ev-1' });
    wsHub.sendToUser(trader.id, { type: 'trade:update', marker: 'ev-2' });
    const statsBefore = wsHub.getStats();
    const sinceSeq = statsBefore.currentSeq - 1; // expects ev-2 replayed incrementally

    const ws = new WebSocket(
      `ws://127.0.0.1:${addr.port}/ws?token=${encodeURIComponent(token)}&symbols=EURUSD&sinceSeq=${sinceSeq}`
    );
    const msgs: Array<Record<string, any>> = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS timeout')), 3000);
      ws.on('message', (raw) => {
        msgs.push(JSON.parse(raw.toString()) as Record<string, any>);
        if (msgs.length >= 2) {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    ws.close();

    const initMsg = msgs.find((m) => m.type === 'init');
    const replayed = msgs.find((m) => m.marker === 'ev-2');
    assert.ok(initMsg);
    assert.equal((initMsg.quotes as any[]).length, 1);
    assert.equal((initMsg.quotes as any[])[0].symbol, 'EURUSD');
    assert.ok(replayed);
    assert.equal(msgs.some((m) => m.marker === 'ev-1'), false);

    // 9. Gap older than bounded buffer requests resync
    const wsGap = new WebSocket(
      `ws://127.0.0.1:${addr.port}/ws?token=${encodeURIComponent(token)}&sinceSeq=0`
    );
    const gapMsgs: Array<Record<string, any>> = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS gap timeout')), 3000);
      wsGap.on('message', (raw) => {
        gapMsgs.push(JSON.parse(raw.toString()) as Record<string, any>);
        if (gapMsgs.length >= 2) {
          clearTimeout(timer);
          resolve();
        }
      });
      wsGap.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    wsGap.close();
    assert.ok(gapMsgs.some((m) => m.type === 'trade:resync_required' || m.marker === 'ev-1'));

    // 10. Verify migration bootstrap tracks _schema_migrations idempotently
    const bootstrapSrc = fs.readFileSync(path.resolve(process.cwd(), 'db/bootstrap.ts'), 'utf8');
    assert.ok(bootstrapSrc.includes('_schema_migrations'));
    assert.ok(bootstrapSrc.includes('pg_advisory_lock'));
  } finally {
    tradeDerivClient.resetCircuitBreaker();
    wsHub.close();
    marketData.stop();
    globalThis.fetch = originalFetch;
    server.close();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Session persistence, sliding renewal, fail-closed TradeDeriv broker authority, error status forwarding & Deriv v1 appId cleanup', async () => {
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    TRADEDERIV_BASE_URL: process.env.TRADEDERIV_BASE_URL,
    TRADE_DERIV_API_BASE_URL: process.env.TRADE_DERIV_API_BASE_URL,
    METAT5_HMAC_SECRET: process.env.METAT5_HMAC_SECRET,
    TRADE_DERIV_S2S_SECRET: process.env.TRADE_DERIV_S2S_SECRET,
    TRADEDERIV_AUTH_LOGIN_PATH: process.env.TRADEDERIV_AUTH_LOGIN_PATH,
    TRADE_DERIV_AUTH_LOGIN_PATH: process.env.TRADE_DERIV_AUTH_LOGIN_PATH,
    TRADE_DERIV_EXECUTION_MODE: process.env.TRADE_DERIV_EXECUTION_MODE,
    DERIV_WS_URL: process.env.DERIV_WS_URL,
    ALLOW_LEGACY_DERIV_WS: process.env.ALLOW_LEGACY_DERIV_WS,
    METAT5_SSO_ISSUER: process.env.METAT5_SSO_ISSUER,
    METAT5_SSO_AUDIENCE: process.env.METAT5_SSO_AUDIENCE,
    METAT5_SSO_SHARED_SECRET: process.env.METAT5_SSO_SHARED_SECRET,
  };

  delete process.env.TRADE_DERIV_EXECUTION_MODE;
  delete process.env.TRADEDERIV_BASE_URL;
  delete process.env.TRADE_DERIV_API_BASE_URL;
  delete process.env.METAT5_HMAC_SECRET;
  delete process.env.TRADE_DERIV_S2S_SECRET;
  delete process.env.TRADEDERIV_AUTH_LOGIN_PATH;
  delete process.env.TRADE_DERIV_AUTH_LOGIN_PATH;
  process.env.DERIV_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
  delete process.env.ALLOW_LEGACY_DERIV_WS;

  const originalFetch = globalThis.fetch;
  const app = createApp();
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Deriv v1 public WS does not require or report a legacy appId
    const derivStatus = marketData.getDerivStatus();
    assert.equal(derivStatus.appId, null);
    assert.equal(derivStatus.requiresAppId, false);
    assert.equal(derivStatus.endpointVersion, 'v1_public');

    // 2. Startup diagnostics report actionable errors & reject malformed path / local_internal in prod
    process.env.NODE_ENV = 'production';
    process.env.TRADE_DERIV_EXECUTION_MODE = 'local_internal';
    process.env.TRADE_DERIV_AUTH_LOGIN_PATH = 'https://evil.example/login';
    process.env.DERIV_WS_URL = 'wss://red.derivws.com/websockets/v3?app_id=1089';
    const prodReport = validateIntegrationConfig();
    assert.equal(prodReport.executionMode, 'broker_authoritative');
    assert.ok(prodReport.missingRequired.includes('TRADEDERIV_BASE_URL'));
    assert.ok(prodReport.missingRequired.includes('METAT5_HMAC_SECRET'));
    assert.ok(prodReport.actionableDiagnostics.some((d) => d.key === 'METAT5_HMAC_SECRET'));
    assert.ok(prodReport.warnings.some((w) => w.includes('TRADE_DERIV_AUTH_LOGIN_PATH')));
    assert.ok(prodReport.warnings.some((w) => w.includes('red.derivws.com')));
    assert.ok(prodReport.warnings.some((w) => w.includes('local_internal')));

    // Restore non-prod env for HTTP tests
    if (savedEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedEnv.NODE_ENV;
    delete process.env.TRADE_DERIV_EXECUTION_MODE;
    delete process.env.TRADE_DERIV_AUTH_LOGIN_PATH;
    process.env.DERIV_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

    // 3. Direct registration & login issue HttpOnly; Secure; SameSite=Lax on first-party production HTTPS
    const email = `persist-${crypto.randomBytes(4).toString('hex')}@test.local`;
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'metat5.onrender.com',
      },
      body: JSON.stringify({ email, fullName: 'Persist Trader', password: 'Password123!' }),
    });
    assert.equal(regRes.status, 201);
    const regCookie = regRes.headers.get('set-cookie') || '';
    assert.ok(regCookie.includes('oauth_session='));
    assert.ok(regCookie.includes('HttpOnly'));
    assert.ok(regCookie.includes('Secure'));
    assert.ok(regCookie.includes('SameSite=Lax'));
    assert.equal(regCookie.includes('SameSite=None'), false);
    assert.equal(regCookie.includes('Partitioned'), false);
    const regCookiePair = regCookie.split(';')[0];

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'Password123!' }),
    });
    assert.equal(loginRes.status, 200);
    const loginCookie = loginRes.headers.get('set-cookie') || '';
    assert.ok(loginCookie.includes('oauth_session='));
    assert.ok(loginCookie.includes('HttpOnly'));
    const loginJson = (await loginRes.json()) as any;
    const cookiePair = loginCookie.split(';')[0];

    // Reload hydration succeeds with login cookie
    const hydrate1 = await fetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(hydrate1.status, 200);
    const h1Data = (await hydrate1.json()) as any;
    assert.equal(h1Data.authenticated, true);
    assert.equal(h1Data.user.email, email);

    // 4. Sliding session renewal extends expiry when remaining TTL < 12h
    const sessionRow = (await store.listSessions(loginJson.user.id)).find((s) => !s.revokedAt)!;
    const soonIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    await store.extendSessionExpiry(sessionRow.id, soonIso);
    const hydrate2 = await fetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(hydrate2.status, 200);
    const renewedCookie = hydrate2.headers.get('set-cookie') || '';
    assert.ok(renewedCookie.includes('oauth_session='));
    const afterRow = await store.getSessionByJti(sessionRow.tokenJti);
    assert.ok(new Date(afterRow!.expiresAt).getTime() > Date.now() + 20 * 60 * 60 * 1000);

    // Revoking via jti invalidates session hydration
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(logoutRes.status, 200);
    assert.ok((logoutRes.headers.get('set-cookie') || '').includes('Max-Age=0'));
    const hydrateAfter = await fetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: regCookiePair },
    });
    assert.equal(hydrateAfter.status, 200);
    const hAfter = (await hydrateAfter.json()) as any;
    assert.equal(hAfter.authenticated, true); // reg session unaffected
    const hydrateRevoked = await fetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(((await hydrateRevoked.json()) as any).authenticated, false);

    // 5. Federated TradeDeriv user protections when TRADE_DERIV_AUTH_LOGIN_PATH is unset
    const tdExtId = `td-fed-${crypto.randomBytes(4).toString('hex')}`;
    const tdEmail = `${tdExtId}@tradederiv.test`;
    const tdUser = await store.createUser({
      email: tdEmail,
      fullName: 'Federated Trader',
      passwordHash: 'unusable-federated-hash',
      roleName: 'trader',
      status: 'active',
      authProvider: 'trade_deriv_oidc',
      externalUserId: tdExtId,
      externalEmail: tdEmail,
    });
    const { account: tdAcc } = await store.ensureTradeDerivCfdAccountForUser({
      userId: tdUser.id,
      externalUserId: tdExtId,
      displayName: tdUser.fullName,
      currency: 'USD',
    });
    await store.updateAccount(tdAcc.id, { balance: 1000, equity: 1000, freeMargin: 1000 });

    const fedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: tdEmail, password: 'any-password' }),
    });
    assert.equal(fedLogin.status, 503);

    const fedRegister = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: tdEmail, fullName: 'Hijack Attempt', password: 'Password123!' }),
    });
    assert.equal(fedRegister.status, 409);

    // Create a session token directly for the federated user to test password-change block & fail-closed trading
    const tdJti = generateId();
    await store.createSession({
      userId: tdUser.id,
      tokenJti: tdJti,
      isAdminSession: false,
      ipAddress: null,
      userAgent: null,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    const tdToken = signToken(
      { sub: tdUser.id, email: tdUser.email, role: 'trader', jti: tdJti, isAdmin: false },
      3600
    );

    const chgPwd = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'old', newPassword: 'NewPassword123!' }),
    });
    assert.equal(chgPwd.status, 403);

    // 6. Fail-closed HTTP 503 when TRADE_DERIV_S2S_SECRET / API_BASE_URL is missing (NO local execution!)
    marketData.handleDerivMessage(
      JSON.stringify({
        msg_type: 'tick',
        tick: { symbol: 'frxEURUSD', quote: 1.105, epoch: Math.floor(Date.now() / 1000), pip_size: 5 },
      })
    );
    const failClosedOrder = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: tdAcc.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.1,
      }),
    });
    assert.equal(failClosedOrder.status, 503);
    assert.equal((await store.listPositionsByAccount(tdAcc.id)).length, 0);
    assert.equal((await store.listOrdersByAccount(tdAcc.id)).length, 0);

    // 7. sso_code reservation released on 503 outage (retry succeeds), rejected on 401 replay
    process.env.TRADEDERIV_BASE_URL = 'https://app.dqianalyser.site';
    process.env.TRADE_DERIV_API_BASE_URL = 'https://app.dqianalyser.site';
    process.env.METAT5_HMAC_SECRET = 'test-s2s-secret-minimum-32-chars!!';
    process.env.TRADE_DERIV_S2S_SECRET = 'test-s2s-secret-minimum-32-chars!!';
    process.env.METAT5_SSO_ISSUER = 'https://app.dqianalyser.site';
    process.env.METAT5_SSO_AUDIENCE = 'https://metat5.onrender.com';
    process.env.METAT5_SSO_SHARED_SECRET = 'test-sso-secret-minimum-32-chars!!';
    tradeDerivClient.resetCircuitBreaker();

    let redeemCalls = 0;
    let capturedCancelIdem = '';
    let mockRemoteBalance = 420;
    let forceOrderStatus = 409;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith('https://app.dqianalyser.site/')) {
        const parsed = new URL(urlStr);
        const hdrs = new Headers(init?.headers);
        if (parsed.pathname === '/api/integrations/metat5/sso/redeem') {
          redeemCalls += 1;
          if (redeemCalls === 1) {
            return new Response(JSON.stringify({ error: 'Temporary outage' }), { status: 503 });
          }
          return new Response(
            JSON.stringify({
              externalUserId: tdExtId,
              email: tdEmail,
              fullName: 'Federated Trader',
              currency: 'USD',
              leverage: 100,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            }),
            { status: 200 }
          );
        }
        if (parsed.pathname.startsWith('/api/integrations/metat5/accounts/by-user/')) {
          return new Response(
            JSON.stringify({
              externalUserId: tdExtId,
              allocatedBalance: mockRemoteBalance,
              currency: 'USD',
              leverage: 100,
            }),
            { status: 200 }
          );
        }
        if (parsed.pathname.endsWith('/orders') && (init?.method || 'GET').toUpperCase() === 'POST') {
          return new Response(JSON.stringify({ error: 'Duplicate idempotency conflict' }), {
            status: forceOrderStatus,
          });
        }
        if (parsed.pathname.endsWith('/cancel')) {
          capturedCancelIdem = hdrs.get('idempotency-key') || '';
          return new Response(JSON.stringify({ ok: true, status: 'cancelled' }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const code = `single-use-retry-${crypto.randomBytes(8).toString('hex')}`;
    const redeem1 = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: code, state: 'st-1' }),
    });
    assert.equal(redeem1.status, 503);

    // Retry with same code succeeds because 503 released reservation
    const redeem2 = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: code, state: 'st-1' }),
    });
    assert.equal(redeem2.status, 200);

    // Third attempt is rejected as replay (401)
    const redeem3 = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: code, state: 'st-1' }),
    });
    assert.equal(redeem3.status, 401);

    // 8. Authoritative sync updates non-zero balance BOTH up and down
    const syncDown = await fetch(`${baseUrl}/api/brokers/accounts/${tdAcc.id}/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tdToken}` },
    });
    assert.equal(syncDown.status, 200);
    assert.equal(((await syncDown.json()) as any).account.balance, 420);

    mockRemoteBalance = 980.5;
    const syncUp = await fetch(`${baseUrl}/api/brokers/accounts/${tdAcc.id}/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tdToken}` },
    });
    assert.equal(syncUp.status, 200);
    assert.equal(((await syncUp.json()) as any).account.balance, 980.5);

    // 9. Broker HTTP error status forwarding (409, 422) & cancelPendingOrder X-Idempotency-Key forwarding
    const conflictRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: tdAcc.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.1,
      }),
    });
    assert.equal(conflictRes.status, 409);

    forceOrderStatus = 422;
    const unprocRes = await fetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: tdAcc.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.1,
      }),
    });
    assert.equal(unprocRes.status, 422);

    const pendingOrder = await store.createOrder({
      ticketNumber: 88001122,
      accountId: tdAcc.id,
      userId: tdUser.id,
      symbol: 'EURUSD',
      side: 'buy',
      type: 'buy_limit',
      volume: 0.1,
      requestedPrice: 1.09,
      limitPrice: null,
      stopTriggeredAt: null,
      stopLoss: null,
      takeProfit: null,
      deviation: 10,
      comment: 'cancel idem test',
      status: 'pending',
      filledPrice: null,
      filledAt: null,
      externalOrderId: 'ext-ord-cancel-1',
    });
    const cancelRes = await fetch(`${baseUrl}/api/trading/orders/${pendingOrder.id}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${tdToken}`,
        'X-Idempotency-Key': 'cancel-idem-key-0001',
      },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(capturedCancelIdem, 'cancel-idem-key-0001');
  } finally {
    tradeDerivClient.resetCircuitBreaker();
    globalThis.fetch = originalFetch;
    server.close();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('39. Confirmed contract: schema compat check, distinct secrets, canonical verify-credentials & authenticated /ws/metat5 stream', async () => {
  const envKeys = [
    'NODE_ENV',
    'STRICT_SSO_VALIDATION',
    'TRADEDERIV_BASE_URL',
    'TRADE_DERIV_API_BASE_URL',
    'TRADEDERIV_WS_URL',
    'TRADEDERIV_AUTH_LOGIN_PATH',
    'TRADE_DERIV_AUTH_LOGIN_PATH',
    'METAT5_HMAC_SECRET',
    'METAT5_SERVICE_KEY_ID',
    'TRADE_DERIV_S2S_SECRET',
    'METAT5_SSO_SHARED_SECRET',
    'METAT5_SSO_ISSUER',
    'METAT5_SSO_AUDIENCE',
    'METAT5_URL',
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of envKeys) saved[k] = process.env[k];

  const hmacSecret = 'distinct-hmac-secret-value-00112233!';
  const ssoSecret = 'distinct-sso-secret-value-44556677!';
  const s2sSecret = 'distinct-s2s-secret-value-889900aa!';
  const serviceKeyId = 'metat5-prod-key-01';

  // 1. Migration 0013 is strictly additive & idempotent (never drops tables or stubs metat5_sso_tickets)
  const migSql = fs.readFileSync(
    path.resolve(process.cwd(), 'db/migrations/0013_schema_compat_and_broker_sync.sql'),
    'utf8'
  );
  assert.doesNotMatch(migSql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(migSql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(migSql, /CREATE\s+TABLE[^(]*metat5_sso_tickets/i);
  assert.match(migSql, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+sso_consumed_tickets/i);

  // Pure schema compatibility check catches missing columns/tables cleanly
  const present = new Map<string, Set<string>>();
  for (const [table, cols] of Object.entries(REQUIRED_METAT5_SCHEMA)) {
    present.set(table, new Set(cols));
  }
  assert.equal(evaluateSchemaColumns(present).ok, true);
  present.get('trade_deriv_cfd_links')!.delete('last_broker_event_seq');
  const badSchema = evaluateSchemaColumns(present);
  assert.equal(badSchema.ok, false);
  assert.ok(
    badSchema.missingColumns.some(
      (c) => c.table === 'trade_deriv_cfd_links' && c.column === 'last_broker_event_seq'
    )
  );

  // 2. WSS SSRF validation rejects insecure, credentialed, query-secret, and loopback URLs
  assert.equal(validateExternalWssUrl('ws://app.dqianalyser.site/ws/metat5'), null);
  assert.equal(validateExternalWssUrl('wss://user:pass@app.dqianalyser.site/ws/metat5'), null);
  assert.equal(validateExternalWssUrl('wss://app.dqianalyser.site/ws/metat5?secret=abc'), null);
  assert.equal(validateExternalWssUrl('wss://127.0.0.1:8080/ws/metat5'), null);
  assert.equal(
    validateExternalWssUrl('wss://app.dqianalyser.site/ws/metat5'),
    'wss://app.dqianalyser.site/ws/metat5'
  );

  // 3. Env var conflict warnings & distinct secret checks
  process.env.TRADEDERIV_BASE_URL = 'https://app.dqianalyser.site';
  process.env.TRADE_DERIV_API_BASE_URL = 'https://legacy.example.com';
  process.env.TRADEDERIV_WS_URL = 'wss://app.dqianalyser.site/ws/metat5';
  delete process.env.TRADEDERIV_AUTH_LOGIN_PATH;
  delete process.env.TRADE_DERIV_AUTH_LOGIN_PATH;
  process.env.METAT5_HMAC_SECRET = hmacSecret;
  process.env.METAT5_SERVICE_KEY_ID = serviceKeyId;
  process.env.METAT5_SSO_SHARED_SECRET = hmacSecret; // deliberate collision
  process.env.TRADE_DERIV_S2S_SECRET = s2sSecret;
  process.env.METAT5_SSO_ISSUER = 'https://app.dqianalyser.site';
  process.env.METAT5_SSO_AUDIENCE = 'https://metat5.onrender.com';
  process.env.METAT5_URL = 'https://metat5.onrender.com';

  const clashReport = validateIntegrationConfig();
  assert.equal(clashReport.secretSeparation.hmacDistinctFromSso, false);
  assert.equal(clashReport.secretSeparation.hmacDistinctFromS2s, true);
  assert.ok(clashReport.warnings.some((w) => w.includes('TRADE_DERIV_API_BASE_URL')));
  assert.ok(clashReport.warnings.some((w) => w.includes('share the same value')));
  assert.equal(clashReport.authLoginPath, '/api/integrations/metat5/auth/verify-credentials');

  // Fix collision to distinct secrets
  delete process.env.TRADE_DERIV_API_BASE_URL;
  process.env.METAT5_SSO_SHARED_SECRET = ssoSecret;
  const cleanReport = validateIntegrationConfig();
  assert.equal(cleanReport.secretSeparation.hmacDistinctFromSso, true);
  assert.equal(cleanReport.secretSeparation.hmacDistinctFromS2s, true);
  assert.equal(cleanReport.secretSeparation.ssoDistinctFromS2s, true);

  // 4. Strict SSO mode refuses to reuse TRADE_DERIV_S2S_SECRET when METAT5_SSO_SHARED_SECRET is unset
  process.env.STRICT_SSO_VALIDATION = 'true';
  delete process.env.METAT5_SSO_SHARED_SECRET;
  assert.equal(tradeDerivClient.isSsoRedeemConfigured(), false);
  const ssoBlocked = await tradeDerivClient.redeemSsoCode({ ssoCode: 'code-xyz-123' });
  assert.equal(ssoBlocked.ok, false);
  if (!ssoBlocked.ok) assert.equal(ssoBlocked.status, 503);
  process.env.METAT5_SSO_SHARED_SECRET = ssoSecret;
  delete process.env.STRICT_SSO_VALIDATION;

  // 5. Direct login via canonical POST /api/integrations/metat5/auth/verify-credentials + no duplicates
  const extUserA = `td-ws-a-${crypto.randomBytes(4).toString('hex')}`;
  const emailA = `${extUserA}@dqianalyser.test`;
  const userA = await store.createUser({
    email: emailA,
    fullName: 'WS Trader A',
    passwordHash: 'unusable-federated-hash',
    roleName: 'trader',
    status: 'active',
    authProvider: 'trade_deriv_oidc',
    externalUserId: extUserA,
    externalEmail: emailA,
  });
  const { account: accA } = await store.ensureTradeDerivCfdAccountForUser({
    userId: userA.id,
    externalUserId: extUserA,
    displayName: userA.fullName,
    currency: 'USD',
  });

  const userB = await store.createUser({
    email: `ws-b-${crypto.randomBytes(4).toString('hex')}@dqianalyser.test`,
    fullName: 'WS Trader B',
    passwordHash: hashPassword('PasswordB!99'),
    roleName: 'trader',
    status: 'active',
  });
  const sessionA = signToken({ sub: userA.id, email: userA.email, role: 'trader', isAdmin: false, jti: generateId() });
  const sessionB = signToken({ sub: userB.id, email: userB.email, role: 'trader', isAdmin: false, jti: generateId() });
  const pA = verifyToken(sessionA)!;
  const pB = verifyToken(sessionB)!;
  await store.createSession({ userId: userA.id, tokenJti: pA.jti, isAdminSession: false, ipAddress: null, userAgent: null, expiresAt: new Date(Date.now() + 3600_000).toISOString() });
  await store.createSession({ userId: userB.id, tokenJti: pB.jti, isAdminSession: false, ipAddress: null, userAgent: null, expiresAt: new Date(Date.now() + 3600_000).toISOString() });

  const app = createApp();
  const server = app.listen(0);
  wsHub.attach(server);
  const appPort = (server.address() as { port: number }).port;
  const appBase = `http://127.0.0.1:${appPort}`;

  const originalFetch = globalThis.fetch;
  let capturedVerifyHeaders: Record<string, string> = {};
  let capturedVerifyPath = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://app.dqianalyser.site/')) {
      const parsed = new URL(urlStr);
      if (parsed.pathname === '/api/integrations/metat5/auth/verify-credentials') {
        capturedVerifyPath = parsed.pathname;
        capturedVerifyHeaders = {};
        for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
          capturedVerifyHeaders[k.toLowerCase()] = String(v);
        }
        return new Response(
          JSON.stringify({
            user: {
              externalUserId: extUserA,
              email: emailA,
              fullName: 'WS Trader A',
              status: 'active',
            },
            currency: 'USD',
            leverage: 100,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (parsed.pathname.startsWith('/api/integrations/metat5/accounts/by-user/')) {
        return new Response(
          JSON.stringify({
            account: { externalUserId: extUserA, currency: 'USD', allocatedBalance: 1200, equity: 1200, freeMargin: 1200 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  // 6. Local mock /ws/metat5 server verifying auth + per-user routing
  let rejectedInvalidUpgrade = false;
  const mockBrokerWss = new WebSocketServer({
    port: 0,
    path: '/ws/metat5',
    verifyClient: (info, cb) => {
      const hdrs = info.req.headers;
      const keyId = String(hdrs['x-metat5-key-id'] || '');
      if (keyId !== serviceKeyId) {
        rejectedInvalidUpgrade = true;
        cb(false, 401, 'Unauthorized');
        return;
      }
      cb(true);
    },
  });
  await new Promise<void>((resolve) => mockBrokerWss.once('listening', () => resolve()));
  const brokerWsPort = (mockBrokerWss.address() as { port: number }).port;

  let clientSocketA: WebSocket | null = null;
  let clientSocketB: WebSocket | null = null;

  try {
    const loginRes = await originalFetch(`${appBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailA, password: 'BrokerPassword!2026' }),
    });
    assert.equal(loginRes.status, 200);
    assert.equal(capturedVerifyPath, '/api/integrations/metat5/auth/verify-credentials');
    assert.equal(capturedVerifyHeaders['x-metat5-key-id'], serviceKeyId);
    assert.match(capturedVerifyHeaders['x-metat5-signature'], S2S_SIGNATURE_PATTERN);
    assert.equal(capturedVerifyHeaders['x-tradederiv-signature'], undefined);
    assert.equal(capturedVerifyHeaders['x-metat5-service-key-id'], undefined);
    const loginJson = (await loginRes.json()) as any;
    assert.equal(loginJson.user.id, userA.id); // reused existing TradeDeriv user, zero duplicate

    // Connect bad client without HMAC -> rejected 401
    await new Promise<void>((resolve) => {
      const bad = new WebSocket(`ws://127.0.0.1:${brokerWsPort}/ws/metat5`);
      bad.on('error', () => resolve());
      bad.on('unexpected-response', () => resolve());
    });
    assert.equal(rejectedInvalidUpgrade, true);

    // Connect browser WS clients A and B
    const receivedA: any[] = [];
    const receivedB: any[] = [];
    clientSocketA = new WebSocket(`ws://127.0.0.1:${appPort}/ws?token=${encodeURIComponent(sessionA)}`);
    clientSocketB = new WebSocket(`ws://127.0.0.1:${appPort}/ws?token=${encodeURIComponent(sessionB)}`);
    clientSocketA.on('message', (d) => receivedA.push(JSON.parse(d.toString())));
    clientSocketB.on('message', (d) => receivedB.push(JSON.parse(d.toString())));
    await Promise.all([
      new Promise<void>((res) => clientSocketA!.once('open', () => res())),
      new Promise<void>((res) => clientSocketB!.once('open', () => res())),
    ]);

    // Connect authenticated tradeDerivWsClient to mock /ws/metat5 via short-lived stream JWT first frame
    // Note: mockBrokerWss above checks upgrade headers; for Test 39 we also verify via direct handleRawMessage
    // and Test 40 runs the full end-to-end stream JWT first-frame WebSocket handshake.
    const started = tradeDerivWsClient.ensureUserStream({
      externalUserId: extUserA,
      initialToken: 'short-lived-hs256-stream-jwt-token-test-39',
      expiresIn: 300,
      urlOverride: undefined as never,
      wsUrl: `ws://127.0.0.1:${brokerWsPort}/ws/metat5`,
      allowInsecureLocal: true,
    } as any);
    assert.equal(started, true);
    assert.equal(tradeDerivWsClient.getStatus().authProtocol, 'stream_jwt_first_frame');

    // Verify event processing, duplicate suppression, cross-account/unlinked rejection & user isolation
    const r1 = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'account:update',
        eventId: 'evt-td-001',
        seq: 42,
        externalUserId: extUserA,
        account: { allocatedBalance: 3456.78, equity: 3456.78, freeMargin: 3456.78 },
      }),
      extUserA
    );
    assert.equal(r1.accepted, true);
    const rDup = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'account:update',
        eventId: 'evt-td-001',
        seq: 42,
        externalUserId: extUserA,
        account: { allocatedBalance: 9999.99 },
      }),
      extUserA
    );
    assert.equal(rDup.reason, 'duplicate_ignored');
    const rCross = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'account:update',
        eventId: 'evt-td-cross',
        seq: 43,
        externalUserId: 'unknown-external-user-999',
        account: { allocatedBalance: 500 },
      }),
      extUserA
    );
    assert.equal(rCross.accepted, false);
    assert.equal(rCross.reason, 'cross_account_event_rejected');

    await new Promise((r) => setTimeout(r, 100));

    const updatedAccA = await store.getAccountById(accA.id);
    assert.equal(updatedAccA?.balance, 3456.78);
    assert.ok(
      receivedA.some((m) => m.type === 'trade:update' && m.source === 'trade_deriv_ws' && m.accountId === accA.id)
    );
    assert.equal(
      receivedB.some((m) => m.type === 'trade:update' && m.accountId === accA.id),
      false
    );
    const wsStatus = tradeDerivWsClient.getStatus();
    assert.equal(wsStatus.lastEventSeq, 42);
    assert.ok(wsStatus.rejectedEventsCount >= 1);
  } finally {
    tradeDerivWsClient.stop();
    clientSocketA?.terminate();
    clientSocketB?.terminate();
    mockBrokerWss.close();
    wsHub.close();
    globalThis.fetch = originalFetch;
    server.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('40. TradeDeriv v2 authoritative contract: v1= HMAC headers, stream JWT verification, 4001/4003, resync & session survival', async () => {
  const saved = {
    TRADEDERIV_BASE_URL: process.env.TRADEDERIV_BASE_URL,
    TRADEDERIV_WS_URL: process.env.TRADEDERIV_WS_URL,
    TRADEDERIV_AUTH_LOGIN_PATH: process.env.TRADEDERIV_AUTH_LOGIN_PATH,
    TRADEDERIV_STREAM_TOKEN_PATH: process.env.TRADEDERIV_STREAM_TOKEN_PATH,
    METAT5_HMAC_SECRET: process.env.METAT5_HMAC_SECRET,
    METAT5_SERVICE_KEY_ID: process.env.METAT5_SERVICE_KEY_ID,
    TRADE_DERIV_S2S_SECRET: process.env.TRADE_DERIV_S2S_SECRET,
  };

  const hmacSecret = 'audit-canonical-hmac-secret-32chars!';
  const s2sSecret = 'audit-distinct-s2s-secret-32chars!!';
  const keyId = 'metat5-audit-key-1';

  process.env.TRADEDERIV_BASE_URL = 'https://app.dqianalyser.site';
  process.env.METAT5_HMAC_SECRET = hmacSecret;
  process.env.METAT5_SERVICE_KEY_ID = keyId;
  process.env.TRADE_DERIV_S2S_SECRET = s2sSecret;
  delete process.env.TRADEDERIV_AUTH_LOGIN_PATH;
  delete process.env.TRADEDERIV_STREAM_TOKEN_PATH;

  // Helper strictly for test mock issuer simulating TradeDeriv's stream JWT signer
  const mintMockTradeDerivStreamJwt = (claims: Record<string, unknown>, secret = hmacSecret) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const key = deriveTradeDerivStreamKey(secret);
    const sig = crypto.createHmac('sha256', key).update(`${header}.${body}`, 'utf8').digest('base64url');
    return `${header}.${body}.${sig}`;
  };

  // 1. Direct login mapper handles exact TradeDeriv v2 schema WITHOUT assuming cfdAccountId exists
  const mappedRes = mapTradeDerivLoginResponse({
    ok: true,
    user: {
      userId: 'td-uid-777',
      email: 'AuditTrader@Example.com',
      fullName: 'Audit Trader',
      country: 'US',
      status: 'active',
      emailVerified: true,
    },
    accounts: [
      { accountNumber: '9001122', currency: 'usd', leverage: 200, balance: 1500.5, isVirtual: false },
    ],
    primaryAccount: { accountNumber: '9001122', currency: 'USD', leverage: 200, balance: 1500.5, isVirtual: false },
    stream: {
      token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZC11aWQtNzc3In0.sig',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      expiresInSeconds: 300,
    },
  });
  assert.equal(mappedRes.ok, true);
  if (mappedRes.ok) {
    assert.equal(mappedRes.data.externalUserId, 'td-uid-777');
    assert.equal(mappedRes.data.email, 'audittrader@example.com');
    assert.equal(mappedRes.data.country, 'US');
    assert.equal(mappedRes.data.emailVerified, true);
    assert.equal(mappedRes.data.cfdAccountId, undefined); // never fabricated when omitted
    assert.equal(mappedRes.data.accountNumber, '9001122');
    assert.equal(mappedRes.data.accountRef, '9001122');
    assert.equal(mappedRes.data.allocatedBalance, 1500.5);
    assert.equal(mappedRes.data.stream?.expiresInSeconds, 300);
  }

  // 2. Canonical v1= HMAC signature & raw-body SHA-256 verification + strict rejection of competing headers
  const goodTs = String(Math.floor(Date.now() / 1000));
  const goodNonce = crypto.randomBytes(18).toString('base64url');
  const rawBody = '{"ok":true}';
  const expectedPathWithQuery = '/api/trade-deriv//allocations?z=1&a=two%20words';
  const expectedCanonical = `POST\n${expectedPathWithQuery}\n${goodTs}\n${goodNonce}\n${hashRawBodySha256(rawBody)}`;
  assert.equal(
    buildTradeDerivCanonicalString({
      timestamp: goodTs,
      nonce: goodNonce,
      method: 'post',
      path: expectedPathWithQuery,
      rawBody,
    }),
    expectedCanonical
  );
  const goodSig = signTradeDerivS2SPayload({
    secret: hmacSecret,
    timestamp: goodTs,
    nonce: goodNonce,
    method: 'POST',
    path: expectedPathWithQuery,
    rawBody,
  });
  assert.match(goodSig, S2S_SIGNATURE_PATTERN);
  assert.equal(
    goodSig,
    `v1=${crypto.createHmac('sha256', hmacSecret).update(expectedCanonical, 'utf8').digest('hex')}`
  );

  // Accepts ONLY X-MetaT5-* headers; rejects legacy X-TradeDeriv-* and X-MetaT5-Service-Key-Id
  assert.equal(
    extractCanonicalHmacHeaders({
      'x-metat5-key-id': keyId,
      'x-metat5-timestamp': goodTs,
      'x-metat5-nonce': goodNonce,
      'x-metat5-signature': goodSig,
    }).ok,
    true
  );
  assert.equal(
    extractCanonicalHmacHeaders({
      'x-tradederiv-key-id': keyId,
      'x-tradederiv-timestamp': goodTs,
      'x-tradederiv-nonce': goodNonce,
      'x-tradederiv-signature': goodSig,
    }).ok,
    false
  );
  assert.equal(
    extractCanonicalHmacHeaders({
      'x-metat5-key-id': keyId,
      'x-metat5-service-key-id': keyId,
      'x-metat5-timestamp': goodTs,
      'x-metat5-nonce': goodNonce,
      'x-metat5-signature': goodSig,
    }).ok,
    false
  );

  // 3. Stream JWT verification: accepts valid derived-key JWT, rejects expired, forged, wrong scope, cross-account
  const nowSec = Math.floor(Date.now() / 1000);
  const validStreamJwt = mintMockTradeDerivStreamJwt({
    iss: STREAM_JWT_ISSUER,
    aud: STREAM_JWT_AUDIENCE,
    scope: STREAM_JWT_SCOPE,
    sub: 'td-owner-1',
    accountRef: '9007777',
    iat: nowSec,
    exp: nowSec + 300,
  });
  assert.equal(
    verifyTradeDerivStreamJwt(validStreamJwt, hmacSecret, {
      externalUserId: 'td-owner-1',
      accountRef: '9007777',
      nowSec,
    }).valid,
    true
  );
  // Expired
  const expiredJwt = mintMockTradeDerivStreamJwt({
    iss: STREAM_JWT_ISSUER,
    aud: STREAM_JWT_AUDIENCE,
    scope: STREAM_JWT_SCOPE,
    sub: 'td-owner-1',
    iat: nowSec - 400,
    exp: nowSec - 100,
  });
  assert.equal(verifyTradeDerivStreamJwt(expiredJwt, hmacSecret, { nowSec }).valid, false);
  // Forged key
  const forgedJwt = mintMockTradeDerivStreamJwt(
    {
      iss: STREAM_JWT_ISSUER,
      aud: STREAM_JWT_AUDIENCE,
      scope: STREAM_JWT_SCOPE,
      sub: 'td-owner-1',
      iat: nowSec,
      exp: nowSec + 300,
    },
    'wrong-hmac-secret-forged-token-12345'
  );
  assert.equal(verifyTradeDerivStreamJwt(forgedJwt, hmacSecret, { nowSec }).valid, false);
  // Wrong scope
  const badScopeJwt = mintMockTradeDerivStreamJwt({
    iss: STREAM_JWT_ISSUER,
    aud: STREAM_JWT_AUDIENCE,
    scope: 'other_scope',
    sub: 'td-owner-1',
    iat: nowSec,
    exp: nowSec + 300,
  });
  const badScopeRes = verifyTradeDerivStreamJwt(badScopeJwt, hmacSecret, { nowSec });
  assert.equal(badScopeRes.valid, false);
  if (!badScopeRes.valid) assert.equal(badScopeRes.code, 4003);
  // Account ownership violation
  const ownershipRes = verifyTradeDerivStreamJwt(validStreamJwt, hmacSecret, {
    externalUserId: 'td-other-user',
    accountRef: '9007777',
    nowSec,
  });
  assert.equal(ownershipRes.valid, false);
  if (!ownershipRes.valid) assert.equal(ownershipRes.code, 4003);

  // 4. End-to-end: login, stream/token issuance, first-frame auth { type, token, sinceSeq }, resync & session survival
  const app = createApp();
  const server = app.listen(0);
  const appPort = (server.address() as { port: number }).port;
  const appBase = `http://127.0.0.1:${appPort}`;

  const originalFetch = globalThis.fetch;
  let capturedVerifyHeaders: Record<string, string> = {};
  let capturedVerifyBody: Record<string, any> = {};
  let capturedStreamTokenHeaders: Record<string, string> = {};
  let streamTokenRequests = 0;

  const extId = `td-audit-${crypto.randomBytes(4).toString('hex')}`;
  const auditEmail = `${extId}@dqianalyser.test`;
  const linkedUser = await store.createUser({
    email: auditEmail,
    fullName: 'Stream Audit Trader',
    passwordHash: 'unusable-federated-hash',
    roleName: 'trader',
    status: 'active',
    authProvider: 'trade_deriv_oidc',
    externalUserId: extId,
    externalEmail: auditEmail,
  });
  const linkedAccount = await store.ensureTradeDerivCfdAccountForUser({
    userId: linkedUser.id,
    externalUserId: extId,
    displayName: linkedUser.fullName,
    currency: 'USD',
  });

  const liveStreamToken = mintMockTradeDerivStreamJwt({
    iss: STREAM_JWT_ISSUER,
    aud: STREAM_JWT_AUDIENCE,
    scope: STREAM_JWT_SCOPE,
    sub: extId,
    accountRef: linkedAccount.account.accountNumber,
    iat: nowSec,
    exp: nowSec + 300,
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://app.dqianalyser.site/')) {
      const parsed = new URL(urlStr);
      const hdrs: Record<string, string> = {};
      for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
        hdrs[k.toLowerCase()] = String(v);
      }
      if (parsed.pathname === '/api/integrations/metat5/auth/verify-credentials') {
        capturedVerifyHeaders = hdrs;
        capturedVerifyBody = init?.body ? JSON.parse(String(init.body)) : {};
        return new Response(
          JSON.stringify({
            ok: true,
            user: {
              userId: extId,
              email: auditEmail,
              fullName: 'Stream Audit Trader',
              status: 'active',
              emailVerified: true,
            },
            accounts: [{ accountNumber: linkedAccount.account.accountNumber, currency: 'USD', leverage: 100, balance: 750 }],
            primaryAccount: { accountNumber: linkedAccount.account.accountNumber, currency: 'USD', leverage: 100, balance: 750 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (parsed.pathname === '/api/integrations/metat5/stream/token') {
        streamTokenRequests += 1;
        capturedStreamTokenHeaders = hdrs;
        return new Response(
          JSON.stringify({
            token: liveStreamToken,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
            expiresInSeconds: 300,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (parsed.pathname.startsWith('/api/integrations/metat5/accounts/by-user/')) {
        return new Response(
          JSON.stringify({
            account: { externalUserId: extId, currency: 'USD', allocatedBalance: 750, equity: 750, freeMargin: 750 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  let capturedUpgradeUrl = '';
  const capturedAuthFrames: any[] = [];
  const streamWss = new WebSocketServer({ port: 0, path: '/ws/metat5' });
  await new Promise<void>((resolve) => streamWss.once('listening', () => resolve()));
  const streamPort = (streamWss.address() as { port: number }).port;

  try {
    // /api/trade-deriv/status exposes exact TradeDeriv v2 spec
    const statusRes = await originalFetch(`${appBase}/api/trade-deriv/status`);
    const statusJson = (await statusRes.json()) as any;
    assert.equal(statusJson.wsAuthProtocol, 'stream_jwt_first_frame');
    assert.equal(statusJson.streamTokenPath, '/api/integrations/metat5/stream/token');
    assert.equal(statusJson.hmacHeaderSpec.signatureFormat, 'v1=<lowercase-hex-hmac-sha256>');
    assert.deepEqual(statusJson.hmacHeaderSpec.headers, [
      'X-MetaT5-Key-Id',
      'X-MetaT5-Timestamp',
      'X-MetaT5-Nonce',
      'X-MetaT5-Signature',
    ]);

    // Inbound S2S route accepts exact X-MetaT5-* v1= signature
    const tsIn = String(Math.floor(Date.now() / 1000));
    const nonceIn = crypto.randomBytes(18).toString('base64url');
    const pathIn = `/api/trade-deriv/accounts/${encodeURIComponent(extId)}`;
    const sigIn = signTradeDerivS2SPayload({
      secret: hmacSecret,
      timestamp: tsIn,
      nonce: nonceIn,
      method: 'GET',
      path: pathIn,
      rawBody: '',
    });
    const acctRes = await originalFetch(`${appBase}${pathIn}`, {
      headers: {
        'X-MetaT5-Key-Id': keyId,
        'X-MetaT5-Timestamp': tsIn,
        'X-MetaT5-Nonce': nonceIn,
        'X-MetaT5-Signature': sigIn,
      },
    });
    assert.equal(acctRes.status, 200);

    // Direct login sends exact request body, emits ONLY X-MetaT5-* headers, never exposes stream JWT
    const loginRes = await originalFetch(`${appBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: auditEmail, password: 'BrokerPassword!2026', isVirtual: false }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') || '';
    const sessionCookie = setCookie.split(';')[0];
    const loginJson = (await loginRes.json()) as any;
    assert.equal(loginJson.user.id, linkedUser.id);
    assert.equal(loginJson.stream, undefined);
    assert.equal(capturedVerifyBody.isVirtual, false);
    assert.equal(capturedVerifyHeaders['x-metat5-key-id'], keyId);
    assert.match(capturedVerifyHeaders['x-metat5-signature'], S2S_SIGNATURE_PATTERN);
    assert.equal(capturedVerifyHeaders['x-tradederiv-signature'], undefined);
    assert.equal(capturedVerifyHeaders['x-metat5-service-key-id'], undefined);

    // First-frame WS handshake: zero query params, exact { type: 'auth', token, sinceSeq }
    const connPromise = new Promise<WebSocket>((resolve) => {
      streamWss.once('connection', (sock, req) => {
        capturedUpgradeUrl = req.url || '';
        sock.on('message', (d) => {
          const msg = JSON.parse(d.toString());
          if (msg.type === 'auth') {
            capturedAuthFrames.push(msg);
            sock.send(JSON.stringify({ type: 'auth_ok' }));
          }
        });
        resolve(sock);
      });
    });

    const ok = tradeDerivWsClient.ensureUserStream({
      externalUserId: extId,
      accountRef: linkedAccount.account.accountNumber,
      accountNumber: linkedAccount.account.accountNumber,
      wsUrl: `ws://127.0.0.1:${streamPort}/ws/metat5`,
      allowInsecureLocal: true,
    });
    assert.equal(ok, true);
    const sock = await connPromise;
    await new Promise((r) => setTimeout(r, 150));

    assert.equal(streamTokenRequests, 1);
    assert.equal(capturedStreamTokenHeaders['x-metat5-key-id'], keyId);
    assert.match(capturedStreamTokenHeaders['x-metat5-signature'], S2S_SIGNATURE_PATTERN);
    assert.equal(capturedUpgradeUrl, '/ws/metat5');
    assert.equal(capturedAuthFrames[0]?.type, 'auth');
    assert.equal(capturedAuthFrames[0]?.token, liveStreamToken);
    assert.equal(capturedAuthFrames[0]?.sinceSeq, 0);
    assert.equal(tradeDerivWsClient.getStatus().authenticatedUserStreams, 1);

    // Event seq 100 updates linked balance
    sock.send(
      JSON.stringify({
        type: 'account:update',
        eventId: 'evt-audit-100',
        seq: 100,
        externalUserId: extId,
        account: { allocatedBalance: 888.88, equity: 888.88, freeMargin: 888.88 },
      })
    );
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(tradeDerivWsClient.getStatus().lastEventSeq, 100);
    const updatedAcct = await store.getAccountById(linkedAccount.account.id);
    assert.equal(updatedAcct?.balance, 888.88);

    // Close code 4003 (forbidden / ownership violation) halts reconnect loop cleanly
    sock.close(4003, 'forbidden');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(tradeDerivWsClient.getStatus().activeUserStreams, 0);
    assert.ok(String(tradeDerivWsClient.getStatus().lastError || '').includes('4003'));

    // Customer login session cookie survives WS outage & page reload hydration
    const sessionRes = await originalFetch(`${appBase}/api/auth/sso/session`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(sessionRes.status, 200);
    const sessionJson = (await sessionRes.json()) as any;
    assert.equal(sessionJson.authenticated, true);
    assert.equal(sessionJson.user.id, linkedUser.id);
  } finally {
    tradeDerivWsClient.stop();
    streamWss.close();
    globalThis.fetch = originalFetch;
    server.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('41. TradeDeriv v2 final compatibility: METHOD-first canonical signing, exact query & raw body hash, canonical headers & production vs preview cookies', async () => {
  const saved = {
    TRADEDERIV_BASE_URL: process.env.TRADEDERIV_BASE_URL,
    METAT5_HMAC_SECRET: process.env.METAT5_HMAC_SECRET,
    METAT5_SERVICE_KEY_ID: process.env.METAT5_SERVICE_KEY_ID,
    METAT5_SSO_SHARED_SECRET: process.env.METAT5_SSO_SHARED_SECRET,
    METAT5_URL: process.env.METAT5_URL,
    APP_URL: process.env.APP_URL,
    NODE_ENV: process.env.NODE_ENV,
  };

  const hmacSecret = 'final-compat-hmac-secret-minimum-32chars!';
  const keyId = 'metat5-compat-key';
  process.env.TRADEDERIV_BASE_URL = 'https://app.dqianalyser.site';
  process.env.METAT5_HMAC_SECRET = hmacSecret;
  process.env.METAT5_SERVICE_KEY_ID = keyId;
  delete process.env.METAT5_SSO_SHARED_SECRET;
  delete process.env.METAT5_URL;
  delete process.env.APP_URL;

  const originalFetch = globalThis.fetch;
  const app = createApp();
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1–4. Canonical signing string: METHOD first, exact query order/encoding, exact raw body SHA-256, independent HMAC check
    const ts = '1767180000';
    const nonce = 'Nonce_Check-1234567890';
    const pathWithQuery = '/api/integrations/metat5/candles?symbol=EUR%2FUSD&timeframe=M5&z=last&a=first';
    const nonCanonicalRawBody = '{ "b": 2,  "a": "hello world" }';
    const reconstructedJson = JSON.stringify(JSON.parse(nonCanonicalRawBody));
    assert.notEqual(nonCanonicalRawBody, reconstructedJson);

    const actualCanonical = buildTradeDerivCanonicalString({
      timestamp: ts,
      nonce,
      method: 'post',
      path: pathWithQuery,
      rawBody: nonCanonicalRawBody,
    });
    const independentBodyHash = crypto.createHash('sha256').update(nonCanonicalRawBody, 'utf8').digest('hex');
    const independentCanonical = `POST\n${pathWithQuery}\n${ts}\n${nonce}\n${independentBodyHash}`;
    assert.equal(actualCanonical, independentCanonical);
    assert.equal(actualCanonical.startsWith('POST\n'), true);

    const actualSig = signTradeDerivS2SPayload({
      secret: hmacSecret,
      timestamp: ts,
      nonce,
      method: 'POST',
      path: pathWithQuery,
      rawBody: nonCanonicalRawBody,
    });
    const independentSig = `v1=${crypto.createHmac('sha256', hmacSecret).update(independentCanonical, 'utf8').digest('hex')}`;
    assert.equal(actualSig, independentSig);

    // Changing raw whitespace changes the signature (proves raw body is hashed, never reconstructed JSON)
    const reconstructedSig = signTradeDerivS2SPayload({
      secret: hmacSecret,
      timestamp: ts,
      nonce,
      method: 'POST',
      path: pathWithQuery,
      rawBody: reconstructedJson,
    });
    assert.notEqual(actualSig, reconstructedSig);

    // 5. Outbound request via tradeDerivClient sends exact 4 X-MetaT5-* headers and signs exact transmitted URL with query
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedRawBody = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      capturedRawBody = typeof init?.body === 'string' ? init.body : '';
      capturedHeaders = {};
      if (init?.headers && typeof init.headers === 'object') {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          capturedHeaders[k.toLowerCase()] = String(v);
        }
      }
      return new Response(JSON.stringify({ ok: true, events: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const eventsRes = await tradeDerivClient.fetchEventsSince('acct-99', 42, 50);
    assert.equal(eventsRes.ok, true);
    const parsedOut = new URL(capturedUrl);
    const transmittedPathWithQuery = `${parsedOut.pathname}${parsedOut.search}`;
    assert.ok(transmittedPathWithQuery.includes('sinceSeq=42'));
    assert.ok(transmittedPathWithQuery.includes('limit=50'));

    const expectedOutboundCanonical = `GET\n${transmittedPathWithQuery}\n${capturedHeaders['x-metat5-timestamp']}\n${capturedHeaders['x-metat5-nonce']}\n${crypto.createHash('sha256').update(capturedRawBody, 'utf8').digest('hex')}`;
    const expectedOutboundSig = `v1=${crypto.createHmac('sha256', hmacSecret).update(expectedOutboundCanonical, 'utf8').digest('hex')}`;
    assert.equal(capturedHeaders['x-metat5-key-id'], keyId);
    assert.equal(capturedHeaders['x-metat5-signature'], expectedOutboundSig);
    assert.equal(capturedHeaders['x-tradederiv-signature'], undefined);
    assert.equal(capturedHeaders['x-tradederiv-key-id'], undefined);
    assert.equal(capturedHeaders['x-tradederiv-timestamp'], undefined);
    assert.equal(capturedHeaders['x-tradederiv-nonce'], undefined);
    assert.equal(capturedHeaders['x-metat5-service-key-id'], undefined);

    // SSO ticket creation strictly fails closed when METAT5_SSO_SHARED_SECRET is unset (no fallback to METAT5_HMAC_SECRET)
    const missingSsoTicket = await tradeDerivClient.createSsoTicket({ externalUserId: 'td-1' });
    assert.equal(missingSsoTicket.ok, false);
    assert.equal(missingSsoTicket.configured, false);

    // Restore fetch & unset broker env for local Express cookie issuance/clear checks
    globalThis.fetch = originalFetch;
    delete process.env.TRADEDERIV_BASE_URL;
    delete process.env.METAT5_HMAC_SECRET;

    // 6. First-party production HTTPS cookie uses HttpOnly; Secure; SameSite=Lax (no None/Partitioned)
    const prodEmail = `prod-cookie-${crypto.randomBytes(4).toString('hex')}@test.local`;
    const prodReg = await originalFetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'metat5.onrender.com',
      },
      body: JSON.stringify({ email: prodEmail, fullName: 'Prod Cookie User', password: 'Password123!' }),
    });
    assert.equal(prodReg.status, 201);
    const prodSetCookie = prodReg.headers.get('set-cookie') || '';
    assert.ok(prodSetCookie.includes('oauth_session='));
    assert.ok(prodSetCookie.includes('HttpOnly'));
    assert.ok(prodSetCookie.includes('Secure'));
    assert.ok(prodSetCookie.includes('SameSite=Lax'));
    assert.equal(prodSetCookie.includes('SameSite=None'), false);
    assert.equal(prodSetCookie.includes('Partitioned'), false);
    const prodToken = ((await prodReg.json()) as any).token as string;
    const prodCookiePair = prodSetCookie.split(';')[0];

    // 7. AI Studio preview iframe HTTPS cookie uses HttpOnly; Secure; SameSite=None; Partitioned
    const previewLogin = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'ais-dev-jmauiioe5oahp5dqu2behn-174686036045.europe-west2.run.app',
      },
      body: JSON.stringify({ email: prodEmail, password: 'Password123!' }),
    });
    assert.equal(previewLogin.status, 200);
    const previewSetCookie = previewLogin.headers.get('set-cookie') || '';
    assert.ok(previewSetCookie.includes('oauth_session='));
    assert.ok(previewSetCookie.includes('HttpOnly'));
    assert.ok(previewSetCookie.includes('Secure'));
    assert.ok(previewSetCookie.includes('SameSite=None'));
    assert.ok(previewSetCookie.includes('Partitioned'));
    const previewCookiePair = previewSetCookie.split(';')[0];

    // 8. Logout clears both secure cookie variants (SameSite=Lax and SameSite=None; Partitioned) with Max-Age=0
    const logoutRes = await originalFetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${prodToken}`,
        Cookie: prodCookiePair,
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'metat5.onrender.com',
      },
    });
    assert.equal(logoutRes.status, 200);
    const clearedCookies = logoutRes.headers.getSetCookie();
    assert.ok(clearedCookies.some((c) => c.includes('oauth_session=;') && c.includes('Max-Age=0') && c.includes('SameSite=Lax')));
    assert.ok(
      clearedCookies.some(
        (c) =>
          c.includes('oauth_session=;') &&
          c.includes('Max-Age=0') &&
          c.includes('SameSite=None') &&
          c.includes('Partitioned')
      )
    );

    const ssoLogoutRes = await originalFetch(`${baseUrl}/api/auth/sso/logout`, {
      method: 'POST',
      headers: {
        Origin: `http://127.0.0.1:${port}`,
        Cookie: previewCookiePair,
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'ais-dev-jmauiioe5oahp5dqu2behn-174686036045.europe-west2.run.app',
      },
    });
    assert.equal(ssoLogoutRes.status, 200);
    const ssoCleared = ssoLogoutRes.headers.getSetCookie();
    assert.ok(ssoCleared.some((c) => c.includes('oauth_session=;') && c.includes('Max-Age=0') && c.includes('SameSite=None') && c.includes('Partitioned')));
    assert.ok(ssoCleared.some((c) => c.includes('oauth_session=;') && c.includes('Max-Age=0') && c.includes('SameSite=Lax')));
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

