import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import { validateMetat5AccountRef } from './tradeDerivClient.ts';
import type {
  AccountClassification,
  AdminSettingsRecord,
  ApplicationSettingRecord,
  AuditLogRecord,
  BrokerProviderRecord,
  BrokerServerRecord,
  BuiltInStrategyEngine,
  EaAssignmentRecord,
  EaAuthorizationRecord,
  EaConfigurationRecord,
  EaDeploymentRecord,
  EaExecutionLogRecord,
  EaInstanceRecord,
  EaRegistryRecord,
  EaStrategyRecord,
  EaStrategyVersionRecord,
  EaTerminalHeartbeatRecord,
  EaTradeEventRecord,
  JournalLogRecord,
  LoginActivityRecord,
  NotificationRecord,
  OrderRecord,
  PaginationMeta,
  PaperLedgerEventType,
  PaperLedgerRecord,
  PositionRecord,
  ReconciliationRunRecord,
  RiskSettingsRecord,
  RoleRecord,
  SessionRecord,
  SsoConsumedTicketRecord,
  StrategyAlertRecord,
  StrategyClassification,
  StrategyEvaluationRecord,
  TradeDerivCfdLinkRecord,
  TradingAccountRecord,
  TradingHistoryRecord,
  UserRecord,
  UserStatus,
  WalletTransferRecord,
  WorkerCommandRecord,
  WorkerInstanceRecord,
  XmtRuntimeState,
  XmtStrategyType,
} from '../../db/schema.ts';
import { getNeonPool, isNeonConfigured } from '../../db/neon.ts';
import { getKnownBrokers, getKnownServers } from '../brokers/catalog.ts';
import { generateId } from './crypto.ts';
import { XMT_SCALPER_META } from './eaBinary.ts';

export class AccountOwnershipMismatchError extends Error {
  readonly status = 403;
  readonly code = 'ACCOUNT_OWNERSHIP_MISMATCH';
  constructor(message = 'Account ownership mismatch: this account belongs to a different user.') {
    super(message);
    this.name = 'AccountOwnershipMismatchError';
  }
}

interface StoreState {
  roles: RoleRecord[];
  permissions: Array<{ code: string; description: string }>;
  users: UserRecord[];
  sessions: SessionRecord[];
  loginActivity: LoginActivityRecord[];
  brokers: BrokerProviderRecord[];
  servers: BrokerServerRecord[];
  accounts: TradingAccountRecord[];
  orders: OrderRecord[];
  positions: PositionRecord[];
  history: TradingHistoryRecord[];
  paperLedger: PaperLedgerRecord[];
  ssoConsumedTickets: SsoConsumedTicketRecord[];
  tradeDerivCfdLinks: TradeDerivCfdLinkRecord[];
  walletTransfers: WalletTransferRecord[];
  reconciliationRuns: ReconciliationRunRecord[];
  adminSettings: AdminSettingsRecord;
  appSettings: ApplicationSettingRecord[];
  auditLogs: AuditLogRecord[];
  notifications: NotificationRecord[];
  journalLogs: JournalLogRecord[];
  eaRegistry: EaRegistryRecord[];
  workerInstances: WorkerInstanceRecord[];
  eaAssignments: EaAssignmentRecord[];
  eaConfigurations: EaConfigurationRecord[];
  riskSettings: RiskSettingsRecord[];
  eaDeployments: EaDeploymentRecord[];
  eaExecutionLogs: EaExecutionLogRecord[];
  workerCommands: WorkerCommandRecord[];
  eaStrategies: EaStrategyRecord[];
  eaStrategyVersions: EaStrategyVersionRecord[];
  eaInstances: EaInstanceRecord[];
  eaAuthorizations: EaAuthorizationRecord[];
  eaTradeEvents: EaTradeEventRecord[];
  eaTerminalHeartbeats: EaTerminalHeartbeatRecord[];
  strategyEvaluations: StrategyEvaluationRecord[];
  strategyAlerts: StrategyAlertRecord[];
}

const DEFAULT_WATCHLIST = [
  'Volatility 75 Index',
  'Volatility 100 Index',
  'Volatility 10 Index',
  'Volatility 25 Index',
  'Volatility 50 Index',
  'Volatility 75 (1s) Index',
  'Volatility 100 (1s) Index',
  'Volatility 10 (1s) Index',
  'Volatility 25 (1s) Index',
  'Volatility 50 (1s) Index',
  'Step Index',
  'Boom 1000 Index',
  'Crash 1000 Index',
  'Boom 500 Index',
  'Crash 500 Index',
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'XAUUSD',
];

function createInitialState(): StoreState {
  const now = new Date().toISOString();
  return {
    roles: [
      {
        id: '10000000-0000-0000-0000-000000000001',
        name: 'trader',
        description: 'Standard trading terminal user',
        permissions: ['trade:execute', 'account:connect'],
        isSystem: true,
        createdAt: now,
      },
      {
        id: '10000000-0000-0000-0000-000000000002',
        name: 'support_admin',
        description: 'Read-only monitoring and support operator',
        permissions: ['admin:users:read', 'admin:accounts:read', 'admin:audit:read'],
        isSystem: true,
        createdAt: now,
      },
      {
        id: '10000000-0000-0000-0000-000000000003',
        name: 'super_admin',
        description: 'Full platform administrator with CRUD and visibility control',
        permissions: [
          'trade:execute',
          'account:connect',
          'admin:users:read',
          'admin:users:write',
          'admin:accounts:read',
          'admin:accounts:write',
          'admin:trading:manage',
          'admin:settings:write',
          'admin:audit:read',
          'admin:ea:read',
          'admin:ea:manage',
        ],
        isSystem: true,
        createdAt: now,
      },
    ],
    permissions: [
      { code: 'trade:execute', description: 'Place and modify orders and positions' },
      { code: 'account:connect', description: 'Connect and switch trading accounts' },
      { code: 'admin:users:read', description: 'View all platform users and sessions' },
      { code: 'admin:users:write', description: 'Create, edit, suspend, and delete users' },
      { code: 'admin:accounts:read', description: 'Inspect all trading accounts and true types' },
      { code: 'admin:accounts:write', description: 'Manage and override trading accounts' },
      { code: 'admin:trading:manage', description: 'Monitor and intervene in orders and positions' },
      { code: 'admin:settings:write', description: 'Configure global application and visibility settings' },
      { code: 'admin:audit:read', description: 'Read and export audit logs' },
      { code: 'admin:ea:read', description: 'View EA registry, assignments, deployments, and logs' },
      { code: 'admin:ea:manage', description: 'Assign, configure, activate, pause, and stop EAs' },
    ],
    users: [],
    sessions: [],
    loginActivity: [],
    brokers: getKnownBrokers(now),
    servers: getKnownServers(),
    accounts: [],
    orders: [],
    positions: [],
    history: [],
    paperLedger: [],
    ssoConsumedTickets: [],
    tradeDerivCfdLinks: [],
    walletTransfers: [],
    reconciliationRuns: [],
    adminSettings: {
      accountClassificationVisibility: 'hide_classification',
      allowNewRegistrations: true,
      require2faForAdmins: false,
      maintenanceMode: false,
      maxAccountsPerUser: 10,
      updatedBy: null,
      updatedAt: now,
    },
    appSettings: [
      {
        key: 'default_leverage',
        value: 100,
        description: 'Default leverage for new live-feed paper accounts',
        updatedBy: null,
        updatedAt: now,
      },
      {
        key: 'default_lot_size',
        value: 0.1,
        description: 'Default order volume in lots',
        updatedBy: null,
        updatedAt: now,
      },
      {
        key: 'max_order_volume',
        value: 100,
        description: 'Maximum lot size per single order',
        updatedBy: null,
        updatedAt: now,
      },
      {
        key: 'market_feed_provider',
        value: 'deriv_ws_live',
        description: 'Primary live market price feed source',
        updatedBy: null,
        updatedAt: now,
      },
      {
        key: 'default_virtual_capital',
        value: 10000,
        description: 'Default starting virtual USD capital for independent paper-trading accounts',
        updatedBy: null,
        updatedAt: now,
      },
      {
        key: 'paper_stop_out_level_pct',
        value: 50,
        description: 'Margin level percentage threshold for automatic virtual paper-trading stop-out',
        updatedBy: null,
        updatedAt: now,
      },
      {
        key: 'paper_commission_per_lot_usd',
        value: 3.5,
        description: 'Commission per standard lot in USD for simulated paper-trading orders',
        updatedBy: null,
        updatedAt: now,
      },
      {
        key: 'broker_authority',
        value: 'trade_deriv',
        description: 'TRADE DERIV is the authoritative broker, account provider, and source of CFD funds',
        updatedBy: null,
        updatedAt: now,
      },
      {
        key: 'official_deriv_account_access_enabled',
        value: false,
        description: 'Official Deriv OAuth, tokens, balances, and trade execution are strictly disabled',
        updatedBy: null,
        updatedAt: now,
      },
      {
        key: 'auto_grant_default_capital',
        value: false,
        description: 'Never auto-credit fabricated $10,000 demo balances to TRADE DERIV accounts',
        updatedBy: null,
        updatedAt: now,
      },
    ],
    auditLogs: [],
    notifications: [],
    journalLogs: [],
    eaRegistry: [
      {
        id: '40000000-0000-0000-0000-000000000001',
        code: XMT_SCALPER_META.code,
        name: XMT_SCALPER_META.name,
        version: XMT_SCALPER_META.version,
        platform: 'mt4',
        binaryFormat: 'ex4',
        binaryFilename: XMT_SCALPER_META.binaryFilename,
        assetPath: XMT_SCALPER_META.assetRelativePath,
        sha256: XMT_SCALPER_META.expectedSha256,
        byteSize: XMT_SCALPER_META.expectedByteSize,
        requiresDll: XMT_SCALPER_META.requiresDll,
        supportedSymbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'XAUUSD'],
        defaultTimeframe: '1m',
        defaultParameters: { __preserveEx4Defaults: true, MagicNumber: 30001 },
        storageData: null,
        uploadedBy: null,
        compatibleHosting: 'metaapi_cloud_g1',
        validationStatus: 'verified',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: '40000000-0000-0000-0000-000000000002',
        code: 'XMT_CONFIGURABLE_MT5',
        name: 'XMT Configurable EA (Native MT5)',
        version: '1.00',
        platform: 'mt5',
        binaryFormat: 'mq5',
        binaryFilename: 'XMT_Configurable_EA.mq5',
        assetPath: 'mt5-ea/Experts/XMT_Configurable_EA.mq5',
        sha256: 'native-mq5-module',
        byteSize: 12288,
        requiresDll: false,
        supportedSymbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'XAUUSD', 'Volatility 75 Index', 'Step Index'],
        defaultTimeframe: 'M5',
        defaultParameters: {
          InpEnableTrading: false,
          InpEnableMonitoring: true,
          InpTimerSeconds: 5,
          InpMagicNumber: 740001,
          fixedLotSize: 0.01,
          riskPerTradePct: 0.5,
          stopLossPoints: 150,
          takeProfitPoints: 300,
          trailingStopPoints: 80,
          fastEmaPeriod: 12,
          slowEmaPeriod: 26,
          rsiPeriod: 14,
          breakoutLookback: 20,
        },
        storageData: null,
        uploadedBy: null,
        compatibleHosting: 'cloud_mt4_mt5_vps',
        validationStatus: 'verified',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    workerInstances: [],
    eaAssignments: [],
    eaConfigurations: [],
    riskSettings: [],
    eaDeployments: [],
    eaExecutionLogs: [],
    workerCommands: [],
    eaStrategies: [
      {
        id: '50000000-0000-0000-0000-000000000000',
        code: 'NONE',
        numericCode: 0,
        name: 'Monitoring Only (None)',
        description: 'No strategy active; EA monitors account metrics and heartbeats only.',
        baseEngine: 'NONE',
        parameters: {},
        allowedSymbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'XAUUSD'],
        timeframe: 'M5',
        riskDefaults: { fixedLotSize: 0.01, stopLossPoints: 150, takeProfitPoints: 300, trailingStopPoints: 80 },
        isSystem: true,
        isActive: true,
        classification: 'INSUFFICIENT_EVIDENCE',
        liveApproved: false,
        liveApprovedBy: null,
        liveApprovedAt: null,
        validationStatusReason: 'Monitoring-only mode; places no automated orders.',
        rankingScore: 0,
        latestEvaluationId: null,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: '50000000-0000-0000-0000-000000000001',
        code: 'TREND',
        numericCode: 1,
        name: 'Trend Following (EMA Crossover)',
        description: 'Dual exponential moving average directional strategy.',
        baseEngine: 'TREND',
        parameters: { fastEmaPeriod: 12, slowEmaPeriod: 26 },
        allowedSymbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'XAUUSD'],
        timeframe: 'M5',
        riskDefaults: { fixedLotSize: 0.01, stopLossPoints: 150, takeProfitPoints: 300, trailingStopPoints: 80 },
        isSystem: true,
        isActive: true,
        classification: 'INSUFFICIENT_EVIDENCE',
        liveApproved: false,
        liveApprovedBy: null,
        liveApprovedAt: null,
        validationStatusReason: 'Awaiting historical backtest, out-of-sample, and 48-hour (2-day) forward demo evaluation.',
        rankingScore: 0,
        latestEvaluationId: null,
        demoTestStartedAt: null,
        demoTimerResetAt: null,
        demoTimerResetReason: null,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: '50000000-0000-0000-0000-000000000002',
        code: 'BREAKOUT',
        numericCode: 2,
        name: 'Range Breakout',
        description: 'N-bar high/low channel breakout execution.',
        baseEngine: 'BREAKOUT',
        parameters: { breakoutLookback: 20 },
        allowedSymbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'XAUUSD'],
        timeframe: 'M5',
        riskDefaults: { fixedLotSize: 0.01, stopLossPoints: 150, takeProfitPoints: 300, trailingStopPoints: 80 },
        isSystem: true,
        isActive: true,
        classification: 'INSUFFICIENT_EVIDENCE',
        liveApproved: false,
        liveApprovedBy: null,
        liveApprovedAt: null,
        validationStatusReason: 'Awaiting historical backtest, out-of-sample, and 48-hour (2-day) forward demo evaluation.',
        rankingScore: 0,
        latestEvaluationId: null,
        demoTestStartedAt: null,
        demoTimerResetAt: null,
        demoTimerResetReason: null,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: '50000000-0000-0000-0000-000000000003',
        code: 'MEAN_REVERSION',
        numericCode: 3,
        name: 'Mean Reversion (RSI)',
        description: 'Oversold/overbought RSI mean-reversion entries.',
        baseEngine: 'MEAN_REVERSION',
        parameters: { rsiPeriod: 14, rsiOversold: 30, rsiOverbought: 70 },
        allowedSymbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'XAUUSD'],
        timeframe: 'M5',
        riskDefaults: { fixedLotSize: 0.01, stopLossPoints: 150, takeProfitPoints: 300, trailingStopPoints: 80 },
        isSystem: true,
        isActive: true,
        classification: 'INSUFFICIENT_EVIDENCE',
        liveApproved: false,
        liveApprovedBy: null,
        liveApprovedAt: null,
        validationStatusReason: 'Awaiting historical backtest, out-of-sample, and 48-hour (2-day) forward demo evaluation.',
        rankingScore: 0,
        latestEvaluationId: null,
        demoTestStartedAt: null,
        demoTimerResetAt: null,
        demoTimerResetReason: null,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: '50000000-0000-0000-0000-000000000004',
        code: 'MOMENTUM',
        numericCode: 4,
        name: 'Momentum Impulse',
        description: 'Momentum oscillator continuation filter.',
        baseEngine: 'MOMENTUM',
        parameters: { rsiPeriod: 14, fastEmaPeriod: 12 },
        allowedSymbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'XAUUSD'],
        timeframe: 'M5',
        riskDefaults: { fixedLotSize: 0.01, stopLossPoints: 150, takeProfitPoints: 300, trailingStopPoints: 80 },
        isSystem: true,
        isActive: true,
        classification: 'INSUFFICIENT_EVIDENCE',
        liveApproved: false,
        liveApprovedBy: null,
        liveApprovedAt: null,
        validationStatusReason: 'Awaiting historical backtest, out-of-sample, and 48-hour (2-day) forward demo evaluation.',
        rankingScore: 0,
        latestEvaluationId: null,
        demoTestStartedAt: null,
        demoTimerResetAt: null,
        demoTimerResetReason: null,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    eaStrategyVersions: [
      {
        id: '51000000-0000-0000-0000-000000000001',
        strategyCode: 'TREND',
        version: '1.0.0',
        sourcePath: 'mt5-ea/Include/XMT/Strategies/TrendStrategy.mqh',
        checksumSha256: '0'.repeat(64),
        defaultParams: { fastEmaPeriod: 12, slowEmaPeriod: 26 },
        createdAt: now,
      },
      {
        id: '51000000-0000-0000-0000-000000000002',
        strategyCode: 'BREAKOUT',
        version: '1.0.0',
        sourcePath: 'mt5-ea/Include/XMT/Strategies/BreakoutStrategy.mqh',
        checksumSha256: '0'.repeat(64),
        defaultParams: { breakoutLookback: 20 },
        createdAt: now,
      },
      {
        id: '51000000-0000-0000-0000-000000000003',
        strategyCode: 'MEAN_REVERSION',
        version: '1.0.0',
        sourcePath: 'mt5-ea/Include/XMT/Strategies/MeanReversionStrategy.mqh',
        checksumSha256: '0'.repeat(64),
        defaultParams: { rsiPeriod: 14 },
        createdAt: now,
      },
      {
        id: '51000000-0000-0000-0000-000000000004',
        strategyCode: 'MOMENTUM',
        version: '1.0.0',
        sourcePath: 'mt5-ea/Include/XMT/Strategies/MomentumStrategy.mqh',
        checksumSha256: '0'.repeat(64),
        defaultParams: { rsiPeriod: 14 },
        createdAt: now,
      },
    ],
    eaInstances: [],
    eaAuthorizations: [],
    eaTradeEvents: [],
    eaTerminalHeartbeats: [],
    strategyEvaluations: [],
    strategyAlerts: [],
  };
}

class UnifiedStore {
  private state: StoreState;
  private filePath: string;
  private pool: Pool | null = null;
  private ttlCache = new Map<string, { value: unknown; expiresAt: number }>();
  private sessionTouchThrottle = new Map<string, number>();
  private pendingOrdersCache: { items: OrderRecord[]; expiresAt: number } | null = null;
  private openPositionsCache: { items: PositionRecord[]; expiresAt: number } | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.filePath = process.env.VERCEL
      ? path.resolve('/tmp', '.data/mt5_store.json')
      : path.resolve(process.cwd(), '.data/mt5_store.json');
    this.pool = getNeonPool();
    this.state = this.loadFallbackState();
  }

  public isPostgresActive(): boolean {
    return isNeonConfigured() && this.pool !== null;
  }

  private getCached<T>(key: string): T | undefined {
    const entry = this.ttlCache.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.ttlCache.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  private setCached<T>(key: string, value: T, ttlMs: number): T {
    this.ttlCache.set(key, { value, expiresAt: Date.now() + ttlMs });
    return value;
  }

  private invalidateCache(prefix?: string): void {
    if (!prefix) {
      this.ttlCache.clear();
      return;
    }
    for (const key of this.ttlCache.keys()) {
      if (key.startsWith(prefix)) this.ttlCache.delete(key);
    }
  }

  private loadFallbackState(): StoreState {
    if (this.isPostgresActive()) {
      return createInitialState();
    }
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<StoreState>;
        const init = createInitialState();
        const existingBrokers = parsed.brokers ?? [];
        const existingBrokersByCode = new Map(existingBrokers.map((b) => [b.code.toLowerCase(), b]));
        const initBrokerById = new Map(init.brokers.map((b) => [b.id, b]));
        const mergedBrokers = [
          ...existingBrokers,
          ...init.brokers.filter((b) => !existingBrokersByCode.has(b.code.toLowerCase())),
        ];
        const existingServers = parsed.servers ?? [];
        const existingServerNames = new Set(existingServers.map((s) => s.serverName.toLowerCase()));
        const mergedServers = [
          ...existingServers,
          ...init.servers
            .filter((s) => !existingServerNames.has(s.serverName.toLowerCase()))
            .map((s) => {
              const initBroker = initBrokerById.get(s.brokerId);
              const targetBroker = initBroker
                ? existingBrokersByCode.get(initBroker.code.toLowerCase())
                : undefined;
              return targetBroker ? { ...s, brokerId: targetBroker.id } : s;
            }),
        ];

        const initStrategiesByCode = new Map(init.eaStrategies.map((s) => [s.code, s]));

        return {
          ...init,
          ...parsed,
          roles: parsed.roles?.length ? parsed.roles : init.roles,
          permissions: parsed.permissions?.length ? parsed.permissions : init.permissions,
          brokers: mergedBrokers,
          servers: mergedServers,
          adminSettings: parsed.adminSettings ?? init.adminSettings,
          appSettings: parsed.appSettings?.length ? parsed.appSettings : init.appSettings,
          paperLedger: Array.isArray(parsed.paperLedger) ? parsed.paperLedger : [],
          ssoConsumedTickets: Array.isArray(parsed.ssoConsumedTickets) ? parsed.ssoConsumedTickets : [],
          tradeDerivCfdLinks: Array.isArray(parsed.tradeDerivCfdLinks) ? parsed.tradeDerivCfdLinks : [],
          walletTransfers: Array.isArray(parsed.walletTransfers) ? parsed.walletTransfers : [],
          reconciliationRuns: Array.isArray(parsed.reconciliationRuns) ? parsed.reconciliationRuns : [],
          eaRegistry: [
            ...(parsed.eaRegistry ?? []).map((e) => ({
              ...e,
              storageData: e.storageData ?? null,
              uploadedBy: e.uploadedBy ?? null,
              compatibleHosting:
                e.compatibleHosting ??
                (e.code === XMT_SCALPER_META.code ? 'metaapi_cloud_g1' : 'cloud_mt4_mt5_vps'),
              validationStatus: e.validationStatus ?? 'verified',
            })),
            ...init.eaRegistry.filter((d) => !(parsed.eaRegistry ?? []).some((p) => p.code === d.code)),
          ],
          workerInstances: parsed.workerInstances ?? [],
          eaAssignments: (parsed.eaAssignments ?? []).map((a) => ({
            ...a,
            selectedStrategy: a.selectedStrategy ?? 'NONE',
            runtimeState: a.runtimeState ?? 'WAITING_AUTHORIZATION',
            adminApproved: a.adminApproved ?? false,
            liveApproved: a.liveApproved ?? false,
            liveApprovedBy: a.liveApprovedBy ?? null,
            liveApprovedAt: a.liveApprovedAt ?? null,
            magicNumber: a.magicNumber ?? 740001,
            instanceId: a.instanceId ?? null,
            presetName: a.presetName ?? 'Demo_Conservative',
            lastBarTime: a.lastBarTime ?? null,
            lastSignalKey: a.lastSignalKey ?? null,
            lastTradeAt: a.lastTradeAt ?? null,
            lastAnalysisAt: a.lastAnalysisAt ?? null,
            lastSignalSummary: a.lastSignalSummary ?? null,
          })),
          eaConfigurations: parsed.eaConfigurations ?? [],
          riskSettings: parsed.riskSettings ?? [],
          eaDeployments: parsed.eaDeployments ?? [],
          eaExecutionLogs: parsed.eaExecutionLogs ?? [],
          workerCommands: parsed.workerCommands ?? [],
          eaStrategies: (parsed.eaStrategies?.length ? parsed.eaStrategies : init.eaStrategies).map((s) => {
            const def = initStrategiesByCode.get(s.code);
            return {
              ...s,
              baseEngine: s.baseEngine ?? def?.baseEngine ?? 'TREND',
              parameters: s.parameters ?? def?.parameters ?? {},
              allowedSymbols: s.allowedSymbols ?? def?.allowedSymbols ?? ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'],
              timeframe: s.timeframe ?? def?.timeframe ?? 'M5',
              riskDefaults: s.riskDefaults ?? def?.riskDefaults ?? { fixedLotSize: 0.01, stopLossPoints: 150, takeProfitPoints: 300, trailingStopPoints: 80 },
              isSystem: s.isSystem ?? Boolean(def?.isSystem),
              classification: s.classification ?? 'INSUFFICIENT_EVIDENCE',
              liveApproved: Boolean(s.liveApproved ?? false),
              liveApprovedBy: s.liveApprovedBy ?? null,
              liveApprovedAt: s.liveApprovedAt ?? null,
              validationStatusReason: s.validationStatusReason ?? def?.validationStatusReason ?? 'Awaiting evaluation.',
              rankingScore: Number(s.rankingScore ?? 0),
              latestEvaluationId: s.latestEvaluationId ?? null,
              createdBy: s.createdBy ?? null,
              updatedAt: s.updatedAt ?? s.createdAt,
            };
          }),
          eaStrategyVersions: parsed.eaStrategyVersions?.length ? parsed.eaStrategyVersions : init.eaStrategyVersions,
          eaInstances: parsed.eaInstances ?? [],
          eaAuthorizations: parsed.eaAuthorizations ?? [],
          eaTradeEvents: parsed.eaTradeEvents ?? [],
          eaTerminalHeartbeats: parsed.eaTerminalHeartbeats ?? [],
          strategyEvaluations: parsed.strategyEvaluations ?? [],
          strategyAlerts: parsed.strategyAlerts ?? [],
        };
      }
    } catch (err) {
      console.warn('[Store] Could not read local store snapshot, initializing fresh state:', err);
    }
    return createInitialState();
  }

  private persistFallback(immediate = true): void {
    if (this.isPostgresActive()) {
      return;
    }
    if (!immediate) {
      if (!this.persistTimer) {
        this.persistTimer = setTimeout(() => {
          this.persistTimer = null;
          this.persistFallback(true);
        }, 800);
      }
      return;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch (err) {
      console.warn('[Store] Failed to persist dev store:', err);
    }
  }

  // ---------------- ROLES & PERMISSIONS ----------------
  async listRoles(): Promise<RoleRecord[]> {
    const cached = this.getCached<RoleRecord[]>('roles:all');
    if (cached) return cached;
    if (this.pool) {
      const res = await this.pool.query(`
        SELECT r.id, r.name, r.description, r.is_system, r.created_at,
               COALESCE(array_agg(p.code) FILTER (WHERE p.code IS NOT NULL), '{}') AS permissions
        FROM roles r
        LEFT JOIN role_permissions rp ON rp.role_id = r.id
        LEFT JOIN permissions p ON p.id = rp.permission_id
        GROUP BY r.id ORDER BY r.name ASC
      `);
      return this.setCached(
        'roles:all',
        res.rows.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          permissions: r.permissions ?? [],
          isSystem: r.is_system,
          createdAt: new Date(r.created_at).toISOString(),
        })),
        60_000
      );
    }
    return this.state.roles;
  }

  async getRoleById(id: string): Promise<RoleRecord | undefined> {
    const roles = await this.listRoles();
    return roles.find((r) => r.id === id);
  }

  async getRoleByName(name: string): Promise<RoleRecord | undefined> {
    const roles = await this.listRoles();
    return roles.find((r) => r.name === name);
  }

  async createRole(input: { name: string; description: string; permissions: string[] }): Promise<RoleRecord> {
    const now = new Date().toISOString();
    const role: RoleRecord = {
      id: generateId(),
      name: input.name,
      description: input.description,
      permissions: input.permissions,
      isSystem: false,
      createdAt: now,
    };
    this.invalidateCache('roles:');
    if (this.pool) {
      await this.pool.query(
        'INSERT INTO roles (id, name, description, is_system) VALUES ($1, $2, $3, FALSE)',
        [role.id, role.name, role.description]
      );
      for (const perm of role.permissions) {
        await this.pool.query(
          `INSERT INTO role_permissions (role_id, permission_id)
           SELECT $1, id FROM permissions WHERE code = $2 ON CONFLICT DO NOTHING`,
          [role.id, perm]
        );
      }
      return role;
    }
    this.state.roles.push(role);
    this.persistFallback();
    return role;
  }

  async updateRole(id: string, patch: { description?: string; permissions?: string[] }): Promise<RoleRecord | undefined> {
    this.invalidateCache('roles:');
    if (this.pool) {
      if (patch.description !== undefined) {
        await this.pool.query('UPDATE roles SET description = $1, updated_at = NOW() WHERE id = $2', [
          patch.description,
          id,
        ]);
      }
      if (patch.permissions !== undefined) {
        await this.pool.query('DELETE FROM role_permissions WHERE role_id = $1', [id]);
        for (const perm of patch.permissions) {
          await this.pool.query(
            `INSERT INTO role_permissions (role_id, permission_id)
             SELECT $1, id FROM permissions WHERE code = $2 ON CONFLICT DO NOTHING`,
            [id, perm]
          );
        }
      }
      return this.getRoleById(id);
    }
    const role = this.state.roles.find((r) => r.id === id);
    if (!role) return undefined;
    if (patch.description !== undefined) role.description = patch.description;
    if (patch.permissions !== undefined) role.permissions = patch.permissions;
    this.persistFallback();
    return role;
  }

  async deleteRole(id: string): Promise<boolean> {
    this.invalidateCache('roles:');
    if (this.pool) {
      const res = await this.pool.query('DELETE FROM roles WHERE id = $1 AND is_system = FALSE', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.roles.findIndex((r) => r.id === id && !r.isSystem);
    if (idx === -1) return false;
    this.state.roles.splice(idx, 1);
    this.persistFallback();
    return true;
  }

  async listPermissions() {
    if (this.pool) {
      const res = await this.pool.query('SELECT code, description FROM permissions ORDER BY code ASC');
      return res.rows;
    }
    return this.state.permissions;
  }

  // ---------------- USERS ----------------
  private mapPgUser(r: any): UserRecord {
    return {
      id: r.id,
      email: r.email,
      fullName: r.full_name,
      passwordHash: r.password_hash,
      roleId: r.role_id,
      roleName: r.role_name ?? 'trader',
      status: r.status,
      watchlistSymbols: r.watchlist_symbols ?? DEFAULT_WATCHLIST,
      preferences: r.preferences ?? {},
      authProvider: r.auth_provider ?? 'local',
      externalUserId: r.external_user_id ?? null,
      externalEmail: r.external_email ?? null,
      ssoLinkedAt: r.sso_linked_at ? new Date(r.sso_linked_at).toISOString() : null,
      lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
      lastActivityAt: r.last_activity_at ? new Date(r.last_activity_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async hasAnyAdmin(): Promise<boolean> {
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT 1 FROM users u JOIN roles r ON u.role_id = r.id WHERE r.name = 'super_admin' LIMIT 1`
      );
      return (res.rowCount ?? 0) > 0;
    }
    return this.state.users.some((u) => u.roleName === 'super_admin');
  }

  async listUsers(): Promise<UserRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(`
        SELECT u.*, r.name AS role_name FROM users u
        JOIN roles r ON u.role_id = r.id
        ORDER BY u.created_at DESC
      `);
      return res.rows.map((r) => this.mapPgUser(r));
    }
    return [...this.state.users].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listUsersPaginated(params: {
    page?: number;
    limit?: number;
    search?: string;
  }): Promise<{ items: UserRecord[]; pagination: PaginationMeta }> {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(200, Math.max(1, params.limit ?? 50));
    const q = (params.search ?? '').trim().toLowerCase();
    const offset = (page - 1) * limit;

    if (this.pool) {
      const whereClause = q ? `WHERE LOWER(u.email) LIKE $1 OR LOWER(u.full_name) LIKE $1` : '';
      const countRes = await this.pool.query(
        `SELECT COUNT(*)::int AS total FROM users u ${whereClause}`,
        q ? [`%${q}%`] : []
      );
      const total = Number(countRes.rows[0]?.total ?? 0);
      const dataRes = await this.pool.query(
        `SELECT u.*, r.name AS role_name FROM users u
         JOIN roles r ON u.role_id = r.id
         ${whereClause}
         ORDER BY u.created_at DESC LIMIT $${q ? 2 : 1} OFFSET $${q ? 3 : 2}`,
        q ? [`%${q}%`, limit, offset] : [limit, offset]
      );
      return {
        items: dataRes.rows.map((r) => this.mapPgUser(r)),
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    }

    const filtered = [...this.state.users]
      .filter((u) => !q || u.email.toLowerCase().includes(q) || u.fullName.toLowerCase().includes(q))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const total = filtered.length;
    return {
      items: filtered.slice(offset, offset + limit),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async getUserById(id: string): Promise<UserRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT u.*, r.name AS role_name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = $1`,
        [id]
      );
      return res.rows[0] ? this.mapPgUser(res.rows[0]) : undefined;
    }
    return this.state.users.find((u) => u.id === id);
  }

  async getUserByEmail(email: string): Promise<UserRecord | undefined> {
    const normalized = email.trim().toLowerCase();
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT u.*, r.name AS role_name FROM users u JOIN roles r ON u.role_id = r.id WHERE LOWER(u.email) = $1`,
        [normalized]
      );
      return res.rows[0] ? this.mapPgUser(res.rows[0]) : undefined;
    }
    return this.state.users.find((u) => u.email.toLowerCase() === normalized);
  }

  async getUserByExternalIdentity(provider: string, externalUserId: string): Promise<UserRecord | undefined> {
    const prov = provider.trim().toLowerCase();
    const extId = externalUserId.trim();
    if (!prov || !extId) return undefined;
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT u.*, r.name AS role_name FROM users u
         JOIN roles r ON u.role_id = r.id
         WHERE LOWER(u.auth_provider) = $1 AND u.external_user_id = $2
         LIMIT 1`,
        [prov, extId]
      );
      return res.rows[0] ? this.mapPgUser(res.rows[0]) : undefined;
    }
    return this.state.users.find(
      (u) => (u.authProvider ?? 'local').toLowerCase() === prov && u.externalUserId === extId
    );
  }

  async createUser(input: {
    email: string;
    fullName: string;
    passwordHash: string;
    roleName?: string;
    status?: UserStatus;
    authProvider?: string;
    externalUserId?: string | null;
    externalEmail?: string | null;
    ssoLinkedAt?: string | null;
  }): Promise<UserRecord> {
    const role = await this.getRoleByName(input.roleName ?? 'trader');
    if (!role) throw new Error('Target role not found');
    const now = new Date().toISOString();
    const user: UserRecord = {
      id: generateId(),
      email: input.email.trim().toLowerCase(),
      fullName: input.fullName.trim(),
      passwordHash: input.passwordHash,
      roleId: role.id,
      roleName: role.name,
      status: input.status ?? 'active',
      watchlistSymbols: [...DEFAULT_WATCHLIST],
      preferences: {
        theme: 'pure_black',
        chartColorScheme: 'green_on_black',
        chartType: 'candlesticks',
        showOhlc: true,
        showAskLine: true,
        showTradeLevels: true,
        showVolumes: true,
        oneClickTrading: false,
        defaultLotSize: 0.1,
        defaultDeviation: 10,
        confirmOrders: true,
        confirmChartTrades: false,
        quoteSounds: true,
        vibration: true,
        advancedQuotes: true,
        symbolLogos: true,
        accountInfoInBottomMenu: true,
        enableNews: true,
        tabletInterface: false,
        alwaysOnDisplay: false,
        lockScreen: false,
        mql5Login: null,
      },
      authProvider: input.authProvider ?? 'local',
      externalUserId: input.externalUserId ?? null,
      externalEmail: input.externalEmail ?? null,
      ssoLinkedAt: input.ssoLinkedAt ?? null,
      lastLoginAt: null,
      lastActivityAt: null,
      createdAt: now,
      updatedAt: now,
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO users (
           id, email, full_name, password_hash, role_id, status,
           watchlist_symbols, preferences, auth_provider, external_user_id, external_email, sso_linked_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12::timestamptz)`,
        [
          user.id,
          user.email,
          user.fullName,
          user.passwordHash,
          user.roleId,
          user.status,
          JSON.stringify(user.watchlistSymbols),
          JSON.stringify(user.preferences),
          user.authProvider ?? 'local',
          user.externalUserId ?? null,
          user.externalEmail ?? null,
          user.ssoLinkedAt ?? null,
        ]
      );
      return user;
    }
    this.state.users.push(user);
    this.persistFallback();
    return user;
  }

  async updateUser(
    id: string,
    patch: Partial<{
      fullName: string;
      email: string;
      passwordHash: string;
      roleId: string;
      roleName: string;
      status: UserStatus;
      watchlistSymbols: string[];
      preferences: UserRecord['preferences'];
      authProvider: string;
      externalUserId: string | null;
      externalEmail: string | null;
      ssoLinkedAt: string | null;
      lastLoginAt: string;
      lastActivityAt: string;
    }>
  ): Promise<UserRecord | undefined> {
    if (patch.roleName && !patch.roleId) {
      const r = await this.getRoleByName(patch.roleName);
      if (r) patch.roleId = r.id;
    }
    if (this.pool) {
      const existing = await this.getUserById(id);
      if (!existing) return undefined;
      const merged = { ...existing, ...patch, updatedAt: new Date().toISOString() };
      await this.pool.query(
        `UPDATE users SET
          email = $1, full_name = $2, password_hash = $3, role_id = $4, status = $5,
          watchlist_symbols = $6::jsonb, preferences = $7::jsonb,
          auth_provider = $8, external_user_id = $9, external_email = $10,
          sso_linked_at = COALESCE($11::timestamptz, sso_linked_at),
          last_login_at = COALESCE($12::timestamptz, last_login_at),
          last_activity_at = COALESCE($13::timestamptz, last_activity_at),
          updated_at = NOW()
         WHERE id = $14`,
        [
          merged.email,
          merged.fullName,
          merged.passwordHash,
          merged.roleId,
          merged.status,
          JSON.stringify(merged.watchlistSymbols),
          JSON.stringify(merged.preferences),
          merged.authProvider ?? 'local',
          merged.externalUserId ?? null,
          merged.externalEmail ?? null,
          patch.ssoLinkedAt ?? null,
          patch.lastLoginAt ?? null,
          patch.lastActivityAt ?? null,
          id,
        ]
      );
      return this.getUserById(id);
    }
    const user = this.state.users.find((u) => u.id === id);
    if (!user) return undefined;
    Object.assign(user, patch, { updatedAt: new Date().toISOString() });
    this.persistFallback();
    return user;
  }

  async deleteUser(id: string): Promise<boolean> {
    if (this.pool) {
      // Preserve financial history: if trading_history or paper_ledger exists for this user, suspend instead of hard-delete
      const histCheck = await this.pool.query(
        `SELECT (EXISTS (SELECT 1 FROM trading_history WHERE user_id = $1)
             OR EXISTS (SELECT 1 FROM paper_ledger WHERE user_id = $1)) AS has_ledger`,
        [id]
      );
      if (histCheck.rows[0]?.has_ledger) {
        await this.pool.query(`UPDATE users SET status = 'suspended', updated_at = NOW() WHERE id = $1`, [id]);
        await this.pool.query(`UPDATE trading_accounts SET is_active = FALSE, is_selected = FALSE, updated_at = NOW() WHERE user_id = $1`, [id]);
        await this.pool.query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
        return true;
      }
      const res = await this.pool.query('DELETE FROM users WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.users.findIndex((u) => u.id === id);
    if (idx === -1) return false;
    const hasHistoryOrLedger =
      this.state.history.some((h) => h.userId === id) ||
      this.state.paperLedger.some((l) => l.userId === id);
    this.state.sessions = this.state.sessions.filter((s) => s.userId !== id);
    if (hasHistoryOrLedger) {
      this.state.users[idx].status = 'suspended';
      for (const a of this.state.accounts) {
        if (a.userId === id) {
          a.isActive = false;
          a.isSelected = false;
        }
      }
      this.persistFallback();
      return true;
    }
    this.state.users.splice(idx, 1);
    this.state.accounts = this.state.accounts.filter((a) => a.userId !== id);
    this.state.orders = this.state.orders.filter((o) => o.userId !== id);
    this.state.positions = this.state.positions.filter((p) => p.userId !== id);
    this.persistFallback();
    return true;
  }

  // ---------------- SESSIONS & LOGIN ACTIVITY ----------------
  async createSession(input: {
    userId: string;
    tokenJti: string;
    isAdminSession: boolean;
    ipAddress: string | null;
    userAgent: string | null;
    expiresAt: string;
  }): Promise<SessionRecord> {
    const now = new Date().toISOString();
    const session: SessionRecord = {
      id: generateId(),
      userId: input.userId,
      tokenJti: input.tokenJti,
      isAdminSession: input.isAdminSession,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      expiresAt: input.expiresAt,
      revokedAt: null,
      lastSeenAt: now,
      createdAt: now,
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO sessions (id, user_id, token_jti, is_admin_session, ip_address, user_agent, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          session.id,
          session.userId,
          session.tokenJti,
          session.isAdminSession,
          session.ipAddress,
          session.userAgent,
          session.expiresAt,
        ]
      );
      return session;
    }
    this.state.sessions.push(session);
    this.persistFallback();
    return session;
  }

  async getSessionByJti(jti: string): Promise<SessionRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM sessions WHERE token_jti = $1', [jti]);
      const r = res.rows[0];
      if (!r) return undefined;
      return {
        id: r.id,
        userId: r.user_id,
        tokenJti: r.token_jti,
        isAdminSession: r.is_admin_session,
        ipAddress: r.ip_address,
        userAgent: r.user_agent,
        expiresAt: new Date(r.expires_at).toISOString(),
        revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
        lastSeenAt: new Date(r.last_seen_at).toISOString(),
        createdAt: new Date(r.created_at).toISOString(),
      };
    }
    return this.state.sessions.find((s) => s.tokenJti === jti);
  }

  async listSessions(userId?: string): Promise<SessionRecord[]> {
    if (this.pool) {
      const res = userId
        ? await this.pool.query('SELECT * FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200', [userId])
        : await this.pool.query('SELECT * FROM sessions ORDER BY created_at DESC LIMIT 200');
      return res.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        tokenJti: r.token_jti,
        isAdminSession: r.is_admin_session,
        ipAddress: r.ip_address,
        userAgent: r.user_agent,
        expiresAt: new Date(r.expires_at).toISOString(),
        revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
        lastSeenAt: new Date(r.last_seen_at).toISOString(),
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.sessions
      .filter((s) => !userId || s.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async touchSession(sessionId: string, userId: string): Promise<void> {
    const nowMs = Date.now();
    const lastTouched = this.sessionTouchThrottle.get(sessionId) ?? 0;
    if (nowMs - lastTouched < 60_000) {
      return;
    }
    this.sessionTouchThrottle.set(sessionId, nowMs);
    if (this.sessionTouchThrottle.size > 5000) {
      this.sessionTouchThrottle.clear();
    }

    const now = new Date(nowMs).toISOString();
    if (this.pool) {
      await this.pool.query(
        `UPDATE sessions SET last_seen_at = NOW()
         WHERE id = $1 AND last_seen_at < NOW() - INTERVAL '60 seconds'`,
        [sessionId]
      );
      await this.pool.query(
        `UPDATE users SET last_activity_at = NOW()
         WHERE id = $1 AND (last_activity_at IS NULL OR last_activity_at < NOW() - INTERVAL '60 seconds')`,
        [userId]
      );
      return;
    }
    const s = this.state.sessions.find((item) => item.id === sessionId);
    if (s) s.lastSeenAt = now;
    const u = this.state.users.find((item) => item.id === userId);
    if (u) u.lastActivityAt = now;
  }

  async extendSessionExpiry(sessionId: string, newExpiresAt: string): Promise<void> {
    if (this.pool) {
      await this.pool.query(
        'UPDATE sessions SET expires_at = $2::timestamptz, last_seen_at = NOW() WHERE id = $1 AND revoked_at IS NULL',
        [sessionId, newExpiresAt]
      );
      return;
    }
    const s = this.state.sessions.find((item) => item.id === sessionId && !item.revokedAt);
    if (s) {
      s.expiresAt = newExpiresAt;
      s.lastSeenAt = new Date().toISOString();
      this.persistFallback(false);
    }
  }

  async revokeSession(sessionId: string): Promise<void> {
    const now = new Date().toISOString();
    if (this.pool) {
      await this.pool.query(
        'UPDATE sessions SET revoked_at = NOW() WHERE id = $1 OR token_jti = $1',
        [sessionId]
      );
      return;
    }
    const s = this.state.sessions.find((item) => item.id === sessionId || item.tokenJti === sessionId);
    if (s) s.revokedAt = now;
    this.persistFallback();
  }

  async revokeAllUserSessions(userId: string): Promise<void> {
    const now = new Date().toISOString();
    if (this.pool) {
      await this.pool.query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      return;
    }
    for (const s of this.state.sessions) {
      if (s.userId === userId && !s.revokedAt) s.revokedAt = now;
    }
    this.persistFallback();
  }

  async purgeExpiredSessions(): Promise<number> {
    if (this.pool) {
      const res = await this.pool.query(
        `DELETE FROM sessions
         WHERE expires_at < NOW() - INTERVAL '7 days'
            OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '14 days')`
      );
      return res.rowCount ?? 0;
    }
    const cutoff = Date.now() - 7 * 86_400_000;
    const before = this.state.sessions.length;
    this.state.sessions = this.state.sessions.filter((s) => new Date(s.expiresAt).getTime() >= cutoff);
    const removed = before - this.state.sessions.length;
    if (removed > 0) this.persistFallback(false);
    return removed;
  }

  async recordLoginActivity(entry: Omit<LoginActivityRecord, 'id' | 'createdAt'>): Promise<void> {
    const rec: LoginActivityRecord = {
      id: generateId(),
      ...entry,
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO login_activity (id, user_id, email, event_type, success, ip_address, user_agent, failure_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [rec.id, rec.userId, rec.email, rec.eventType, rec.success, rec.ipAddress, rec.userAgent, rec.failureReason]
      );
      return;
    }
    this.state.loginActivity.unshift(rec);
    if (this.state.loginActivity.length > 500) this.state.loginActivity.length = 500;
    this.persistFallback();
  }

  async listLoginActivity(limit = 100): Promise<LoginActivityRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM login_activity ORDER BY created_at DESC LIMIT $1', [limit]);
      return res.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        email: r.email,
        eventType: r.event_type,
        success: r.success,
        ipAddress: r.ip_address,
        userAgent: r.user_agent,
        failureReason: r.failure_reason,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.loginActivity.slice(0, limit);
  }

  // ---------------- BROKERS & SERVERS ----------------
  async listBrokers(): Promise<BrokerProviderRecord[]> {
    const cached = this.getCached<BrokerProviderRecord[]>('brokers:all');
    if (cached) return cached;
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM broker_providers ORDER BY name ASC');
      return this.setCached(
        'brokers:all',
        res.rows.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          company: r.company,
          adapterType: r.adapter_type,
          website: r.website,
          requiresApiCredentials: r.requires_api_credentials,
          isActive: r.is_active,
          createdAt: new Date(r.created_at).toISOString(),
        })),
        60_000
      );
    }
    return this.state.brokers;
  }

  async getBrokerById(id: string): Promise<BrokerProviderRecord | undefined> {
    const brokers = await this.listBrokers();
    return brokers.find((b) => b.id === id);
  }

  async createBroker(input: Omit<BrokerProviderRecord, 'id' | 'createdAt'>): Promise<BrokerProviderRecord> {
    this.invalidateCache('brokers:');
    const broker: BrokerProviderRecord = {
      id: generateId(),
      ...input,
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO broker_providers (id, code, name, company, adapter_type, website, requires_api_credentials, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          broker.id,
          broker.code,
          broker.name,
          broker.company,
          broker.adapterType,
          broker.website,
          broker.requiresApiCredentials,
          broker.isActive,
        ]
      );
      return broker;
    }
    this.state.brokers.push(broker);
    this.persistFallback();
    return broker;
  }

  async updateBroker(id: string, patch: Partial<BrokerProviderRecord>): Promise<BrokerProviderRecord | undefined> {
    this.invalidateCache('brokers:');
    if (this.pool) {
      const existing = await this.getBrokerById(id);
      if (!existing) return undefined;
      const merged = { ...existing, ...patch };
      await this.pool.query(
        `UPDATE broker_providers SET name = $1, company = $2, adapter_type = $3, website = $4, requires_api_credentials = $5, is_active = $6 WHERE id = $7`,
        [merged.name, merged.company, merged.adapterType, merged.website, merged.requiresApiCredentials, merged.isActive, id]
      );
      return merged;
    }
    const b = this.state.brokers.find((item) => item.id === id);
    if (!b) return undefined;
    Object.assign(b, patch);
    this.persistFallback();
    return b;
  }

  async deleteBroker(id: string): Promise<boolean> {
    this.invalidateCache('brokers:');
    this.invalidateCache('servers:');
    if (this.pool) {
      const res = await this.pool.query('DELETE FROM broker_providers WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.brokers.findIndex((b) => b.id === id);
    if (idx === -1) return false;
    this.state.brokers.splice(idx, 1);
    this.state.servers = this.state.servers.filter((s) => s.brokerId !== id);
    this.persistFallback();
    return true;
  }

  async listServers(brokerId?: string): Promise<BrokerServerRecord[]> {
    let all = this.getCached<BrokerServerRecord[]>('servers:all');
    if (!all) {
      if (this.pool) {
        const res = await this.pool.query('SELECT * FROM broker_servers ORDER BY server_name ASC');
        all = this.setCached(
          'servers:all',
          res.rows.map((r) => ({
            id: r.id,
            brokerId: r.broker_id,
            serverName: r.server_name,
            displayName: r.display_name,
            classification: r.classification,
            platform: (r.platform ?? 'mt5') as 'mt4' | 'mt5',
            region: r.region,
            endpointUrl: r.endpoint_url,
            latencyMs: r.latency_ms,
            isActive: r.is_active,
          })),
          60_000
        );
      } else {
        all = this.state.servers;
      }
    }
    return brokerId ? all.filter((s) => s.brokerId === brokerId) : all;
  }

  async getServerById(id: string): Promise<BrokerServerRecord | undefined> {
    const servers = await this.listServers();
    return servers.find((s) => s.id === id);
  }

  async getBrokerByCode(code: string): Promise<BrokerProviderRecord | undefined> {
    const brokers = await this.listBrokers();
    const target = code.trim().toLowerCase();
    return brokers.find((b) => b.code.toLowerCase() === target);
  }

  async getServerByName(serverName: string): Promise<BrokerServerRecord | undefined> {
    const servers = await this.listServers();
    const target = serverName.trim().toLowerCase();
    return servers.find((s) => s.serverName.toLowerCase() === target);
  }

  async resolveOrCreateBrokerServer(params: {
    brokerId?: string;
    serverId?: string;
    customBrokerName?: string;
    customServerName?: string;
    platform?: 'mt4' | 'mt5';
    adapterType?: TradingAccountRecord['adapterType'];
  }): Promise<{ broker: BrokerProviderRecord; server: BrokerServerRecord }> {
    const serverName = params.customServerName?.trim();
    if (!serverName) {
      const broker = params.brokerId ? await this.getBrokerById(params.brokerId) : undefined;
      const server = params.serverId ? await this.getServerById(params.serverId) : undefined;
      if (!broker || !server || server.brokerId !== broker.id) {
        throw new Error('Selected broker or server not found.');
      }
      return { broker, server };
    }

    // 1. If the exact server name already exists in catalog/DB, attach directly to it
    const existingServer = await this.getServerByName(serverName);
    if (existingServer) {
      const ownerBroker = await this.getBrokerById(existingServer.brokerId);
      if (ownerBroker) {
        return { broker: ownerBroker, server: existingServer };
      }
    }

    // 2. Resolve or create the parent broker provider
    let broker =
      params.brokerId && params.brokerId !== '__custom__'
        ? await this.getBrokerById(params.brokerId)
        : undefined;

    if (!broker) {
      const prefix = serverName.split(/[-_\s]/)[0]?.trim() || 'CustomBroker';
      const label = params.customBrokerName?.trim() || prefix;
      const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'custom_broker';
      const allBrokers = await this.listBrokers();
      broker =
        allBrokers.find((b) => b.code.toLowerCase() === slug) ??
        allBrokers.find(
          (b) =>
            b.name.toLowerCase().includes(prefix.toLowerCase()) ||
            b.company.toLowerCase().includes(prefix.toLowerCase())
        );

      if (!broker) {
        const chosenAdapter =
          params.adapterType === 'oanda' || params.adapterType === 'alpaca'
            ? params.adapterType
            : 'metaapi';
        broker = await this.createBroker({
          code: slug.slice(0, 60),
          name: label.slice(0, 115),
          company: label.slice(0, 155),
          adapterType: chosenAdapter,
          website: 'https://www.metatrader5.com',
          requiresApiCredentials: true,
          isActive: true,
        });
      }
    }

    // 3. Classify server intelligently (demo/trial/practice/paper vs real/live)
    const lower = serverName.toLowerCase();
    const inferredClass: AccountClassification =
      lower.includes('demo') ||
      lower.includes('trial') ||
      lower.includes('practice') ||
      lower.includes('paper') ||
      lower.includes('contest')
        ? 'demo'
        : 'real';
    const inferredPlatform: 'mt4' | 'mt5' =
      params.platform ?? (lower.includes('mt4') ? 'mt4' : 'mt5');

    const server = await this.createServer({
      brokerId: broker.id,
      serverName,
      displayName: serverName,
      classification: inferredClass,
      platform: inferredPlatform,
      region: 'Global',
      endpointUrl: null,
      latencyMs: 20,
      isActive: true,
    });

    return { broker, server };
  }

  async createServer(input: Omit<BrokerServerRecord, 'id'>): Promise<BrokerServerRecord> {
    this.invalidateCache('servers:');
    const server: BrokerServerRecord = { id: generateId(), platform: 'mt5', ...input };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO broker_servers (id, broker_id, server_name, display_name, classification, platform, region, endpoint_url, latency_ms, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          server.id,
          server.brokerId,
          server.serverName,
          server.displayName,
          server.classification,
          server.platform ?? 'mt5',
          server.region,
          server.endpointUrl ?? null,
          server.latencyMs,
          server.isActive,
        ]
      );
      return server;
    }
    this.state.servers.push(server);
    this.persistFallback();
    return server;
  }

  async deleteServer(id: string): Promise<boolean> {
    this.invalidateCache('servers:');
    if (this.pool) {
      const res = await this.pool.query('DELETE FROM broker_servers WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.servers.findIndex((s) => s.id === id);
    if (idx === -1) return false;
    this.state.servers.splice(idx, 1);
    this.persistFallback();
    return true;
  }

  // ---------------- TRADING ACCOUNTS ----------------
  private mapPgAccount(r: any): TradingAccountRecord {
    return {
      id: r.id,
      userId: r.user_id,
      brokerId: r.broker_id,
      brokerName: r.broker_name,
      serverId: r.server_id,
      serverName: r.server_name,
      adapterType: r.adapter_type,
      platform: (r.platform ?? 'mt5') as 'mt4' | 'mt5',
      metaapiCloudType: r.metaapi_cloud_type ?? null,
      executionEngine: (r.execution_engine ?? 'NONE') as TradingAccountRecord['executionEngine'],
      accountNumber: r.account_number,
      accountName: r.account_name,
      actualAccountType: r.actual_account_type,
      currency: r.currency,
      leverage: Number(r.leverage),
      balance: Number(r.balance),
      credit: Number(r.credit),
      equity: Number(r.equity),
      margin: Number(r.margin),
      freeMargin: Number(r.free_margin),
      marginLevel: Number(r.margin_level),
      connectionStatus: r.connection_status,
      externalAccountRef: r.external_account_ref,
      metat5AccountRef: r.metat5_account_ref ?? null,
      cfdAccountId: r.cfd_account_id ?? null,
      brokerCompany: r.broker_company ?? null,
      serverRegion: r.server_region ?? r.bs_server_region ?? null,
      marginMode: r.margin_mode ?? 'Hedge',
      encryptedCredentials: r.encrypted_credentials,
      isVirtualPaper: Boolean(r.is_virtual_paper),
      initialCapital: r.initial_capital !== null && r.initial_capital !== undefined ? Number(r.initial_capital) : null,
      resetCount: Number(r.reset_count ?? 0),
      marginReserved: Number(r.margin_reserved ?? 0),
      withdrawableAmount: Number(r.withdrawable_amount ?? 0),
      tradeDerivUserId: r.trade_deriv_user_id ?? null,
      walletSyncedAt: r.wallet_synced_at ? new Date(r.wallet_synced_at).toISOString() : null,
      fundingSource: r.funding_source ?? (r.adapter_type === 'trade_deriv_cfd' ? 'trade_deriv_cfd' : r.is_virtual_paper ? 'paper_demo' : 'external_broker'),
      liveApproved: Boolean(r.live_approved),
      liveApprovedAt: r.live_approved_at ? new Date(r.live_approved_at).toISOString() : null,
      isActive: r.is_active,
      isSelected: r.is_selected,
      lastSyncedAt: new Date(r.last_synced_at).toISOString(),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async listAccountsByUser(userId: string): Promise<TradingAccountRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
         FROM trading_accounts ta
         JOIN broker_providers bp ON ta.broker_id = bp.id
         JOIN broker_servers bs ON ta.server_id = bs.id
         WHERE ta.user_id = $1 ORDER BY ta.created_at DESC`,
        [userId]
      );
      return res.rows.map((r) => this.mapPgAccount(r));
    }
    return this.state.accounts
      .filter((a) => a.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((a) => this.enrichFallbackAccount(a));
  }

  private enrichFallbackAccount(a: TradingAccountRecord): TradingAccountRecord {
    const broker = this.state.brokers.find((b) => b.id === a.brokerId);
    const server = this.state.servers.find((s) => s.id === a.serverId);
    return {
      ...a,
      brokerCompany: a.brokerCompany ?? broker?.company ?? null,
      serverRegion: a.serverRegion ?? server?.region ?? null,
      marginMode: a.marginMode ?? 'Hedge',
      metat5AccountRef: a.metat5AccountRef ?? null,
      liveApproved: Boolean(a.liveApproved),
      liveApprovedAt: a.liveApprovedAt ?? null,
    };
  }

  async listAllAccounts(): Promise<TradingAccountRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
         FROM trading_accounts ta
         JOIN broker_providers bp ON ta.broker_id = bp.id
         JOIN broker_servers bs ON ta.server_id = bs.id
         ORDER BY ta.created_at DESC`
      );
      return res.rows.map((r) => this.mapPgAccount(r));
    }
    return [...this.state.accounts]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((a) => this.enrichFallbackAccount(a));
  }

  async listAccountsPaginated(params: {
    page?: number;
    limit?: number;
    search?: string;
    userId?: string;
  }): Promise<{ items: TradingAccountRecord[]; pagination: PaginationMeta }> {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(200, Math.max(1, params.limit ?? 50));
    const q = (params.search ?? '').trim().toLowerCase();
    const userId = params.userId?.trim() || undefined;
    const offset = (page - 1) * limit;

    if (this.pool) {
      const conditions: string[] = [];
      const values: unknown[] = [];
      if (userId) {
        values.push(userId);
        conditions.push(`ta.user_id = $${values.length}`);
      }
      if (q) {
        values.push(`%${q}%`);
        const p = `$${values.length}`;
        conditions.push(`(LOWER(ta.account_number) LIKE ${p} OR LOWER(ta.account_name) LIKE ${p} OR LOWER(bp.name) LIKE ${p} OR LOWER(bs.server_name) LIKE ${p})`);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await this.pool.query(
        `SELECT COUNT(*)::int AS total
         FROM trading_accounts ta
         JOIN broker_providers bp ON ta.broker_id = bp.id
         JOIN broker_servers bs ON ta.server_id = bs.id
         ${whereClause}`,
        values
      );
      const total = Number(countRes.rows[0]?.total ?? 0);
      const limitIdx = values.length + 1;
      const offsetIdx = values.length + 2;
      const dataRes = await this.pool.query(
        `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
         FROM trading_accounts ta
         JOIN broker_providers bp ON ta.broker_id = bp.id
         JOIN broker_servers bs ON ta.server_id = bs.id
         ${whereClause}
         ORDER BY ta.created_at DESC LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...values, limit, offset]
      );
      return {
        items: dataRes.rows.map((r) => this.mapPgAccount(r)),
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    }

    const filtered = [...this.state.accounts]
      .filter(
        (a) =>
          (!userId || a.userId === userId) &&
          (!q ||
            a.accountNumber.toLowerCase().includes(q) ||
            a.accountName.toLowerCase().includes(q) ||
            a.brokerName.toLowerCase().includes(q) ||
            a.serverName.toLowerCase().includes(q))
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const total = filtered.length;
    return {
      items: filtered.slice(offset, offset + limit),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async getAccountById(id: string): Promise<TradingAccountRecord | undefined> {
    if (this.pool) {
      const cached = this.getCached<TradingAccountRecord>(`account:${id}`);
      if (cached) return cached;
      const res = await this.pool.query(
        `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
         FROM trading_accounts ta
         JOIN broker_providers bp ON ta.broker_id = bp.id
         JOIN broker_servers bs ON ta.server_id = bs.id
         WHERE ta.id = $1`,
        [id]
      );
      const acc = res.rows[0] ? this.mapPgAccount(res.rows[0]) : undefined;
      if (acc) this.setCached(`account:${id}`, acc, 5_000);
      return acc;
    }
    const found = this.state.accounts.find((a) => a.id === id);
    return found ? this.enrichFallbackAccount(found) : undefined;
  }

  async createAccount(
    input: Omit<TradingAccountRecord, 'id' | 'createdAt' | 'updatedAt' | 'lastSyncedAt' | 'platform'> & {
      platform?: 'mt4' | 'mt5';
    }
  ): Promise<TradingAccountRecord> {
    const now = new Date().toISOString();
    const account: TradingAccountRecord = {
      id: generateId(),
      ...input,
      platform: input.platform ?? 'mt5',
      metaapiCloudType: input.metaapiCloudType ?? null,
      executionEngine: input.executionEngine ?? 'NONE',
      lastSyncedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    if (this.pool) {
      if (account.isSelected) {
        await this.pool.query('UPDATE trading_accounts SET is_selected = FALSE WHERE user_id = $1', [account.userId]);
      }
      await this.pool.query(
        `INSERT INTO trading_accounts (
          id, user_id, broker_id, server_id, account_number, account_name,
          actual_account_type, platform, metaapi_cloud_type, execution_engine,
          currency, leverage, balance, credit, equity,
          margin, free_margin, margin_level, connection_status, external_account_ref,
          metat5_account_ref, cfd_account_id, server_region, margin_mode,
          encrypted_credentials, is_virtual_paper, initial_capital, reset_count,
          margin_reserved, withdrawable_amount, trade_deriv_user_id, wallet_synced_at, funding_source,
          is_active, is_selected
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35)`,
        [
          account.id,
          account.userId,
          account.brokerId,
          account.serverId,
          account.accountNumber,
          account.accountName,
          account.actualAccountType,
          account.platform,
          account.metaapiCloudType ?? null,
          account.executionEngine ?? 'NONE',
          account.currency,
          account.leverage,
          account.balance,
          account.credit,
          account.equity,
          account.margin,
          account.freeMargin,
          account.marginLevel,
          account.connectionStatus,
          account.externalAccountRef ?? null,
          account.metat5AccountRef ?? null,
          account.cfdAccountId ?? null,
          account.serverRegion ?? null,
          account.marginMode ?? 'Hedge',
          account.encryptedCredentials ?? null,
          Boolean(account.isVirtualPaper),
          account.initialCapital ?? null,
          account.resetCount ?? 0,
          account.marginReserved ?? 0,
          account.withdrawableAmount ?? 0,
          account.tradeDerivUserId ?? null,
          account.walletSyncedAt ?? null,
          account.fundingSource ?? (account.adapterType === 'trade_deriv_cfd' ? 'trade_deriv_cfd' : account.isVirtualPaper ? 'paper_demo' : 'external_broker'),
          account.isActive,
          account.isSelected,
        ]
      );
      return account;
    }
    if (account.isSelected) {
      for (const a of this.state.accounts) {
        if (a.userId === account.userId) a.isSelected = false;
      }
    }
    this.state.accounts.push(account);
    this.persistFallback();
    return account;
  }

  async updateAccount(
    id: string,
    patch: Partial<TradingAccountRecord>
  ): Promise<TradingAccountRecord | undefined> {
    this.invalidateCache(`account:${id}`);
    const now = new Date().toISOString();
    const isFloatingOnlyUpdate =
      Object.keys(patch).every((k) => k === 'equity' || k === 'margin' || k === 'freeMargin' || k === 'marginLevel');
    if (this.pool) {
      const existing = await this.getAccountById(id);
      if (!existing) return undefined;
      const merged = { ...existing, ...patch, updatedAt: now };
      await this.pool.query(
        `UPDATE trading_accounts SET
          account_name = $1, actual_account_type = $2, platform = $3, metaapi_cloud_type = $4,
          execution_engine = $5, currency = $6, leverage = $7,
          balance = $8, credit = $9, equity = $10, margin = $11, free_margin = $12,
          margin_level = $13, connection_status = $14, external_account_ref = $15,
          metat5_account_ref = $16, cfd_account_id = $17, server_region = $18, margin_mode = $19,
          encrypted_credentials = $20, is_virtual_paper = $21, initial_capital = $22,
          reset_count = $23, margin_reserved = $24, withdrawable_amount = $25,
          trade_deriv_user_id = $26, wallet_synced_at = $27, funding_source = $28,
          live_approved = $29, live_approved_at = $30,
          is_active = $31, is_selected = $32,
          last_synced_at = NOW(), updated_at = NOW()
         WHERE id = $33`,
        [
          merged.accountName,
          merged.actualAccountType,
          merged.platform,
          merged.metaapiCloudType ?? null,
          merged.executionEngine ?? 'NONE',
          merged.currency,
          merged.leverage,
          merged.balance,
          merged.credit,
          merged.equity,
          merged.margin,
          merged.freeMargin,
          merged.marginLevel,
          merged.connectionStatus,
          merged.externalAccountRef ?? null,
          merged.metat5AccountRef ?? null,
          merged.cfdAccountId ?? null,
          merged.serverRegion ?? null,
          merged.marginMode ?? 'Hedge',
          merged.encryptedCredentials ?? null,
          Boolean(merged.isVirtualPaper),
          merged.initialCapital ?? null,
          merged.resetCount ?? 0,
          merged.marginReserved ?? 0,
          merged.withdrawableAmount ?? 0,
          merged.tradeDerivUserId ?? null,
          merged.walletSyncedAt ?? null,
          merged.fundingSource ?? (merged.adapterType === 'trade_deriv_cfd' ? 'trade_deriv_cfd' : merged.isVirtualPaper ? 'paper_demo' : 'external_broker'),
          Boolean(merged.liveApproved),
          merged.liveApprovedAt ?? null,
          merged.isActive,
          merged.isSelected,
          id,
        ]
      );
      return this.getAccountById(id);
    }
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return undefined;
    Object.assign(acc, patch, { updatedAt: now, lastSyncedAt: now });
    this.persistFallback(!isFloatingOnlyUpdate);
    return acc;
  }

  async selectAccount(userId: string, accountId: string): Promise<TradingAccountRecord | undefined> {
    this.invalidateCache('account:');
    if (this.pool) {
      const checkRes = await this.pool.query(
        'SELECT id, user_id FROM trading_accounts WHERE id = $1',
        [accountId]
      );
      if (!checkRes.rows[0] || checkRes.rows[0].user_id !== userId) {
        return undefined;
      }
      await this.pool.query('UPDATE trading_accounts SET is_selected = FALSE WHERE user_id = $1', [userId]);
      await this.pool.query(
        'UPDATE trading_accounts SET is_selected = TRUE, updated_at = NOW() WHERE id = $1 AND user_id = $2',
        [accountId, userId]
      );
      return this.getAccountById(accountId);
    }
    const target = this.state.accounts.find((a) => a.id === accountId && a.userId === userId);
    if (!target) {
      return undefined;
    }
    let selected: TradingAccountRecord | undefined;
    for (const acc of this.state.accounts) {
      if (acc.userId === userId) {
        acc.isSelected = acc.id === accountId;
        if (acc.isSelected) selected = acc;
      }
    }
    this.persistFallback();
    return selected;
  }

  async deleteAccount(id: string): Promise<boolean> {
    this.invalidateCache(`account:${id}`);
    this.pendingOrdersCache = null;
    this.openPositionsCache = null;
    if (this.pool) {
      // Never erase accounts that have immutable financial ledger or trading history records
      const checkRes = await this.pool.query(
        `SELECT (EXISTS (SELECT 1 FROM trading_history WHERE account_id = $1)
             OR EXISTS (SELECT 1 FROM paper_ledger WHERE account_id = $1)
             OR EXISTS (SELECT 1 FROM trading_accounts WHERE id = $1 AND is_virtual_paper = TRUE)) AS preserve`,
        [id]
      );
      if (checkRes.rows[0]?.preserve) {
        const arch = await this.pool.query(
          `UPDATE trading_accounts SET is_active = FALSE, is_selected = FALSE, updated_at = NOW() WHERE id = $1`,
          [id]
        );
        return (arch.rowCount ?? 0) > 0;
      }
      const res = await this.pool.query('DELETE FROM trading_accounts WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.accounts.findIndex((a) => a.id === id);
    if (idx === -1) return false;
    const acc = this.state.accounts[idx];
    const hasRecords =
      acc.isVirtualPaper ||
      this.state.history.some((h) => h.accountId === id) ||
      this.state.paperLedger.some((l) => l.accountId === id);
    if (hasRecords) {
      acc.isActive = false;
      acc.isSelected = false;
      acc.updatedAt = new Date().toISOString();
      this.persistFallback();
      return true;
    }
    this.state.accounts.splice(idx, 1);
    this.state.orders = this.state.orders.filter((o) => o.accountId !== id);
    this.state.positions = this.state.positions.filter((p) => p.accountId !== id);
    this.persistFallback();
    return true;
  }

  // ---------------- ORDERS ----------------
  private mapPgOrder(r: any): OrderRecord {
    return {
      id: r.id,
      ticketNumber: Number(r.ticket_number),
      accountId: r.account_id,
      userId: r.user_id,
      symbol: r.symbol,
      side: r.side,
      type: r.type,
      volume: Number(r.volume),
      requestedPrice: Number(r.requested_price),
      limitPrice: r.limit_price !== null && r.limit_price !== undefined ? Number(r.limit_price) : null,
      stopTriggeredAt: r.stop_triggered_at ? new Date(r.stop_triggered_at).toISOString() : null,
      stopLoss: r.stop_loss !== null ? Number(r.stop_loss) : null,
      takeProfit: r.take_profit !== null ? Number(r.take_profit) : null,
      deviation: Number(r.deviation),
      comment: r.comment ?? '',
      status: r.status,
      externalOrderId: r.external_order_id,
      filledPrice: r.filled_price !== null ? Number(r.filled_price) : null,
      filledAt: r.filled_at ? new Date(r.filled_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async listOrdersByAccount(accountId: string): Promise<OrderRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM orders WHERE account_id = $1 ORDER BY created_at DESC', [
        accountId,
      ]);
      return res.rows.map((r) => this.mapPgOrder(r));
    }
    return this.state.orders
      .filter((o) => o.accountId === accountId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listPendingOrdersForSymbol(symbol: string): Promise<OrderRecord[]> {
    if (this.pool) {
      if (!this.pendingOrdersCache || Date.now() > this.pendingOrdersCache.expiresAt) {
        const res = await this.pool.query(
          `SELECT * FROM orders WHERE status = 'pending' ORDER BY created_at DESC LIMIT 500`
        );
        this.pendingOrdersCache = {
          items: res.rows.map((r) => this.mapPgOrder(r)),
          expiresAt: Date.now() + 15_000,
        };
      }
      return this.pendingOrdersCache.items.filter((o) => o.symbol === symbol);
    }
    return this.state.orders.filter((o) => o.status === 'pending' && o.symbol === symbol);
  }

  async listOpenPositionsForSymbol(symbol: string): Promise<PositionRecord[]> {
    if (this.pool) {
      if (!this.openPositionsCache || Date.now() > this.openPositionsCache.expiresAt) {
        const res = await this.pool.query('SELECT * FROM open_positions ORDER BY opened_at DESC LIMIT 500');
        this.openPositionsCache = {
          items: res.rows.map((r) => this.mapPgPosition(r)),
          expiresAt: Date.now() + 15_000,
        };
      }
      return this.openPositionsCache.items.filter((p) => p.symbol === symbol);
    }
    return this.state.positions.filter((p) => p.symbol === symbol);
  }

  async listAllOrders(): Promise<OrderRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 500');
      return res.rows.map((r) => this.mapPgOrder(r));
    }
    return [...this.state.orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getOrderById(id: string): Promise<OrderRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM orders WHERE id = $1', [id]);
      return res.rows[0] ? this.mapPgOrder(res.rows[0]) : undefined;
    }
    return this.state.orders.find((o) => o.id === id);
  }

  async createOrder(input: Omit<OrderRecord, 'id' | 'createdAt' | 'updatedAt'>): Promise<OrderRecord> {
    this.pendingOrdersCache = null;
    const now = new Date().toISOString();
    const order: OrderRecord = { id: generateId(), ...input, createdAt: now, updatedAt: now };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO orders (
          id, ticket_number, account_id, user_id, symbol, side, type, volume,
          requested_price, limit_price, stop_triggered_at, stop_loss, take_profit, deviation, comment, status,
          external_order_id, filled_price, filled_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz,$12,$13,$14,$15,$16,$17,$18,$19)`,
        [
          order.id,
          order.ticketNumber,
          order.accountId,
          order.userId,
          order.symbol,
          order.side,
          order.type,
          order.volume,
          order.requestedPrice,
          order.limitPrice ?? null,
          order.stopTriggeredAt ?? null,
          order.stopLoss,
          order.takeProfit,
          order.deviation,
          order.comment,
          order.status,
          order.externalOrderId ?? null,
          order.filledPrice,
          order.filledAt,
        ]
      );
      return order;
    }
    this.state.orders.unshift(order);
    this.persistFallback();
    return order;
  }

  async updateOrder(id: string, patch: Partial<OrderRecord>): Promise<OrderRecord | undefined> {
    this.pendingOrdersCache = null;
    const now = new Date().toISOString();
    if (this.pool) {
      const existing = await this.getOrderById(id);
      if (!existing) return undefined;
      const merged = { ...existing, ...patch, updatedAt: now };
      await this.pool.query(
        `UPDATE orders SET
           requested_price = $1, limit_price = $2, stop_triggered_at = $3::timestamptz,
           stop_loss = $4, take_profit = $5, status = $6,
           filled_price = $7, filled_at = $8, updated_at = NOW()
         WHERE id = $9`,
        [
          merged.requestedPrice,
          merged.limitPrice ?? null,
          merged.stopTriggeredAt ?? null,
          merged.stopLoss,
          merged.takeProfit,
          merged.status,
          merged.filledPrice,
          merged.filledAt,
          id,
        ]
      );
      return merged;
    }
    const o = this.state.orders.find((item) => item.id === id);
    if (!o) return undefined;
    Object.assign(o, patch, { updatedAt: now });
    this.persistFallback();
    return o;
  }

  async claimPendingOrderTransition(
    id: string,
    patch: { status: OrderRecord['status']; filledPrice?: number | null; filledAt?: string | null }
  ): Promise<OrderRecord | null> {
    this.pendingOrdersCache = null;
    const now = new Date().toISOString();
    if (this.pool) {
      const res = await this.pool.query(
        `UPDATE orders
         SET status = $1, filled_price = $2, filled_at = $3::timestamptz, updated_at = NOW()
         WHERE id = $4 AND status = 'pending'
         RETURNING *`,
        [patch.status, patch.filledPrice ?? null, patch.filledAt ?? null, id]
      );
      return res.rows[0] ? this.mapPgOrder(res.rows[0]) : null;
    }
    const o = this.state.orders.find((item) => item.id === id && item.status === 'pending');
    if (!o) return null;
    o.status = patch.status;
    if (patch.filledPrice !== undefined) o.filledPrice = patch.filledPrice;
    if (patch.filledAt !== undefined) o.filledAt = patch.filledAt;
    o.updatedAt = now;
    this.persistFallback();
    return o;
  }

  async deleteOrdersAndPositionsForReset(accountId: string): Promise<void> {
    this.pendingOrdersCache = null;
    this.openPositionsCache = null;
    if (this.pool) {
      await this.pool.query('DELETE FROM open_positions WHERE account_id = $1', [accountId]);
      await this.pool.query(`UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE account_id = $1 AND status = 'pending'`, [accountId]);
      return;
    }
    this.state.positions = this.state.positions.filter((p) => p.accountId !== accountId);
    for (const o of this.state.orders) {
      if (o.accountId === accountId && o.status === 'pending') {
        o.status = 'cancelled';
        o.updatedAt = new Date().toISOString();
      }
    }
    this.persistFallback();
  }

  // ---------------- OPEN POSITIONS ----------------
  private mapPgPosition(r: any): PositionRecord {
    return {
      id: r.id,
      ticketNumber: Number(r.ticket_number),
      accountId: r.account_id,
      userId: r.user_id,
      orderId: r.order_id,
      symbol: r.symbol,
      side: r.side,
      volume: Number(r.volume),
      openPrice: Number(r.open_price),
      currentPrice: Number(r.current_price),
      stopLoss: r.stop_loss !== null ? Number(r.stop_loss) : null,
      takeProfit: r.take_profit !== null ? Number(r.take_profit) : null,
      swap: Number(r.swap),
      commission: Number(r.commission),
      profit: Number(r.profit),
      comment: r.comment ?? '',
      externalPositionId: r.external_position_id,
      openedAt: new Date(r.opened_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async listPositionsByAccount(accountId: string): Promise<PositionRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM open_positions WHERE account_id = $1 ORDER BY opened_at DESC', [
        accountId,
      ]);
      return res.rows.map((r) => this.mapPgPosition(r));
    }
    return this.state.positions
      .filter((p) => p.accountId === accountId)
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  }

  async listAllPositions(): Promise<PositionRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM open_positions ORDER BY opened_at DESC LIMIT 500');
      return res.rows.map((r) => this.mapPgPosition(r));
    }
    return [...this.state.positions].sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  }

  async getPositionById(id: string): Promise<PositionRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM open_positions WHERE id = $1', [id]);
      return res.rows[0] ? this.mapPgPosition(res.rows[0]) : undefined;
    }
    return this.state.positions.find((p) => p.id === id);
  }

  async createPosition(input: Omit<PositionRecord, 'id' | 'openedAt' | 'updatedAt'>): Promise<PositionRecord> {
    this.openPositionsCache = null;
    const now = new Date().toISOString();
    const pos: PositionRecord = { id: generateId(), ...input, openedAt: now, updatedAt: now };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO open_positions (
          id, ticket_number, account_id, user_id, order_id, symbol, side, volume,
          open_price, current_price, stop_loss, take_profit, swap, commission, profit, comment, external_position_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          pos.id,
          pos.ticketNumber,
          pos.accountId,
          pos.userId,
          pos.orderId,
          pos.symbol,
          pos.side,
          pos.volume,
          pos.openPrice,
          pos.currentPrice,
          pos.stopLoss,
          pos.takeProfit,
          pos.swap,
          pos.commission,
          pos.profit,
          pos.comment,
          pos.externalPositionId ?? null,
        ]
      );
      return pos;
    }
    this.state.positions.unshift(pos);
    this.persistFallback();
    return pos;
  }

  async updatePosition(id: string, patch: Partial<PositionRecord>): Promise<PositionRecord | undefined> {
    const now = new Date().toISOString();
    const isFloatingOnlyUpdate =
      Object.keys(patch).every((k) => k === 'currentPrice' || k === 'profit');
    if (this.pool) {
      if (!isFloatingOnlyUpdate) {
        this.openPositionsCache = null;
      } else if (this.openPositionsCache) {
        const cachedPos = this.openPositionsCache.items.find((p) => p.id === id);
        if (cachedPos) Object.assign(cachedPos, patch, { updatedAt: now });
      }
      const existing = await this.getPositionById(id);
      if (!existing) return undefined;
      const merged = { ...existing, ...patch, updatedAt: now };
      await this.pool.query(
        `UPDATE open_positions SET current_price = $1, stop_loss = $2, take_profit = $3,
          swap = $4, profit = $5, updated_at = NOW() WHERE id = $6`,
        [merged.currentPrice, merged.stopLoss, merged.takeProfit, merged.swap, merged.profit, id]
      );
      return merged;
    }
    const p = this.state.positions.find((item) => item.id === id);
    if (!p) return undefined;
    Object.assign(p, patch, { updatedAt: now });
    this.persistFallback(!isFloatingOnlyUpdate);
    return p;
  }

  async deletePosition(id: string): Promise<boolean> {
    this.openPositionsCache = null;
    if (this.pool) {
      const res = await this.pool.query('DELETE FROM open_positions WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.positions.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    this.state.positions.splice(idx, 1);
    this.persistFallback();
    return true;
  }

  // ---------------- TRADING HISTORY ----------------
  private mapPgHistory(r: any): TradingHistoryRecord {
    return {
      id: r.id,
      dealTicket: Number(r.deal_ticket),
      orderTicket: Number(r.order_ticket),
      positionTicket: Number(r.position_ticket),
      accountId: r.account_id,
      userId: r.user_id,
      symbol: r.symbol,
      side: r.side,
      entryType: r.entry_type,
      volume: Number(r.volume),
      openPrice: Number(r.open_price),
      closePrice: Number(r.close_price),
      stopLoss: r.stop_loss !== null ? Number(r.stop_loss) : null,
      takeProfit: r.take_profit !== null ? Number(r.take_profit) : null,
      swap: Number(r.swap),
      commission: Number(r.commission),
      profit: Number(r.profit),
      comment: r.comment ?? '',
      openedAt: new Date(r.opened_at).toISOString(),
      closedAt: new Date(r.closed_at).toISOString(),
    };
  }

  async listHistoryByAccount(accountId: string): Promise<TradingHistoryRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM trading_history WHERE account_id = $1 ORDER BY closed_at DESC', [
        accountId,
      ]);
      return res.rows.map((r) => this.mapPgHistory(r));
    }
    return this.state.history
      .filter((h) => h.accountId === accountId)
      .sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  }

  async listAllHistory(): Promise<TradingHistoryRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM trading_history ORDER BY closed_at DESC LIMIT 500');
      return res.rows.map((r) => this.mapPgHistory(r));
    }
    return [...this.state.history].sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  }

  async createHistoryRecord(input: Omit<TradingHistoryRecord, 'id'>): Promise<TradingHistoryRecord> {
    const rec: TradingHistoryRecord = { id: generateId(), ...input };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO trading_history (
          id, deal_ticket, order_ticket, position_ticket, account_id, user_id,
          symbol, side, entry_type, volume, open_price, close_price, stop_loss, take_profit,
          swap, commission, profit, comment, opened_at, closed_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [
          rec.id,
          rec.dealTicket,
          rec.orderTicket,
          rec.positionTicket,
          rec.accountId,
          rec.userId,
          rec.symbol,
          rec.side,
          rec.entryType,
          rec.volume,
          rec.openPrice,
          rec.closePrice,
          rec.stopLoss,
          rec.takeProfit,
          rec.swap,
          rec.commission,
          rec.profit,
          rec.comment,
          rec.openedAt,
          rec.closedAt,
        ]
      );
      this.invalidateCache('history:');
      return rec;
    }
    this.state.history.unshift(rec);
    this.persistFallback();
    this.invalidateCache('history:');
    return rec;
  }

  // ---------------- SINGLE-USE SSO TICKETS (ATOMIC REPLAY PROTECTION) ----------------
  async consumeSsoTicket(input: {
    ticketHash: string;
    jti: string;
    provider: string;
    issuer?: string | null;
    audience?: string | null;
    externalUserId?: string | null;
    expiresAt: string;
  }): Promise<boolean> {
    if (this.pool) {
      const res = await this.pool.query(
        `INSERT INTO sso_consumed_tickets (
          ticket_hash, jti, provider, issuer, audience, external_user_id, expires_at, consumed_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, NOW())
        ON CONFLICT DO NOTHING
        RETURNING ticket_hash`,
        [
          input.ticketHash,
          input.jti,
          input.provider,
          input.issuer ?? null,
          input.audience ?? null,
          input.externalUserId ?? null,
          input.expiresAt,
        ]
      );
      return (res.rowCount ?? 0) === 1;
    }
    // Single-threaded atomic check-and-insert in fallback mode
    const duplicate = this.state.ssoConsumedTickets.some(
      (t) => t.ticketHash === input.ticketHash || t.jti === input.jti
    );
    if (duplicate) return false;
    this.state.ssoConsumedTickets.push({
      ticketHash: input.ticketHash,
      jti: input.jti,
      provider: input.provider,
      issuer: input.issuer ?? null,
      audience: input.audience ?? null,
      externalUserId: input.externalUserId ?? null,
      expiresAt: input.expiresAt,
      consumedAt: new Date().toISOString(),
    });
    this.persistFallback();
    return true;
  }

  async releaseSsoTicket(ticketHash: string): Promise<void> {
    if (this.pool) {
      await this.pool.query('DELETE FROM sso_consumed_tickets WHERE ticket_hash = $1', [ticketHash]);
      return;
    }
    const before = this.state.ssoConsumedTickets.length;
    this.state.ssoConsumedTickets = this.state.ssoConsumedTickets.filter(
      (t) => t.ticketHash !== ticketHash
    );
    if (this.state.ssoConsumedTickets.length !== before) {
      this.persistFallback();
    }
  }

  async purgeExpiredSsoTickets(): Promise<number> {
    if (this.pool) {
      const res = await this.pool.query('DELETE FROM sso_consumed_tickets WHERE expires_at < NOW()');
      return res.rowCount ?? 0;
    }
    const now = Date.now();
    const before = this.state.ssoConsumedTickets.length;
    this.state.ssoConsumedTickets = this.state.ssoConsumedTickets.filter(
      (t) => new Date(t.expiresAt).getTime() >= now
    );
    const removed = before - this.state.ssoConsumedTickets.length;
    if (removed > 0) this.persistFallback();
    return removed;
  }

  // ---------------- IMMUTABLE APPEND-ONLY PAPER LEDGER ----------------
  private mapPgPaperLedger(r: any): PaperLedgerRecord {
    return Object.freeze({
      id: r.id,
      seqNo: Number(r.seq_no),
      idempotencyKey: r.idempotency_key,
      userId: r.user_id,
      accountId: r.account_id,
      accountNumber: r.account_number,
      eventType: r.event_type as PaperLedgerEventType,
      amount: Number(r.amount),
      balanceBefore: Number(r.balance_before),
      balanceAfter: Number(r.balance_after),
      currency: r.currency,
      symbol: r.symbol ?? null,
      ticketNumber: r.ticket_number !== null && r.ticket_number !== undefined ? Number(r.ticket_number) : null,
      referenceId: r.reference_id ?? null,
      notes: r.notes ?? '',
      metadata: Object.freeze({ ...(r.metadata ?? {}) }),
      createdAt: new Date(r.created_at).toISOString(),
    });
  }

  async listPaperLedgerByAccount(accountId: string): Promise<PaperLedgerRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM paper_ledger WHERE account_id = $1 ORDER BY seq_no DESC',
        [accountId]
      );
      return res.rows.map((r) => this.mapPgPaperLedger(r));
    }
    return this.state.paperLedger
      .filter((e) => e.accountId === accountId)
      .sort((a, b) => b.seqNo - a.seqNo)
      .map((e) => Object.freeze({ ...e, metadata: Object.freeze({ ...e.metadata }) }));
  }

  async appendPaperLedgerEntry(input: {
    idempotencyKey: string;
    userId: string;
    accountId: string;
    accountNumber: string;
    eventType: PaperLedgerEventType;
    amount: number;
    balanceBefore: number;
    balanceAfter: number;
    currency?: string;
    symbol?: string | null;
    ticketNumber?: number | null;
    referenceId?: string | null;
    notes?: string;
    metadata?: Record<string, unknown>;
  }): Promise<PaperLedgerRecord | null> {
    if (this.pool) {
      const res = await this.pool.query(
        `INSERT INTO paper_ledger (
          id, idempotency_key, user_id, account_id, account_number,
          event_type, amount, balance_before, balance_after, currency,
          symbol, ticket_number, reference_id, notes, metadata, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,NOW())
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING *`,
        [
          generateId(),
          input.idempotencyKey,
          input.userId,
          input.accountId,
          input.accountNumber,
          input.eventType,
          Number(input.amount.toFixed(2)),
          Number(input.balanceBefore.toFixed(2)),
          Number(input.balanceAfter.toFixed(2)),
          input.currency ?? 'USD',
          input.symbol ?? null,
          input.ticketNumber ?? null,
          input.referenceId ?? null,
          input.notes ?? '',
          JSON.stringify(input.metadata ?? {}),
        ]
      );
      return res.rows[0] ? this.mapPgPaperLedger(res.rows[0]) : null;
    }

    if (this.state.paperLedger.some((e) => e.idempotencyKey === input.idempotencyKey)) {
      return null;
    }
    const nextSeq =
      this.state.paperLedger.length > 0
        ? Math.max(...this.state.paperLedger.map((e) => e.seqNo)) + 1
        : 1;
    const rec: PaperLedgerRecord = Object.freeze({
      id: generateId(),
      seqNo: nextSeq,
      idempotencyKey: input.idempotencyKey,
      userId: input.userId,
      accountId: input.accountId,
      accountNumber: input.accountNumber,
      eventType: input.eventType,
      amount: Number(input.amount.toFixed(2)),
      balanceBefore: Number(input.balanceBefore.toFixed(2)),
      balanceAfter: Number(input.balanceAfter.toFixed(2)),
      currency: input.currency ?? 'USD',
      symbol: input.symbol ?? null,
      ticketNumber: input.ticketNumber ?? null,
      referenceId: input.referenceId ?? null,
      notes: input.notes ?? '',
      metadata: Object.freeze({ ...(input.metadata ?? {}) }),
      createdAt: new Date().toISOString(),
    });
    this.state.paperLedger.push(rec);
    this.persistFallback();
    return rec;
  }

  async recordInitialPaperCapital(
    account: TradingAccountRecord,
    idempotencyKey?: string
  ): Promise<PaperLedgerRecord | null> {
    const key = idempotencyKey ?? `initial_capital:${account.id}`;
    return this.appendPaperLedgerEntry({
      idempotencyKey: key,
      userId: account.userId,
      accountId: account.id,
      accountNumber: account.accountNumber,
      eventType: 'initial_capital',
      amount: account.balance,
      balanceBefore: 0,
      balanceAfter: account.balance,
      currency: account.currency,
      referenceId: account.id,
      notes: `Initial virtual paper capital provisioned ($${account.balance.toFixed(2)} ${account.currency})`,
      metadata: {
        serverName: account.serverName,
        leverage: account.leverage,
        isVirtualPaper: true,
        realMoney: false,
      },
    });
  }

  /**
   * Atomically updates a paper account's balance AND records an immutable paper_ledger entry
   * inside a single PostgreSQL transaction (row-locked via FOR UPDATE) or atomic fallback step.
   */
  async applyPaperBalanceTransaction(params: {
    accountId: string;
    userId: string;
    idempotencyKey: string;
    eventType: PaperLedgerEventType;
    amount: number;
    symbol?: string | null;
    ticketNumber?: number | null;
    referenceId?: string | null;
    notes?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ account: TradingAccountRecord; ledgerEntry: PaperLedgerRecord | null; duplicate: boolean }> {
    this.invalidateCache(`account:${params.accountId}`);
    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const dupRes = await client.query(
          'SELECT * FROM paper_ledger WHERE idempotency_key = $1',
          [params.idempotencyKey]
        );
        const accLock = await client.query(
          `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
           FROM trading_accounts ta
           JOIN broker_providers bp ON ta.broker_id = bp.id
           JOIN broker_servers bs ON ta.server_id = bs.id
           WHERE ta.id = $1 AND ta.user_id = $2
           FOR UPDATE OF ta`,
          [params.accountId, params.userId]
        );
        if (!accLock.rows[0]) {
          await client.query('ROLLBACK');
          throw new Error('Trading account not found.');
        }
        const currentAcc = this.mapPgAccount(accLock.rows[0]);
        if (dupRes.rows[0]) {
          await client.query('COMMIT');
          return {
            account: currentAcc,
            ledgerEntry: this.mapPgPaperLedger(dupRes.rows[0]),
            duplicate: true,
          };
        }
        const balanceBefore = Number(currentAcc.balance.toFixed(2));
        const delta = Number(params.amount.toFixed(2));
        const balanceAfter = Number((balanceBefore + delta).toFixed(2));

        const ledRes = await client.query(
          `INSERT INTO paper_ledger (
            id, idempotency_key, user_id, account_id, account_number,
            event_type, amount, balance_before, balance_after, currency,
            symbol, ticket_number, reference_id, notes, metadata, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,NOW())
          RETURNING *`,
          [
            generateId(),
            params.idempotencyKey,
            params.userId,
            currentAcc.id,
            currentAcc.accountNumber,
            params.eventType,
            delta,
            balanceBefore,
            balanceAfter,
            currentAcc.currency,
            params.symbol ?? null,
            params.ticketNumber ?? null,
            params.referenceId ?? null,
            params.notes ?? '',
            JSON.stringify(params.metadata ?? {}),
          ]
        );

        await client.query(
          'UPDATE trading_accounts SET balance = $1, updated_at = NOW(), last_synced_at = NOW() WHERE id = $2',
          [balanceAfter, currentAcc.id]
        );
        await client.query('COMMIT');
        return {
          account: { ...currentAcc, balance: balanceAfter },
          ledgerEntry: this.mapPgPaperLedger(ledRes.rows[0]),
          duplicate: false,
        };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    const acc = this.state.accounts.find((a) => a.id === params.accountId && a.userId === params.userId);
    if (!acc) throw new Error('Trading account not found.');
    const existing = this.state.paperLedger.find((e) => e.idempotencyKey === params.idempotencyKey);
    if (existing) {
      return { account: acc, ledgerEntry: existing, duplicate: true };
    }
    const balanceBefore = Number(acc.balance.toFixed(2));
    const delta = Number(params.amount.toFixed(2));
    const balanceAfter = Number((balanceBefore + delta).toFixed(2));
    const nextSeq =
      this.state.paperLedger.length > 0
        ? Math.max(...this.state.paperLedger.map((e) => e.seqNo)) + 1
        : 1;
    const ledgerEntry: PaperLedgerRecord = Object.freeze({
      id: generateId(),
      seqNo: nextSeq,
      idempotencyKey: params.idempotencyKey,
      userId: params.userId,
      accountId: acc.id,
      accountNumber: acc.accountNumber,
      eventType: params.eventType,
      amount: delta,
      balanceBefore,
      balanceAfter,
      currency: acc.currency,
      symbol: params.symbol ?? null,
      ticketNumber: params.ticketNumber ?? null,
      referenceId: params.referenceId ?? null,
      notes: params.notes ?? '',
      metadata: Object.freeze({ ...(params.metadata ?? {}) }),
      createdAt: new Date().toISOString(),
    });
    acc.balance = balanceAfter;
    acc.updatedAt = new Date().toISOString();
    this.state.paperLedger.push(ledgerEntry);
    this.persistFallback();
    return { account: { ...acc }, ledgerEntry, duplicate: false };
  }

  /**
   * Atomically resets a virtual paper account WITHOUT silently deleting open positions or erasing history.
   * Every open position is closed with an immutable trading_history record + paper_ledger entry;
   * every pending order is marked cancelled; balance adjustment to targetCapital is appended to paper_ledger.
   */
  async resetVirtualPaperAccountAtomic(params: {
    accountId: string;
    userId: string;
    targetCapital: number;
    closePositionInfo: (pos: PositionRecord) => {
      closePrice: number;
      realizedProfit: number;
      dealTicket: number;
    };
  }): Promise<{
    account: TradingAccountRecord;
    closedPositionsCount: number;
    cancelledOrdersCount: number;
    ledgerEntriesCreated: number;
  }> {
    this.invalidateCache(`account:${params.accountId}`);
    this.invalidateCache('history:');
    this.pendingOrdersCache = null;
    this.openPositionsCache = null;

    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const accRes = await client.query(
          `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
           FROM trading_accounts ta
           JOIN broker_providers bp ON ta.broker_id = bp.id
           JOIN broker_servers bs ON ta.server_id = bs.id
           WHERE ta.id = $1 AND ta.user_id = $2
           FOR UPDATE OF ta`,
          [params.accountId, params.userId]
        );
        if (!accRes.rows[0]) {
          await client.query('ROLLBACK');
          throw new Error('Trading account not found.');
        }
        const acc = this.mapPgAccount(accRes.rows[0]);
        if (acc.adapterType !== 'paper_clearing') {
          await client.query('ROLLBACK');
          throw new Error('Only internal virtual paper accounts can be reset.');
        }

        const nextResetCount = (acc.resetCount ?? 0) + 1;
        let runningBalance = Number(acc.balance.toFixed(2));
        let ledgerEntriesCreated = 0;

        // 1. Explicitly close all open positions into trading_history + immutable paper_ledger
        const posRes = await client.query(
          'SELECT * FROM open_positions WHERE account_id = $1 FOR UPDATE',
          [acc.id]
        );
        for (const row of posRes.rows) {
          const pos = this.mapPgPosition(row);
          const { closePrice, realizedProfit, dealTicket } = params.closePositionInfo(pos);
          const closedAt = new Date().toISOString();
          await client.query(
            `INSERT INTO trading_history (
              id, deal_ticket, order_ticket, position_ticket, account_id, user_id,
              symbol, side, entry_type, volume, open_price, close_price, stop_loss, take_profit,
              swap, commission, profit, comment, opened_at, closed_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'out',$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
            [
              generateId(),
              dealTicket,
              pos.ticketNumber,
              pos.ticketNumber,
              acc.id,
              acc.userId,
              pos.symbol,
              pos.side,
              pos.volume,
              pos.openPrice,
              closePrice,
              pos.stopLoss,
              pos.takeProfit,
              pos.swap,
              pos.commission,
              realizedProfit,
              `${pos.comment} [reset close #${nextResetCount}]`.trim(),
              pos.openedAt,
              closedAt,
            ]
          );
          await client.query('DELETE FROM open_positions WHERE id = $1', [pos.id]);

          const delta = Number((realizedProfit + pos.swap + pos.commission).toFixed(2));
          const before = runningBalance;
          runningBalance = Number((runningBalance + delta).toFixed(2));
          await client.query(
            `INSERT INTO paper_ledger (
              id, idempotency_key, user_id, account_id, account_number,
              event_type, amount, balance_before, balance_after, currency,
              symbol, ticket_number, reference_id, notes, metadata, created_at
            ) VALUES ($1,$2,$3,$4,$5,'position_cancelled_on_reset',$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,NOW())`,
            [
              generateId(),
              `reset_close:${acc.id}:${nextResetCount}:${pos.id}`,
              acc.userId,
              acc.id,
              acc.accountNumber,
              delta,
              before,
              runningBalance,
              acc.currency,
              pos.symbol,
              pos.ticketNumber,
              String(dealTicket),
              `Position #${pos.ticketNumber} closed during virtual account reset #${nextResetCount}`,
              JSON.stringify({ closePrice, realizedProfit, swap: pos.swap, commission: pos.commission, resetNumber: nextResetCount }),
            ]
          );
          ledgerEntriesCreated += 1;
        }

        // 2. Explicitly cancel all pending orders
        const cancelRes = await client.query(
          `UPDATE orders SET status = 'cancelled', updated_at = NOW()
           WHERE account_id = $1 AND status = 'pending'`,
          [acc.id]
        );
        const cancelledOrdersCount = cancelRes.rowCount ?? 0;

        // 3. Record immutable account_reset adjustment entry to reach targetCapital
        const target = Number(params.targetCapital.toFixed(2));
        const resetAdjustment = Number((target - runningBalance).toFixed(2));
        await client.query(
          `INSERT INTO paper_ledger (
            id, idempotency_key, user_id, account_id, account_number,
            event_type, amount, balance_before, balance_after, currency,
            symbol, ticket_number, reference_id, notes, metadata, created_at
          ) VALUES ($1,$2,$3,$4,$5,'account_reset',$6,$7,$8,$9,NULL,NULL,$10,$11,$12::jsonb,NOW())`,
          [
            generateId(),
            `account_reset:${acc.id}:${nextResetCount}`,
            acc.userId,
            acc.id,
            acc.accountNumber,
            resetAdjustment,
            runningBalance,
            target,
            acc.currency,
            `${acc.id}:reset:${nextResetCount}`,
            `Virtual paper account reset #${nextResetCount} to $${target.toFixed(2)}`,
            JSON.stringify({
              previousBalance: acc.balance,
              balanceAfterPositionCloses: runningBalance,
              targetCapital: target,
              closedPositionsCount: posRes.rows.length,
              cancelledOrdersCount,
              resetNumber: nextResetCount,
            }),
          ]
        );
        ledgerEntriesCreated += 1;

        const updRes = await client.query(
          `UPDATE trading_accounts
           SET balance = $1, credit = 0, equity = $1, margin = 0, free_margin = $1,
               margin_level = 0, initial_capital = $1, reset_count = $2, is_virtual_paper = TRUE,
               updated_at = NOW(), last_synced_at = NOW()
           WHERE id = $3
           RETURNING *`,
          [target, nextResetCount, acc.id]
        );
        await client.query('COMMIT');
        const updatedRow = updRes.rows[0];
        const updatedAccount: TradingAccountRecord = {
          ...acc,
          balance: Number(updatedRow.balance),
          credit: 0,
          equity: Number(updatedRow.equity),
          margin: 0,
          freeMargin: Number(updatedRow.free_margin),
          marginLevel: 0,
          initialCapital: Number(updatedRow.initial_capital),
          resetCount: Number(updatedRow.reset_count),
          isVirtualPaper: true,
          updatedAt: new Date(updatedRow.updated_at).toISOString(),
        };
        return {
          account: updatedAccount,
          closedPositionsCount: posRes.rows.length,
          cancelledOrdersCount,
          ledgerEntriesCreated,
        };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    // Fallback in-memory atomic reset
    const acc = this.state.accounts.find((a) => a.id === params.accountId && a.userId === params.userId);
    if (!acc) throw new Error('Trading account not found.');
    if (acc.adapterType !== 'paper_clearing') {
      throw new Error('Only internal virtual paper accounts can be reset.');
    }

    const nextResetCount = (acc.resetCount ?? 0) + 1;
    let runningBalance = Number(acc.balance.toFixed(2));
    let ledgerEntriesCreated = 0;

    const openPos = this.state.positions.filter((p) => p.accountId === acc.id);
    for (const pos of openPos) {
      const { closePrice, realizedProfit, dealTicket } = params.closePositionInfo(pos);
      const closedAt = new Date().toISOString();
      this.state.history.unshift({
        id: generateId(),
        dealTicket,
        orderTicket: pos.ticketNumber,
        positionTicket: pos.ticketNumber,
        accountId: acc.id,
        userId: acc.userId,
        symbol: pos.symbol,
        side: pos.side,
        entryType: 'out',
        volume: pos.volume,
        openPrice: pos.openPrice,
        closePrice,
        stopLoss: pos.stopLoss,
        takeProfit: pos.takeProfit,
        swap: pos.swap,
        commission: pos.commission,
        profit: realizedProfit,
        comment: `${pos.comment} [reset close #${nextResetCount}]`.trim(),
        openedAt: pos.openedAt,
        closedAt,
      });
      const delta = Number((realizedProfit + pos.swap + pos.commission).toFixed(2));
      const before = runningBalance;
      runningBalance = Number((runningBalance + delta).toFixed(2));
      await this.appendPaperLedgerEntry({
        idempotencyKey: `reset_close:${acc.id}:${nextResetCount}:${pos.id}`,
        userId: acc.userId,
        accountId: acc.id,
        accountNumber: acc.accountNumber,
        eventType: 'position_cancelled_on_reset',
        amount: delta,
        balanceBefore: before,
        balanceAfter: runningBalance,
        currency: acc.currency,
        symbol: pos.symbol,
        ticketNumber: pos.ticketNumber,
        referenceId: String(dealTicket),
        notes: `Position #${pos.ticketNumber} closed during virtual account reset #${nextResetCount}`,
        metadata: { closePrice, realizedProfit, swap: pos.swap, commission: pos.commission, resetNumber: nextResetCount },
      });
      ledgerEntriesCreated += 1;
    }
    this.state.positions = this.state.positions.filter((p) => p.accountId !== acc.id);

    let cancelledOrdersCount = 0;
    for (const o of this.state.orders) {
      if (o.accountId === acc.id && o.status === 'pending') {
        o.status = 'cancelled';
        o.updatedAt = new Date().toISOString();
        cancelledOrdersCount += 1;
      }
    }

    const target = Number(params.targetCapital.toFixed(2));
    const resetAdjustment = Number((target - runningBalance).toFixed(2));
    await this.appendPaperLedgerEntry({
      idempotencyKey: `account_reset:${acc.id}:${nextResetCount}`,
      userId: acc.userId,
      accountId: acc.id,
      accountNumber: acc.accountNumber,
      eventType: 'account_reset',
      amount: resetAdjustment,
      balanceBefore: runningBalance,
      balanceAfter: target,
      currency: acc.currency,
      referenceId: `${acc.id}:reset:${nextResetCount}`,
      notes: `Virtual paper account reset #${nextResetCount} to $${target.toFixed(2)}`,
      metadata: {
        previousBalance: acc.balance,
        balanceAfterPositionCloses: runningBalance,
        targetCapital: target,
        closedPositionsCount: openPos.length,
        cancelledOrdersCount,
        resetNumber: nextResetCount,
      },
    });
    ledgerEntriesCreated += 1;

    acc.balance = target;
    acc.credit = 0;
    acc.equity = target;
    acc.margin = 0;
    acc.freeMargin = target;
    acc.marginLevel = 0;
    acc.initialCapital = target;
    acc.resetCount = nextResetCount;
    acc.isVirtualPaper = true;
    acc.updatedAt = new Date().toISOString();
    this.persistFallback();

    return {
      account: { ...acc },
      closedPositionsCount: openPos.length,
      cancelledOrdersCount,
      ledgerEntriesCreated,
    };
  }

  // ---------------- SETTINGS ----------------
  async getAdminSettings(): Promise<AdminSettingsRecord> {
    const cached = this.getCached<AdminSettingsRecord>('admin:settings');
    if (cached) return cached;
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM admin_settings WHERE id = 1');
      if (res.rows[0]) {
        const r = res.rows[0];
        return this.setCached(
          'admin:settings',
          {
            accountClassificationVisibility: r.account_classification_visibility,
            allowNewRegistrations: r.allow_new_registrations,
            require2faForAdmins: r.require_2fa_for_admins,
            maintenanceMode: r.maintenance_mode,
            maxAccountsPerUser: r.max_accounts_per_user,
            updatedBy: r.updated_by,
            updatedAt: new Date(r.updated_at).toISOString(),
          },
          15_000
        );
      }
    }
    return this.state.adminSettings;
  }

  async updateAdminSettings(
    patch: Partial<AdminSettingsRecord>,
    actorId: string
  ): Promise<AdminSettingsRecord> {
    this.invalidateCache('admin:settings');
    const current = await this.getAdminSettings();
    const updated: AdminSettingsRecord = {
      ...current,
      ...patch,
      updatedBy: actorId,
      updatedAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `UPDATE admin_settings SET
          account_classification_visibility = $1,
          allow_new_registrations = $2,
          require_2fa_for_admins = $3,
          maintenance_mode = $4,
          max_accounts_per_user = $5,
          updated_by = $6,
          updated_at = NOW()
         WHERE id = 1`,
        [
          updated.accountClassificationVisibility,
          updated.allowNewRegistrations,
          updated.require2faForAdmins,
          updated.maintenanceMode,
          updated.maxAccountsPerUser,
          actorId,
        ]
      );
      return updated;
    }
    this.state.adminSettings = updated;
    this.persistFallback();
    return updated;
  }

  async listAppSettings(): Promise<ApplicationSettingRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM application_settings ORDER BY key ASC');
      return res.rows.map((r) => ({
        key: r.key,
        value: r.value,
        description: r.description,
        updatedBy: r.updated_by,
        updatedAt: new Date(r.updated_at).toISOString(),
      }));
    }
    return this.state.appSettings;
  }

  async getAppSetting(key: string): Promise<ApplicationSettingRecord | undefined> {
    const all = await this.listAppSettings();
    return all.find((s) => s.key === key);
  }

  async getPaperTradingConfig(): Promise<{
    defaultVirtualCapital: number;
    stopOutLevelPct: number;
    commissionPerLotUsd: number;
  }> {
    const cached = this.getCached<{
      defaultVirtualCapital: number;
      stopOutLevelPct: number;
      commissionPerLotUsd: number;
    }>('paper:config');
    if (cached) return cached;

    const settings = await this.listAppSettings();
    const byKey = new Map(settings.map((s) => [s.key, s.value]));

    const envCapital = Number(process.env.DEFAULT_VIRTUAL_CAPITAL);
    const dbCapital = Number(byKey.get('default_virtual_capital'));
    const defaultVirtualCapital = Math.max(
      100,
      Math.min(
        10_000_000,
        Number.isFinite(envCapital) && envCapital >= 100
          ? envCapital
          : Number.isFinite(dbCapital) && dbCapital >= 100
            ? dbCapital
            : 10000
      )
    );

    const dbStopOut = Number(byKey.get('paper_stop_out_level_pct'));
    const stopOutLevelPct = Number.isFinite(dbStopOut) && dbStopOut >= 0 && dbStopOut <= 100 ? dbStopOut : 50;

    const dbComm = Number(byKey.get('paper_commission_per_lot_usd'));
    const commissionPerLotUsd = Number.isFinite(dbComm) && dbComm >= 0 && dbComm <= 100 ? dbComm : 3.5;

    return this.setCached(
      'paper:config',
      { defaultVirtualCapital, stopOutLevelPct, commissionPerLotUsd },
      15_000
    );
  }

  async ensureDerivPaperBrokerServer(): Promise<{ broker: BrokerProviderRecord; server: BrokerServerRecord }> {
    let broker = await this.getBrokerByCode('deriv_paper_virtual');
    if (!broker) {
      broker = await this.createBroker({
        code: 'deriv_paper_virtual',
        name: 'Deriv Live Feed (Paper)',
        company: 'METAT5 Internal Paper Clearing',
        adapterType: 'paper_clearing',
        website: 'https://deriv.com',
        requiresApiCredentials: false,
        isActive: true,
      });
    }
    let server = await this.getServerByName('METAT5-Deriv-Virtual');
    if (!server) {
      server = await this.createServer({
        brokerId: broker.id,
        serverName: 'METAT5-Deriv-Virtual',
        displayName: 'METAT5-Deriv-Virtual (Paper)',
        classification: 'demo',
        platform: 'mt5',
        region: 'Global Live Feed',
        endpointUrl: null,
        latencyMs: 12,
        isActive: true,
      });
    }
    return { broker, server };
  }

  async ensureVirtualPaperAccountForUser(
    userId: string,
    displayName: string,
    requestedCapital?: number
  ): Promise<TradingAccountRecord> {
    const existingAccounts = await this.listAccountsByUser(userId);
    const existingVirtual = existingAccounts.find(
      (a) => a.isVirtualPaper && a.adapterType === 'paper_clearing' && a.isActive
    );
    if (existingVirtual) {
      return existingVirtual;
    }

    const existingPaper = existingAccounts.find((a) => a.adapterType === 'paper_clearing' && a.isActive);
    if (existingPaper) {
      return existingPaper;
    }

    const config = await this.getPaperTradingConfig();
    const initialCapital = Math.max(
      100,
      Math.min(
        10_000_000,
        Number.isFinite(requestedCapital) && (requestedCapital ?? 0) >= 100
          ? Number(requestedCapital)
          : config.defaultVirtualCapital
      )
    );
    const { broker, server } = await this.ensureDerivPaperBrokerServer();
    const accountNumber = `90${String(Math.floor(100000 + Math.random() * 899999))}`;
    const account = await this.createAccount({
      userId,
      brokerId: broker.id,
      brokerName: broker.name,
      serverId: server.id,
      serverName: server.serverName,
      adapterType: 'paper_clearing',
      platform: 'mt5',
      metaapiCloudType: null,
      executionEngine: 'NONE',
      accountNumber,
      accountName: `${displayName || 'Trader'} Virtual ($${initialCapital.toLocaleString('en-US')})`,
      actualAccountType: 'demo',
      currency: 'USD',
      leverage: 100,
      balance: initialCapital,
      credit: 0,
      equity: initialCapital,
      margin: 0,
      freeMargin: initialCapital,
      marginLevel: 0,
      connectionStatus: 'connected',
      externalAccountRef: null,
      encryptedCredentials: null,
      isVirtualPaper: true,
      initialCapital,
      resetCount: 0,
      isActive: true,
      isSelected: existingAccounts.length === 0,
    });
    await this.recordInitialPaperCapital(account);
    return account;
  }

  // ---------------- TRADE DERIV AUTHORITATIVE CFD WALLET & RECONCILIATION ----------------
  private mapPgTradeDerivLink(r: any): TradeDerivCfdLinkRecord {
    return {
      id: r.id,
      externalUserId: r.external_user_id,
      userId: r.user_id,
      accountId: r.account_id,
      accountNumber: r.account_number,
      metat5AccountRef: r.metat5_account_ref ?? null,
      cfdAccountId: r.cfd_account_id ?? null,
      accountEnv: r.account_env === 'demo' ? 'demo' : 'real',
      serverName: r.server_name ?? null,
      serverRegion: r.server_region ?? null,
      currency: r.currency,
      authoritativeBalance: Number(r.authoritative_balance ?? 0),
      reservedMargin: Number(r.reserved_margin ?? 0),
      withdrawableAmount: Number(r.withdrawable_amount ?? 0),
      lastReconciledAt: r.last_reconciled_at ? new Date(r.last_reconciled_at).toISOString() : null,
      reconciliationStatus: r.reconciliation_status ?? 'pending',
      lastBrokerEventSeq: Number(r.last_broker_event_seq ?? 0),
      lastBrokerEventAt: r.last_broker_event_at ? new Date(r.last_broker_event_at).toISOString() : null,
      metadata: r.metadata ?? {},
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  private mapPgWalletTransfer(r: any): WalletTransferRecord {
    return Object.freeze({
      id: r.id,
      seqNo: Number(r.seq_no),
      idempotencyKey: r.idempotency_key,
      externalTransferId: r.external_transfer_id ?? null,
      externalUserId: r.external_user_id,
      userId: r.user_id,
      accountId: r.account_id,
      metat5AccountRef: r.metat5_account_ref ?? null,
      sourceAccountRef: r.source_account_ref ?? null,
      destinationAccountRef: r.destination_account_ref ?? null,
      accountEnv: r.account_env === 'demo' ? 'demo' : r.account_env === 'real' ? 'real' : undefined,
      direction: r.direction as 'allocation_in' | 'withdrawal_out',
      amount: Number(r.amount),
      currency: r.currency,
      balanceBefore: Number(r.balance_before),
      balanceAfter: Number(r.balance_after),
      freeMarginBefore: Number(r.free_margin_before ?? 0),
      freeMarginAfter: Number(r.free_margin_after ?? 0),
      status: r.status as 'completed' | 'rejected',
      reason: r.reason ?? null,
      metadata: Object.freeze({ ...(r.metadata ?? {}) }),
      reconciledAt: r.reconciled_at ? new Date(r.reconciled_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
    });
  }

  async ensureTradeDerivCfdBrokerServer(params?: {
    serverName?: string | null;
    serverRegion?: string | null;
    accountEnv?: 'real' | 'demo';
  }): Promise<{ broker: BrokerProviderRecord; server: BrokerServerRecord }> {
    let broker = await this.getBrokerByCode('trade_deriv');
    if (!broker) {
      broker = await this.createBroker({
        code: 'trade_deriv',
        name: 'DERIV SVG LLC',
        company: 'DERIV SVG LLC',
        adapterType: 'trade_deriv_cfd',
        website: 'https://app.dqianalyser.site',
        requiresApiCredentials: false,
        isActive: true,
      });
    } else if (broker.company !== 'DERIV SVG LLC' || broker.name !== 'DERIV SVG LLC') {
      if (this.pool) {
        await this.pool.query(
          `UPDATE broker_providers SET name = 'DERIV SVG LLC', company = 'DERIV SVG LLC', updated_at = NOW() WHERE id = $1`,
          [broker.id]
        );
      }
      broker = { ...broker, name: 'DERIV SVG LLC', company: 'DERIV SVG LLC' };
      const mem = this.state.brokers.find((b) => b.id === broker!.id);
      if (mem) {
        mem.name = 'DERIV SVG LLC';
        mem.company = 'DERIV SVG LLC';
      }
    }
    const desiredServerName = (params?.serverName || '').trim() || 'TRADE-DERIV-CFD';
    const desiredRegion = (params?.serverRegion || '').trim() || '';
    const classification = params?.accountEnv === 'demo' ? 'demo' : 'real';
    let server = await this.getServerByName(desiredServerName);
    if (!server) {
      server = await this.createServer({
        brokerId: broker.id,
        serverName: desiredServerName,
        displayName: desiredServerName,
        classification,
        platform: 'mt5',
        region: desiredRegion || 'Saint Vincent',
        endpointUrl: null,
        latencyMs: 5,
        isActive: true,
      });
    }
    return { broker, server };
  }

  async findAccountByMetat5Ref(metat5AccountRef: string): Promise<TradingAccountRecord | undefined> {
    const clean = metat5AccountRef.trim();
    if (!clean) return undefined;
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
         FROM trading_accounts ta
         JOIN broker_providers bp ON ta.broker_id = bp.id
         JOIN broker_servers bs ON ta.server_id = bs.id
         WHERE ta.metat5_account_ref = $1
         LIMIT 1`,
        [clean]
      );
      return res.rows[0] ? this.mapPgAccount(res.rows[0]) : undefined;
    }
    const found = this.state.accounts.find((a) => a.metat5AccountRef === clean);
    return found ? this.enrichFallbackAccount(found) : undefined;
  }

  async findAccountByCfdAccountId(cfdAccountId: string): Promise<TradingAccountRecord | undefined> {
    const clean = cfdAccountId.trim();
    if (!clean) return undefined;
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
         FROM trading_accounts ta
         JOIN broker_providers bp ON ta.broker_id = bp.id
         JOIN broker_servers bs ON ta.server_id = bs.id
         WHERE ta.cfd_account_id = $1
         LIMIT 1`,
        [clean]
      );
      return res.rows[0] ? this.mapPgAccount(res.rows[0]) : undefined;
    }
    const found = this.state.accounts.find((a) => a.cfdAccountId === clean);
    return found ? this.enrichFallbackAccount(found) : undefined;
  }

  async findAccountByExternalAccountRef(externalAccountRef: string): Promise<TradingAccountRecord | undefined> {
    const clean = externalAccountRef.trim();
    if (!clean) return undefined;
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
         FROM trading_accounts ta
         JOIN broker_providers bp ON ta.broker_id = bp.id
         JOIN broker_servers bs ON ta.server_id = bs.id
         WHERE ta.external_account_ref = $1
         LIMIT 1`,
        [clean]
      );
      return res.rows[0] ? this.mapPgAccount(res.rows[0]) : undefined;
    }
    const found = this.state.accounts.find((a) => a.externalAccountRef === clean);
    return found ? this.enrichFallbackAccount(found) : undefined;
  }

  async getTradeDerivCfdLinkByMetat5Ref(metat5AccountRef: string): Promise<TradeDerivCfdLinkRecord | undefined> {
    const clean = metat5AccountRef.trim();
    if (!clean) return undefined;
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM trade_deriv_cfd_links WHERE metat5_account_ref = $1 LIMIT 1',
        [clean]
      );
      return res.rows[0] ? this.mapPgTradeDerivLink(res.rows[0]) : undefined;
    }
    return this.state.tradeDerivCfdLinks.find((l) => l.metat5AccountRef === clean);
  }

  private async assertTradeDerivAccountOwnership(params: {
    userId: string;
    externalUserId: string;
    metat5AccountRef?: string | null;
    cfdAccountId?: string | null;
    excludeAccountId?: string | null;
  }): Promise<void> {
    const cleanRef = (params.metat5AccountRef || '').trim();
    const cleanCfdId = (params.cfdAccountId || '').trim();

    if (cleanRef) {
      const ownerByRef = await this.findAccountByMetat5Ref(cleanRef);
      if (
        ownerByRef &&
        ownerByRef.id !== params.excludeAccountId &&
        (ownerByRef.userId !== params.userId ||
          (ownerByRef.tradeDerivUserId && ownerByRef.tradeDerivUserId !== params.externalUserId))
      ) {
        throw new AccountOwnershipMismatchError(
          `Account reference ${cleanRef} is already linked to a different user.`
        );
      }
      const linkByRef = await this.getTradeDerivCfdLinkByMetat5Ref(cleanRef);
      if (
        linkByRef &&
        linkByRef.accountId !== params.excludeAccountId &&
        (linkByRef.userId !== params.userId || linkByRef.externalUserId !== params.externalUserId)
      ) {
        throw new AccountOwnershipMismatchError(
          `Account reference ${cleanRef} is already bound to a different user.`
        );
      }
    }

    if (cleanCfdId) {
      const ownerByCfd = await this.findAccountByCfdAccountId(cleanCfdId);
      if (
        ownerByCfd &&
        ownerByCfd.id !== params.excludeAccountId &&
        (ownerByCfd.userId !== params.userId ||
          (ownerByCfd.tradeDerivUserId && ownerByCfd.tradeDerivUserId !== params.externalUserId))
      ) {
        throw new AccountOwnershipMismatchError(
          `CFD account ID ${cleanCfdId} is already linked to a different user.`
        );
      }
    }
  }

  async getTradeDerivCfdLinkByExternalUserId(externalUserId: string): Promise<TradeDerivCfdLinkRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM trade_deriv_cfd_links WHERE external_user_id = $1',
        [externalUserId]
      );
      return res.rows[0] ? this.mapPgTradeDerivLink(res.rows[0]) : undefined;
    }
    return this.state.tradeDerivCfdLinks.find((l) => l.externalUserId === externalUserId);
  }

  async getTradeDerivCfdLinkByAccountId(accountId: string): Promise<TradeDerivCfdLinkRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM trade_deriv_cfd_links WHERE account_id = $1',
        [accountId]
      );
      return res.rows[0] ? this.mapPgTradeDerivLink(res.rows[0]) : undefined;
    }
    return this.state.tradeDerivCfdLinks.find((l) => l.accountId === accountId);
  }

  /**
   * Monotonically advances the persisted broker event sequence cursor so stale
   * or out-of-order events can never move the cursor backwards.
   */
  async recordBrokerEventCursor(externalUserId: string, seq: number): Promise<number> {
    const cleanSeq = Math.max(0, Math.floor(Number.isFinite(seq) ? seq : 0));
    const now = new Date().toISOString();
    if (this.pool) {
      const res = await this.pool.query(
        `UPDATE trade_deriv_cfd_links
         SET last_broker_event_seq = GREATEST(COALESCE(last_broker_event_seq, 0), $1),
             last_broker_event_at = CASE
               WHEN $1 > COALESCE(last_broker_event_seq, 0) THEN $2::timestamptz
               ELSE last_broker_event_at
             END,
             updated_at = $2::timestamptz
         WHERE external_user_id = $3
         RETURNING last_broker_event_seq`,
        [cleanSeq, now, externalUserId]
      );
      return Number(res.rows[0]?.last_broker_event_seq ?? cleanSeq);
    }
    const mem = this.state.tradeDerivCfdLinks.find((l) => l.externalUserId === externalUserId);
    if (!mem) return cleanSeq;
    const prev = Number(mem.lastBrokerEventSeq ?? 0);
    if (cleanSeq > prev) {
      mem.lastBrokerEventSeq = cleanSeq;
      mem.lastBrokerEventAt = now;
      mem.updatedAt = now;
      this.persistFallback();
      return cleanSeq;
    }
    return prev;
  }

  /**
   * Provisions, binds, or retrieves the user's authoritative TRADE DERIV CFD trading account.
   * Persists real broker-supplied account references (metat5AccountRef, cfdAccountId, accountNumber, serverName, serverRegion)
   * and binds pre-existing unlinked trading_accounts rows owned by the same user instead of duplicating them.
   * CRITICAL: Starts strictly at the broker-provided authoritative balance (default 0.00, NEVER fabricated capital).
   */
  private async findBindableTradeDerivAccount(params: {
    userId: string;
    externalUserId: string;
    metat5AccountRef?: string | null;
    cfdAccountId?: string | null;
    accountNumber?: string | null;
  }): Promise<TradingAccountRecord | undefined> {
    const userAccounts = await this.listAccountsByUser(params.userId);
    const eligible = userAccounts.filter(
      (a) =>
        a.userId === params.userId &&
        (!a.tradeDerivUserId || a.tradeDerivUserId === params.externalUserId) &&
        (a.adapterType === 'trade_deriv_cfd' ||
          a.brokerName.toLowerCase().includes('deriv') ||
          (params.accountNumber && a.accountNumber === params.accountNumber))
    );
    if (params.metat5AccountRef) {
      const exactRef = eligible.find((a) => a.metat5AccountRef === params.metat5AccountRef);
      if (exactRef) return exactRef;
    }
    if (params.cfdAccountId) {
      const exactCfd = eligible.find(
        (a) =>
          a.cfdAccountId === params.cfdAccountId &&
          (!params.metat5AccountRef || !a.metat5AccountRef || a.metat5AccountRef === params.metat5AccountRef)
      );
      if (exactCfd) return exactCfd;
    }
    if (params.accountNumber) {
      const exactNum = eligible.find(
        (a) =>
          a.accountNumber === params.accountNumber &&
          (!params.metat5AccountRef || !a.metat5AccountRef || a.metat5AccountRef === params.metat5AccountRef) &&
          (!params.cfdAccountId || !a.cfdAccountId || a.cfdAccountId === params.cfdAccountId)
      );
      if (exactNum) return exactNum;
    }
    if (params.metat5AccountRef) {
      return eligible.find(
        (a) =>
          a.adapterType === 'trade_deriv_cfd' &&
          !a.metat5AccountRef &&
          (!a.tradeDerivUserId || a.tradeDerivUserId === params.externalUserId)
      );
    }
    return (
      eligible.find((a) => a.tradeDerivUserId === params.externalUserId) ??
      eligible.find((a) => a.adapterType === 'trade_deriv_cfd' && !a.metat5AccountRef) ??
      undefined
    );
  }

  private async upsertTradeDerivCfdLink(link: TradeDerivCfdLinkRecord): Promise<TradeDerivCfdLinkRecord> {
    const now = new Date().toISOString();
    if (this.pool) {
      const existingByAcc = await this.getTradeDerivCfdLinkByAccountId(link.accountId);
      const existingByExt = await this.getTradeDerivCfdLinkByExternalUserId(link.externalUserId);
      const existingByRef = link.metat5AccountRef
        ? await this.getTradeDerivCfdLinkByMetat5Ref(link.metat5AccountRef)
        : undefined;
      for (const candidate of [existingByAcc, existingByExt, existingByRef]) {
        if (candidate && candidate.userId !== link.userId) {
          throw new AccountOwnershipMismatchError(
            'Cannot link DERIV SVG LLC account: existing link belongs to a different user.'
          );
        }
        if (candidate && candidate.externalUserId !== link.externalUserId) {
          throw new AccountOwnershipMismatchError(
            'Cannot link DERIV SVG LLC account: existing link belongs to a different external identity.'
          );
        }
      }
      const existing = existingByExt ?? existingByAcc;
      if (existing) {
        const res = await this.pool.query(
          `UPDATE trade_deriv_cfd_links
           SET external_user_id = $1,
               user_id = $2,
               account_id = $3,
               account_number = $4,
               metat5_account_ref = COALESCE($5, metat5_account_ref),
               cfd_account_id = COALESCE($6, cfd_account_id),
               account_env = $7,
               server_name = COALESCE($8, server_name),
               server_region = COALESCE($9, server_region),
               currency = $10,
               authoritative_balance = $11,
               reserved_margin = $12,
               withdrawable_amount = $13,
               reconciliation_status = $14,
               last_reconciled_at = COALESCE($15::timestamptz, last_reconciled_at),
               updated_at = NOW()
           WHERE id = $16
           RETURNING *`,
          [
            link.externalUserId,
            link.userId,
            link.accountId,
            link.accountNumber,
            link.metat5AccountRef ?? null,
            link.cfdAccountId ?? null,
            link.accountEnv,
            link.serverName ?? null,
            link.serverRegion ?? null,
            link.currency,
            link.authoritativeBalance,
            link.reservedMargin,
            link.withdrawableAmount,
            link.reconciliationStatus,
            link.lastReconciledAt ?? null,
            existing.id,
          ]
        );
        return res.rows[0] ? this.mapPgTradeDerivLink(res.rows[0]) : existing;
      }

      await this.pool.query(
        `INSERT INTO trade_deriv_cfd_links (
          id, external_user_id, user_id, account_id, account_number,
          metat5_account_ref, cfd_account_id, account_env, server_name, server_region,
          currency, authoritative_balance, reserved_margin, withdrawable_amount,
          last_reconciled_at, reconciliation_status, metadata
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::timestamptz,$16,$17::jsonb)
        ON CONFLICT (external_user_id) DO UPDATE SET
          account_id = EXCLUDED.account_id,
          account_number = EXCLUDED.account_number,
          metat5_account_ref = COALESCE(EXCLUDED.metat5_account_ref, trade_deriv_cfd_links.metat5_account_ref),
          cfd_account_id = COALESCE(EXCLUDED.cfd_account_id, trade_deriv_cfd_links.cfd_account_id),
          account_env = EXCLUDED.account_env,
          server_name = COALESCE(EXCLUDED.server_name, trade_deriv_cfd_links.server_name),
          server_region = COALESCE(EXCLUDED.server_region, trade_deriv_cfd_links.server_region),
          currency = EXCLUDED.currency,
          authoritative_balance = EXCLUDED.authoritative_balance,
          reserved_margin = EXCLUDED.reserved_margin,
          withdrawable_amount = EXCLUDED.withdrawable_amount,
          last_reconciled_at = COALESCE(EXCLUDED.last_reconciled_at, trade_deriv_cfd_links.last_reconciled_at),
          reconciliation_status = EXCLUDED.reconciliation_status,
          updated_at = NOW()`,
        [
          link.id,
          link.externalUserId,
          link.userId,
          link.accountId,
          link.accountNumber,
          link.metat5AccountRef ?? null,
          link.cfdAccountId ?? null,
          link.accountEnv,
          link.serverName ?? null,
          link.serverRegion ?? null,
          link.currency,
          link.authoritativeBalance,
          link.reservedMargin,
          link.withdrawableAmount,
          link.lastReconciledAt ?? null,
          link.reconciliationStatus,
          JSON.stringify(link.metadata ?? {}),
        ]
      );
      const saved = await this.getTradeDerivCfdLinkByExternalUserId(link.externalUserId);
      return saved ?? link;
    }

    const memConflicts = this.state.tradeDerivCfdLinks.filter(
      (l) =>
        l.externalUserId === link.externalUserId ||
        l.accountId === link.accountId ||
        (link.metat5AccountRef && l.metat5AccountRef === link.metat5AccountRef)
    );
    for (const conflict of memConflicts) {
      if (conflict.userId !== link.userId || conflict.externalUserId !== link.externalUserId) {
        throw new AccountOwnershipMismatchError(
          'Cannot link DERIV SVG LLC account: existing link belongs to a different user.'
        );
      }
    }
    const mem = this.state.tradeDerivCfdLinks.find(
      (l) => l.externalUserId === link.externalUserId || l.accountId === link.accountId
    );
    if (mem) {
      mem.externalUserId = link.externalUserId;
      mem.userId = link.userId;
      mem.accountId = link.accountId;
      mem.accountNumber = link.accountNumber;
      mem.metat5AccountRef = link.metat5AccountRef ?? mem.metat5AccountRef ?? null;
      mem.cfdAccountId = link.cfdAccountId ?? mem.cfdAccountId ?? null;
      mem.accountEnv = link.accountEnv;
      mem.serverName = link.serverName ?? mem.serverName ?? null;
      mem.serverRegion = link.serverRegion ?? mem.serverRegion ?? null;
      mem.currency = link.currency;
      mem.authoritativeBalance = link.authoritativeBalance;
      mem.reservedMargin = link.reservedMargin;
      mem.withdrawableAmount = link.withdrawableAmount;
      mem.reconciliationStatus = link.reconciliationStatus;
      mem.lastReconciledAt = link.lastReconciledAt ?? mem.lastReconciledAt ?? null;
      mem.updatedAt = now;
      this.persistFallback();
      return { ...mem };
    }
    this.state.tradeDerivCfdLinks.push(link);
    this.persistFallback();
    return link;
  }

  async ensureTradeDerivCfdAccountForUser(params: {
    userId: string;
    externalUserId: string;
    displayName: string;
    currency?: string;
    leverage?: number;
    accountRef?: string | null;
    metat5AccountRef?: string | null;
    cfdAccountId?: string | null;
    accountNumber?: string | null;
    serverName?: string | null;
    serverRegion?: string | null;
    marginMode?: string | null;
    isVirtual?: boolean;
    initialBalance?: number | null;
    equity?: number | null;
    margin?: number | null;
    freeMargin?: number | null;
    marginLevel?: number | null;
    withdrawableAmount?: number | null;
    marginReserved?: number | null;
    connectionStatus?: TradingAccountRecord['connectionStatus'];
  }): Promise<{ account: TradingAccountRecord; link: TradeDerivCfdLinkRecord; created: boolean }> {
    const rawCandidateRef = (params.metat5AccountRef || params.accountRef || '').trim();
    const refCheck = rawCandidateRef
      ? validateMetat5AccountRef(rawCandidateRef, { externalUserId: params.externalUserId })
      : null;
    const cleanRef = refCheck && refCheck.ok ? refCheck.value : null;
    const cleanCfdId = (params.cfdAccountId || '').trim() || null;
    const cleanAccountNumber = (params.accountNumber || '').trim() || null;
    const cleanServerName = (params.serverName || '').trim() || null;
    const cleanServerRegion = (params.serverRegion || '').trim() || null;
    const cleanMarginMode = (params.marginMode || 'Hedge').trim() || 'Hedge';
    const accountEnv: 'real' | 'demo' = params.isVirtual ? 'demo' : 'real';
    const now = new Date().toISOString();

    const hasIncomingFinancials =
      (typeof params.initialBalance === 'number' && Number.isFinite(params.initialBalance)) ||
      (typeof params.equity === 'number' && Number.isFinite(params.equity)) ||
      (typeof params.margin === 'number' && Number.isFinite(params.margin)) ||
      (typeof params.freeMargin === 'number' && Number.isFinite(params.freeMargin)) ||
      (typeof params.marginLevel === 'number' && Number.isFinite(params.marginLevel));

    await this.assertTradeDerivAccountOwnership({
      userId: params.userId,
      externalUserId: params.externalUserId,
      metat5AccountRef: cleanRef,
      cfdAccountId: cleanCfdId,
    });

    const existingLink = await this.getTradeDerivCfdLinkByExternalUserId(params.externalUserId);
    if (existingLink && existingLink.userId !== params.userId) {
      throw new AccountOwnershipMismatchError(
        'This DERIV SVG LLC identity is already linked to a different user.'
      );
    }
    let existingAcc = existingLink
      ? await this.getAccountById(existingLink.accountId)
      : await this.findBindableTradeDerivAccount({
          userId: params.userId,
          externalUserId: params.externalUserId,
          metat5AccountRef: cleanRef,
          cfdAccountId: cleanCfdId,
          accountNumber: cleanAccountNumber,
        });

    if (existingAcc) {
      if (
        existingAcc.userId !== params.userId ||
        (existingAcc.tradeDerivUserId && existingAcc.tradeDerivUserId !== params.externalUserId)
      ) {
        throw new AccountOwnershipMismatchError(
          'Existing trading account belongs to a different user or DERIV SVG LLC identity.'
        );
      }
      const nextMetat5Ref = cleanRef || existingAcc.metat5AccountRef || existingLink?.metat5AccountRef || null;
      const nextCfdId = cleanCfdId || existingAcc.cfdAccountId || existingLink?.cfdAccountId || null;
      await this.assertTradeDerivAccountOwnership({
        userId: params.userId,
        externalUserId: params.externalUserId,
        metat5AccountRef: nextMetat5Ref,
        cfdAccountId: nextCfdId,
        excludeAccountId: existingAcc.id,
      });
      const nextAccountNumber = cleanAccountNumber || existingAcc.accountNumber;
      const nextExternalRef = cleanRef || existingAcc.externalAccountRef || nextMetat5Ref || params.externalUserId;
      const nextRegion = cleanServerRegion || existingAcc.serverRegion || existingLink?.serverRegion || null;
      const nextServerName = cleanServerName || existingAcc.serverName;
      const nextDisplayName = params.displayName?.trim() || existingAcc.accountName;
      const nextCurrency = params.currency?.trim().toUpperCase().slice(0, 8) || existingAcc.currency;
      const nextLeverage =
        typeof params.leverage === 'number' && Number.isFinite(params.leverage) && params.leverage > 0
          ? Math.max(1, Math.min(2000, Math.floor(params.leverage)))
          : existingAcc.leverage;

      const patch: Partial<TradingAccountRecord> = {};
      if (nextMetat5Ref && nextMetat5Ref !== existingAcc.metat5AccountRef) {
        patch.metat5AccountRef = nextMetat5Ref;
      }
      if (nextCfdId && nextCfdId !== existingAcc.cfdAccountId) {
        patch.cfdAccountId = nextCfdId;
      }
      if (nextExternalRef !== existingAcc.externalAccountRef) {
        patch.externalAccountRef = nextExternalRef;
      }
      if (existingAcc.tradeDerivUserId !== params.externalUserId) {
        patch.tradeDerivUserId = params.externalUserId;
      }
      if (cleanAccountNumber && cleanAccountNumber !== existingAcc.accountNumber) {
        patch.accountNumber = nextAccountNumber;
      }
      if (nextDisplayName && nextDisplayName !== existingAcc.accountName) {
        patch.accountName = nextDisplayName;
      }
      if (nextRegion && nextRegion !== existingAcc.serverRegion) {
        patch.serverRegion = nextRegion;
      }
      if (params.marginMode && cleanMarginMode !== existingAcc.marginMode) {
        patch.marginMode = cleanMarginMode;
      }
      if (params.currency && nextCurrency !== existingAcc.currency) {
        patch.currency = nextCurrency;
      }
      if (params.leverage && nextLeverage !== existingAcc.leverage) {
        patch.leverage = nextLeverage;
      }
      if (existingAcc.brokerName !== 'DERIV SVG LLC') {
        patch.brokerName = 'DERIV SVG LLC';
        patch.brokerCompany = 'DERIV SVG LLC';
      }
      if (existingAcc.fundingSource !== 'trade_deriv_cfd') {
        patch.fundingSource = 'trade_deriv_cfd';
      }

      if (cleanServerName && cleanServerName !== existingAcc.serverName) {
        const { server } = await this.ensureTradeDerivCfdBrokerServer({
          serverName: cleanServerName,
          serverRegion: nextRegion,
          accountEnv,
        });
        patch.serverId = server.id;
        patch.serverName = server.serverName;
      }

      const nextBalance =
        typeof params.initialBalance === 'number' && Number.isFinite(params.initialBalance) && params.initialBalance >= 0
          ? Number(params.initialBalance.toFixed(2))
          : existingAcc.balance;
      const nextMargin =
        typeof params.margin === 'number' && Number.isFinite(params.margin) && params.margin >= 0
          ? Number(params.margin.toFixed(2))
          : existingAcc.margin;
      const nextReserved =
        typeof params.marginReserved === 'number' && Number.isFinite(params.marginReserved) && params.marginReserved >= 0
          ? Number(params.marginReserved.toFixed(2))
          : typeof params.margin === 'number' && Number.isFinite(params.margin) && params.margin >= 0
            ? Number(params.margin.toFixed(2))
            : existingAcc.marginReserved ?? nextMargin;
      const nextEquity =
        typeof params.equity === 'number' && Number.isFinite(params.equity)
          ? Number(params.equity.toFixed(2))
          : typeof params.initialBalance === 'number' && Number.isFinite(params.initialBalance)
            ? nextBalance
            : existingAcc.equity;
      const nextFreeMargin =
        typeof params.freeMargin === 'number' && Number.isFinite(params.freeMargin)
          ? Number(params.freeMargin.toFixed(2))
          : typeof params.initialBalance === 'number' && Number.isFinite(params.initialBalance)
            ? Math.max(0, Number((nextEquity - nextMargin).toFixed(2)))
            : existingAcc.freeMargin;
      const nextMarginLevel =
        typeof params.marginLevel === 'number' && Number.isFinite(params.marginLevel)
          ? Number(params.marginLevel.toFixed(2))
          : nextMargin > 0
            ? Number(((nextEquity / nextMargin) * 100).toFixed(2))
            : existingAcc.marginLevel;
      const nextWithdrawable =
        typeof params.withdrawableAmount === 'number' && Number.isFinite(params.withdrawableAmount) && params.withdrawableAmount >= 0
          ? Number(params.withdrawableAmount.toFixed(2))
          : typeof params.initialBalance === 'number' && Number.isFinite(params.initialBalance)
            ? Math.max(0, Number((nextBalance - nextReserved).toFixed(2)))
            : existingAcc.withdrawableAmount ?? 0;

      if (hasIncomingFinancials) {
        if (typeof params.initialBalance === 'number' && Number.isFinite(params.initialBalance)) {
          patch.balance = nextBalance;
        }
        if (typeof params.equity === 'number' && Number.isFinite(params.equity)) {
          patch.equity = nextEquity;
        } else if (typeof params.initialBalance === 'number' && Number.isFinite(params.initialBalance)) {
          patch.equity = nextEquity;
        }
        if (typeof params.margin === 'number' && Number.isFinite(params.margin)) {
          patch.margin = nextMargin;
          patch.marginReserved = nextReserved;
        } else if (typeof params.marginReserved === 'number' && Number.isFinite(params.marginReserved)) {
          patch.marginReserved = nextReserved;
        }
        if (typeof params.freeMargin === 'number' && Number.isFinite(params.freeMargin)) {
          patch.freeMargin = nextFreeMargin;
        } else if (typeof params.initialBalance === 'number' && Number.isFinite(params.initialBalance)) {
          patch.freeMargin = nextFreeMargin;
        }
        if (typeof params.marginLevel === 'number' && Number.isFinite(params.marginLevel)) {
          patch.marginLevel = nextMarginLevel;
        }
        if (typeof params.withdrawableAmount === 'number' && Number.isFinite(params.withdrawableAmount)) {
          patch.withdrawableAmount = nextWithdrawable;
        }
        patch.walletSyncedAt = now;
        patch.lastSyncedAt = now;
      }

      if (params.connectionStatus) {
        if (params.connectionStatus !== existingAcc.connectionStatus) {
          patch.connectionStatus = params.connectionStatus;
        }
      } else if (existingAcc.connectionStatus === 'connecting' && (nextMetat5Ref || hasIncomingFinancials)) {
        patch.connectionStatus = 'connected';
      }

      const hydratedAcc =
        Object.keys(patch).length > 0
          ? (await this.updateAccount(existingAcc.id, patch)) ?? existingAcc
          : existingAcc;

      const resolvedEnv: 'real' | 'demo' =
        params.isVirtual !== undefined
          ? accountEnv
          : existingLink?.accountEnv ?? (hydratedAcc.actualAccountType === 'demo' ? 'demo' : 'real');

      const linkCandidate: TradeDerivCfdLinkRecord = {
        id: existingLink?.id ?? generateId(),
        externalUserId: params.externalUserId,
        userId: params.userId,
        accountId: hydratedAcc.id,
        accountNumber: hydratedAcc.accountNumber,
        metat5AccountRef: nextMetat5Ref,
        cfdAccountId: nextCfdId,
        accountEnv: resolvedEnv,
        serverName: hydratedAcc.serverName,
        serverRegion: hydratedAcc.serverRegion ?? nextRegion,
        currency: hydratedAcc.currency,
        authoritativeBalance: hydratedAcc.balance,
        reservedMargin: hydratedAcc.marginReserved ?? hydratedAcc.margin,
        withdrawableAmount: hydratedAcc.withdrawableAmount ?? hydratedAcc.freeMargin,
        lastReconciledAt: nextMetat5Ref || hasIncomingFinancials ? now : existingLink?.lastReconciledAt ?? null,
        reconciliationStatus: nextMetat5Ref ? 'reconciled' : existingLink?.reconciliationStatus ?? 'pending',
        metadata: existingLink?.metadata ?? { source: 'trade_deriv_sso_bind' },
        createdAt: existingLink?.createdAt ?? now,
        updatedAt: now,
      };

      const needsLinkUpsert =
        !existingLink ||
        existingLink.accountId !== linkCandidate.accountId ||
        (nextMetat5Ref && nextMetat5Ref !== existingLink.metat5AccountRef) ||
        (nextCfdId && nextCfdId !== existingLink.cfdAccountId) ||
        linkCandidate.accountNumber !== existingLink.accountNumber ||
        linkCandidate.serverName !== existingLink.serverName ||
        (linkCandidate.serverRegion && linkCandidate.serverRegion !== existingLink.serverRegion) ||
        linkCandidate.accountEnv !== existingLink.accountEnv ||
        hasIncomingFinancials;

      const hydratedLink = needsLinkUpsert
        ? await this.upsertTradeDerivCfdLink(linkCandidate)
        : existingLink;

      return { account: hydratedAcc, link: hydratedLink, created: false };
    }

    const currency = (params.currency || 'USD').trim().toUpperCase().slice(0, 8);
    const leverage = Math.max(1, Math.min(2000, params.leverage ?? 100));
    const { broker, server } = await this.ensureTradeDerivCfdBrokerServer({
      serverName: cleanServerName,
      serverRegion: cleanServerRegion,
      accountEnv,
    });
    const resolvedAccountNumber =
      cleanAccountNumber || `TD${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    const initialBalance =
      typeof params.initialBalance === 'number' && Number.isFinite(params.initialBalance) && params.initialBalance >= 0
        ? Number(params.initialBalance.toFixed(2))
        : 0;
    const margin =
      typeof params.margin === 'number' && Number.isFinite(params.margin) && params.margin >= 0
        ? Number(params.margin.toFixed(2))
        : typeof params.marginReserved === 'number' && Number.isFinite(params.marginReserved) && params.marginReserved >= 0
          ? Number(params.marginReserved.toFixed(2))
          : 0;
    const reserved =
      typeof params.marginReserved === 'number' && Number.isFinite(params.marginReserved) && params.marginReserved >= 0
        ? Number(params.marginReserved.toFixed(2))
        : margin;
    const equity =
      typeof params.equity === 'number' && Number.isFinite(params.equity)
        ? Number(params.equity.toFixed(2))
        : initialBalance;
    const freeMargin =
      typeof params.freeMargin === 'number' && Number.isFinite(params.freeMargin)
        ? Number(params.freeMargin.toFixed(2))
        : Math.max(0, Number((equity - margin).toFixed(2)));
    const marginLevel =
      typeof params.marginLevel === 'number' && Number.isFinite(params.marginLevel)
        ? Number(params.marginLevel.toFixed(2))
        : margin > 0
          ? Number(((equity / margin) * 100).toFixed(2))
          : 0;
    const withdrawable =
      typeof params.withdrawableAmount === 'number' && Number.isFinite(params.withdrawableAmount) && params.withdrawableAmount >= 0
        ? Number(params.withdrawableAmount.toFixed(2))
        : Math.max(0, Number((initialBalance - reserved).toFixed(2)));

    const account = await this.createAccount({
      userId: params.userId,
      brokerId: broker.id,
      brokerName: 'DERIV SVG LLC',
      brokerCompany: 'DERIV SVG LLC',
      serverId: server.id,
      serverName: server.serverName,
      serverRegion: cleanServerRegion || server.region || null,
      marginMode: cleanMarginMode,
      adapterType: 'trade_deriv_cfd',
      platform: 'mt5',
      metaapiCloudType: null,
      executionEngine: 'NONE',
      accountNumber: resolvedAccountNumber,
      accountName: (params.displayName || 'Trader').trim(),
      actualAccountType: accountEnv,
      currency,
      leverage,
      balance: initialBalance,
      credit: 0,
      equity,
      margin,
      freeMargin,
      marginLevel,
      connectionStatus: params.connectionStatus ?? 'connected',
      externalAccountRef: cleanRef || params.externalUserId,
      metat5AccountRef: cleanRef,
      cfdAccountId: cleanCfdId,
      encryptedCredentials: null,
      isVirtualPaper: accountEnv === 'demo',
      initialCapital: initialBalance,
      resetCount: 0,
      marginReserved: reserved,
      withdrawableAmount: withdrawable,
      tradeDerivUserId: params.externalUserId,
      walletSyncedAt: hasIncomingFinancials || cleanRef ? now : null,
      fundingSource: 'trade_deriv_cfd',
      isActive: true,
      isSelected: true,
    });

    const link: TradeDerivCfdLinkRecord = {
      id: generateId(),
      externalUserId: params.externalUserId,
      userId: params.userId,
      accountId: account.id,
      accountNumber: account.accountNumber,
      metat5AccountRef: cleanRef,
      cfdAccountId: cleanCfdId,
      accountEnv,
      serverName: server.serverName,
      serverRegion: cleanServerRegion || server.region || null,
      currency,
      authoritativeBalance: initialBalance,
      reservedMargin: reserved,
      withdrawableAmount: withdrawable,
      lastReconciledAt: cleanRef || hasIncomingFinancials ? now : null,
      reconciliationStatus: cleanRef ? 'reconciled' : 'pending',
      metadata: { source: 'trade_deriv_sso' },
      createdAt: now,
      updatedAt: now,
    };

    const savedLink = await this.upsertTradeDerivCfdLink(link);
    return { account, link: savedLink, created: true };
  }

  /**
   * Synchronizes authoritative TradeDeriv snapshot metadata & references into both
   * trading_accounts and trade_deriv_cfd_links without fabricating placeholders.
   */
  async syncTradeDerivAccountSnapshot(params: {
    userId?: string;
    accountId: string;
    externalUserId: string;
    metat5AccountRef?: string | null;
    cfdAccountId?: string | null;
    accountNumber?: string | null;
    fullName?: string | null;
    serverName?: string | null;
    serverRegion?: string | null;
    marginMode?: string | null;
    accountEnv?: 'real' | 'demo';
    currency?: string | null;
    leverage?: number | null;
    balance?: number | null;
    equity?: number | null;
    margin?: number | null;
    freeMargin?: number | null;
    marginLevel?: number | null;
    withdrawableAmount?: number | null;
    marginReserved?: number | null;
    connectionStatus?: TradingAccountRecord['connectionStatus'];
    reconciliationStatus?: 'pending' | 'reconciled' | 'drift_detected' | 'halted';
    sourceUpdatedAt?: string | null;
  }): Promise<{ account: TradingAccountRecord | undefined; link: TradeDerivCfdLinkRecord | undefined }> {
    const existingAcc = await this.getAccountById(params.accountId);
    if (!existingAcc) return { account: undefined, link: undefined };
    if (params.userId && existingAcc.userId !== params.userId) {
      throw new AccountOwnershipMismatchError(
        'Cannot synchronize snapshot: account does not belong to this user.'
      );
    }
    if (existingAcc.tradeDerivUserId && existingAcc.tradeDerivUserId !== params.externalUserId) {
      throw new AccountOwnershipMismatchError(
        'Cannot synchronize snapshot: account is bound to a different DERIV SVG LLC user.'
      );
    }
    const existingLinkByAcc = await this.getTradeDerivCfdLinkByAccountId(params.accountId);
    const existingLinkByExt = await this.getTradeDerivCfdLinkByExternalUserId(params.externalUserId);
    if (existingLinkByAcc && existingLinkByAcc.userId !== existingAcc.userId) {
      throw new AccountOwnershipMismatchError(
        'Cannot synchronize snapshot: existing account link belongs to a different user.'
      );
    }
    if (existingLinkByExt && existingLinkByExt.userId !== existingAcc.userId) {
      throw new AccountOwnershipMismatchError(
        'Cannot synchronize snapshot: DERIV SVG LLC identity is linked to a different user.'
      );
    }
    const existingLink =
      existingLinkByAcc ??
      (existingLinkByExt && existingLinkByExt.accountId === existingAcc.id ? existingLinkByExt : undefined);

    const incomingRefCheck = params.metat5AccountRef?.trim()
      ? validateMetat5AccountRef(params.metat5AccountRef.trim(), { externalUserId: params.externalUserId })
      : null;
    const existingAccRefCheck = existingAcc.metat5AccountRef
      ? validateMetat5AccountRef(existingAcc.metat5AccountRef, { externalUserId: params.externalUserId })
      : null;
    const existingLinkRefCheck = existingLink?.metat5AccountRef
      ? validateMetat5AccountRef(existingLink.metat5AccountRef, { externalUserId: params.externalUserId })
      : null;
    const nextMetat5Ref =
      (incomingRefCheck && incomingRefCheck.ok ? incomingRefCheck.value : null) ||
      (existingAccRefCheck && existingAccRefCheck.ok ? existingAccRefCheck.value : null) ||
      (existingLinkRefCheck && existingLinkRefCheck.ok ? existingLinkRefCheck.value : null) ||
      null;
    const nextCfdId = params.cfdAccountId?.trim() || existingAcc.cfdAccountId || existingLink?.cfdAccountId || null;
    await this.assertTradeDerivAccountOwnership({
      userId: existingAcc.userId,
      externalUserId: params.externalUserId,
      metat5AccountRef: nextMetat5Ref,
      cfdAccountId: nextCfdId,
      excludeAccountId: existingAcc.id,
    });
    const nextAccountNumber = params.accountNumber?.trim() || existingAcc.accountNumber;
    const nextExternalRef = nextMetat5Ref || existingAcc.externalAccountRef || params.externalUserId;
    const nextName = params.fullName?.trim() || existingAcc.accountName;
    const nextCurrency = params.currency?.trim().toUpperCase().slice(0, 8) || existingAcc.currency;
    const nextRegion = params.serverRegion?.trim() || existingAcc.serverRegion || existingLink?.serverRegion || null;
    const nextMarginMode = params.marginMode?.trim() || existingAcc.marginMode || 'Hedge';
    const nextEnv = params.accountEnv ?? existingLink?.accountEnv ?? (existingAcc.actualAccountType === 'demo' ? 'demo' : 'real');
    const now = new Date().toISOString();

    let serverId = existingAcc.serverId;
    let resolvedServerName = existingAcc.serverName;
    if (params.serverName?.trim() && params.serverName.trim() !== existingAcc.serverName) {
      const { server } = await this.ensureTradeDerivCfdBrokerServer({
        serverName: params.serverName.trim(),
        serverRegion: nextRegion,
        accountEnv: nextEnv,
      });
      serverId = server.id;
      resolvedServerName = server.serverName;
    }

    const patch: Partial<TradingAccountRecord> = {
      metat5AccountRef: nextMetat5Ref,
      cfdAccountId: nextCfdId,
      externalAccountRef: nextExternalRef,
      tradeDerivUserId: params.externalUserId,
      accountNumber: nextAccountNumber,
      accountName: nextName,
      currency: nextCurrency,
      serverId,
      serverName: resolvedServerName,
      serverRegion: nextRegion,
      marginMode: nextMarginMode,
      brokerName: 'DERIV SVG LLC',
      brokerCompany: 'DERIV SVG LLC',
      fundingSource: 'trade_deriv_cfd',
      connectionStatus: params.connectionStatus ?? 'connected',
      walletSyncedAt: now,
      lastSyncedAt: now,
    };

    if (typeof params.leverage === 'number' && Number.isFinite(params.leverage) && params.leverage > 0) {
      patch.leverage = Math.max(1, Math.min(2000, Math.floor(params.leverage)));
    }

    const existingSyncedMs = existingAcc.walletSyncedAt ? Date.parse(existingAcc.walletSyncedAt) : NaN;
    const incomingSourceMs = params.sourceUpdatedAt ? Date.parse(params.sourceUpdatedAt) : NaN;
    const isStaleIncomingSnapshot =
      Number.isFinite(existingSyncedMs) &&
      Number.isFinite(incomingSourceMs) &&
      incomingSourceMs < existingSyncedMs;

    const hasBalance =
      !isStaleIncomingSnapshot && typeof params.balance === 'number' && Number.isFinite(params.balance);
    const nextBalance = hasBalance ? Number(params.balance!.toFixed(2)) : existingAcc.balance;

    if (hasBalance) {
      patch.balance = nextBalance;
    }

    const hasMargin =
      !isStaleIncomingSnapshot && typeof params.margin === 'number' && Number.isFinite(params.margin);
    const hasReserved =
      !isStaleIncomingSnapshot &&
      typeof params.marginReserved === 'number' &&
      Number.isFinite(params.marginReserved);
    const nextMargin = hasMargin
      ? Number(Math.max(0, params.margin!).toFixed(2))
      : hasReserved
        ? Number(Math.max(0, params.marginReserved!).toFixed(2))
        : existingAcc.margin;
    const nextReserved = hasReserved
      ? Number(Math.max(0, params.marginReserved!).toFixed(2))
      : hasMargin
        ? nextMargin
        : existingAcc.marginReserved ?? existingAcc.margin;

    if (hasMargin || hasReserved) {
      patch.margin = nextMargin;
      patch.marginReserved = nextReserved;
    }

    const hasEquity =
      !isStaleIncomingSnapshot && typeof params.equity === 'number' && Number.isFinite(params.equity);
    const nextEquity = hasEquity
      ? Number(params.equity!.toFixed(2))
      : hasBalance
        ? nextBalance
        : existingAcc.equity;
    if (hasEquity || hasBalance) {
      patch.equity = nextEquity;
    }

    const hasFreeMargin =
      !isStaleIncomingSnapshot &&
      typeof params.freeMargin === 'number' &&
      Number.isFinite(params.freeMargin);
    const nextFreeMargin = hasFreeMargin
      ? Number(params.freeMargin!.toFixed(2))
      : hasBalance || hasEquity || hasMargin
        ? Math.max(0, Number((nextEquity - nextMargin).toFixed(2)))
        : existingAcc.freeMargin;
    if (hasFreeMargin || hasBalance || hasEquity || hasMargin) {
      patch.freeMargin = nextFreeMargin;
    }

    const hasMarginLevel =
      !isStaleIncomingSnapshot &&
      typeof params.marginLevel === 'number' &&
      Number.isFinite(params.marginLevel);
    if (hasMarginLevel) {
      patch.marginLevel = Number(params.marginLevel!.toFixed(2));
    } else if ((hasEquity || hasBalance || hasMargin) && nextMargin > 0) {
      patch.marginLevel = Number(((nextEquity / nextMargin) * 100).toFixed(2));
    }

    const hasWithdrawable =
      !isStaleIncomingSnapshot &&
      typeof params.withdrawableAmount === 'number' &&
      Number.isFinite(params.withdrawableAmount);
    if (hasWithdrawable) {
      patch.withdrawableAmount = Number(Math.max(0, params.withdrawableAmount!).toFixed(2));
    } else if (hasBalance || hasReserved || hasMargin) {
      patch.withdrawableAmount = Math.max(0, Number((nextBalance - nextReserved).toFixed(2)));
    }

    const updatedAcc = await this.updateAccount(existingAcc.id, patch);

    const authBal = hasBalance
      ? nextBalance
      : existingLink?.authoritativeBalance ?? updatedAcc?.balance ?? existingAcc.balance;
    const resMargin = hasReserved || hasMargin
      ? nextReserved
      : existingLink?.reservedMargin ?? updatedAcc?.marginReserved ?? existingAcc.margin;
    const wd = hasWithdrawable
      ? Number(Math.max(0, params.withdrawableAmount!).toFixed(2))
      : existingLink?.withdrawableAmount ?? updatedAcc?.withdrawableAmount ?? Math.max(0, Number((authBal - resMargin).toFixed(2)));
    const status =
      params.reconciliationStatus ??
      (nextMetat5Ref ? 'reconciled' : existingLink?.reconciliationStatus ?? 'pending');

    const linkCandidate: TradeDerivCfdLinkRecord = {
      id: existingLink?.id ?? generateId(),
      externalUserId: params.externalUserId,
      userId: existingAcc.userId,
      accountId: existingAcc.id,
      accountNumber: nextAccountNumber,
      metat5AccountRef: nextMetat5Ref,
      cfdAccountId: nextCfdId,
      accountEnv: nextEnv,
      serverName: resolvedServerName,
      serverRegion: nextRegion,
      currency: nextCurrency,
      authoritativeBalance: authBal,
      reservedMargin: resMargin,
      withdrawableAmount: wd,
      lastReconciledAt: now,
      reconciliationStatus: status,
      metadata: existingLink?.metadata ?? { source: 'trade_deriv_snapshot_sync' },
      createdAt: existingLink?.createdAt ?? now,
      updatedAt: now,
    };

    const updatedLink = await this.upsertTradeDerivCfdLink(linkCandidate);
    return { account: updatedAcc, link: updatedLink };
  }

  /**
   * Hydrates multiple authoritative TradeDeriv CFD account snapshots for a single user.
   * Respects Postgres unique constraints: ONLY the single primary account row (preferring
   * the funded real account with valid metat5_account_ref) holds trade_deriv_user_id and
   * the trade_deriv_cfd_links row. Secondary rows retain trade_deriv_user_id = null while
   * keeping their real metat5_account_ref, cfd_account_id, server_name, and balances.
   */
  async syncTradeDerivAccountsForUser(params: {
    userId: string;
    externalUserId: string;
    displayName: string;
    snapshots: Array<{
      metat5AccountRef?: string | null;
      accountRef?: string | null;
      cfdAccountId?: string | null;
      accountNumber?: string | null;
      accountName?: string | null;
      label?: string | null;
      fullName?: string | null;
      serverName?: string | null;
      serverRegion?: string | null;
      marginMode?: string | null;
      accountEnv?: 'real' | 'demo';
      isVirtual?: boolean;
      currency?: string | null;
      leverage?: number | null;
      allocatedBalance: number;
      equity?: number | null;
      usedMargin?: number | null;
      reservedMargin?: number | null;
      freeMargin?: number | null;
      availableBalance?: number | null;
      marginLevel?: number | null;
    }>;
    preferredAccountRef?: string | null;
    preferredAccountEnv?: 'real' | 'demo';
    preferredServerName?: string | null;
    reconciliationStatus?: 'pending' | 'reconciled' | 'drift_detected' | 'halted';
  }): Promise<{
    accounts: TradingAccountRecord[];
    primaryAccount: TradingAccountRecord | null;
    selectedAccount: TradingAccountRecord | null;
    link: TradeDerivCfdLinkRecord | null;
  }> {
    const validSnaps = params.snapshots.filter(
      (s) => typeof s.allocatedBalance === 'number' && Number.isFinite(s.allocatedBalance) && s.allocatedBalance >= 0
    );
    if (validSnaps.length === 0) {
      return { accounts: [], primaryAccount: null, selectedAccount: null, link: null };
    }

    const now = new Date().toISOString();
    const resolveValidRef = (raw?: string | null): string | null => {
      const candidate = (raw || '').trim();
      if (!candidate) return null;
      const check = validateMetat5AccountRef(candidate, { externalUserId: params.externalUserId });
      return check.ok ? check.value : null;
    };

    // Rank snapshots to determine the single primary account holding trade_deriv_user_id + link
    const ranked = validSnaps
      .map((snap, idx) => ({ snap, idx, ref: resolveValidRef(snap.metat5AccountRef ?? snap.accountRef) }))
      .sort((a, b) => {
        const aReal = a.snap.isVirtual === true || a.snap.accountEnv === 'demo' ? 0 : 1;
        const bReal = b.snap.isVirtual === true || b.snap.accountEnv === 'demo' ? 0 : 1;
        if (aReal !== bReal) return bReal - aReal;
        const aFunded = a.snap.allocatedBalance > 0 ? 1 : 0;
        const bFunded = b.snap.allocatedBalance > 0 ? 1 : 0;
        if (aFunded !== bFunded) return bFunded - aFunded;
        if (params.preferredAccountRef) {
          const pref = params.preferredAccountRef.trim();
          const aMatch =
            a.ref === pref || a.snap.cfdAccountId === pref || a.snap.accountNumber === pref ? 1 : 0;
          const bMatch =
            b.ref === pref || b.snap.cfdAccountId === pref || b.snap.accountNumber === pref ? 1 : 0;
          if (aMatch !== bMatch) return bMatch - aMatch;
        }
        const aHasRef = a.ref ? 1 : 0;
        const bHasRef = b.ref ? 1 : 0;
        if (aHasRef !== bHasRef) return bHasRef - aHasRef;
        return b.snap.allocatedBalance - a.snap.allocatedBalance;
      });

    // If preferredAccountRef pointed to a 0.00 account while another real account is funded,
    // still expose the highest funded account as fundedAccount and primary only if preferred had no funds.
    const primaryIdx = ranked[0].idx;
    const prefTrimmed = (params.preferredAccountRef || '').trim();
    const preferredMatchIdx = prefTrimmed
      ? validSnaps.findIndex((s) => {
          const r = resolveValidRef(s.metat5AccountRef ?? s.accountRef);
          return r === prefTrimmed || s.cfdAccountId === prefTrimmed || s.accountNumber === prefTrimmed;
        })
      : -1;
    const preferredSnap = preferredMatchIdx >= 0 ? validSnaps[preferredMatchIdx] : null;
    const preferredIsDemo = Boolean(
      params.preferredAccountEnv === 'demo' ||
        (preferredSnap &&
          (preferredSnap.isVirtual === true ||
            preferredSnap.accountEnv === 'demo' ||
            /demo/i.test(preferredSnap.serverName || '')))
    );
    const desiredServer = (params.preferredServerName || '').trim().toLowerCase();
    const envMatchIdx =
      preferredMatchIdx < 0 && params.preferredAccountEnv
        ? validSnaps.findIndex((s) => {
            const isDemo = s.isVirtual === true || s.accountEnv === 'demo' || /demo/i.test(s.serverName || '');
            const envOk = isDemo === (params.preferredAccountEnv === 'demo');
            if (!envOk) return false;
            return desiredServer ? (s.serverName || '').trim().toLowerCase() === desiredServer : true;
          })
        : -1;
    const envFallbackIdx =
      preferredMatchIdx < 0 && envMatchIdx < 0 && params.preferredAccountEnv
        ? validSnaps.findIndex((s) => {
            const isDemo = s.isVirtual === true || s.accountEnv === 'demo' || /demo/i.test(s.serverName || '');
            return isDemo === (params.preferredAccountEnv === 'demo');
          })
        : -1;
    const hasFundedReal = validSnaps.some(
      (s) => s.isVirtual !== true && s.accountEnv !== 'demo' && s.allocatedBalance > 0
    );
    // Respect exact user-requested Demo account (even at 0.00 balance) or funded Real account;
    // only fall back to highest funded Real account when no Demo/ref match exists or a 0.00 Real placeholder was preferred.
    const selectedIdx =
      preferredMatchIdx >= 0 &&
      (preferredIsDemo || (preferredSnap && preferredSnap.allocatedBalance > 0) || !hasFundedReal)
        ? preferredMatchIdx
        : envMatchIdx >= 0
          ? envMatchIdx
          : envFallbackIdx >= 0
            ? envFallbackIdx
            : primaryIdx;
    const existingAccounts = await this.listAccountsByUser(params.userId);
    const existingLink = await this.getTradeDerivCfdLinkByExternalUserId(params.externalUserId);
    if (existingLink && existingLink.userId !== params.userId) {
      throw new AccountOwnershipMismatchError(
        'This DERIV SVG LLC identity is already linked to a different user.'
      );
    }

    // Fail closed before mutating anything if any incoming ref/cfdId belongs to another user
    for (const snap of validSnaps) {
      const ref = resolveValidRef(snap.metat5AccountRef ?? snap.accountRef);
      const cfdId = (snap.cfdAccountId || '').trim() || null;
      await this.assertTradeDerivAccountOwnership({
        userId: params.userId,
        externalUserId: params.externalUserId,
        metat5AccountRef: ref,
        cfdAccountId: cfdId,
      });
    }

    const usedAccountIds = new Set<string>();
    const syncedAccounts: TradingAccountRecord[] = [];
    let primaryAccount: TradingAccountRecord | null = null;
    let selectedAccount: TradingAccountRecord | null = null;
    let primaryLink: TradeDerivCfdLinkRecord | null = null;

    // Pre-assign matching existing accounts (strictly within userId & compatible externalUserId/refs)
    const matchedIds = new Map<number, TradingAccountRecord>();
    for (let i = 0; i < validSnaps.length; i++) {
      const snap = validSnaps[i];
      const ref = resolveValidRef(snap.metat5AccountRef ?? snap.accountRef);
      const cfdId = (snap.cfdAccountId || '').trim() || null;
      const acctNum = (snap.accountNumber || '').trim() || null;
      const compatible = (a: TradingAccountRecord) =>
        !usedAccountIds.has(a.id) &&
        a.userId === params.userId &&
        (!a.tradeDerivUserId || a.tradeDerivUserId === params.externalUserId);
      const match =
        (ref ? existingAccounts.find((a) => compatible(a) && a.metat5AccountRef === ref) : undefined) ??
        (cfdId
          ? existingAccounts.find(
              (a) =>
                compatible(a) &&
                a.cfdAccountId === cfdId &&
                (!ref || !a.metat5AccountRef || a.metat5AccountRef === ref)
            )
          : undefined) ??
        (acctNum
          ? existingAccounts.find(
              (a) =>
                compatible(a) &&
                a.accountNumber === acctNum &&
                (!ref || !a.metat5AccountRef || a.metat5AccountRef === ref) &&
                (!cfdId || !a.cfdAccountId || a.cfdAccountId === cfdId)
            )
          : undefined);
      if (match) {
        matchedIds.set(i, match);
        usedAccountIds.add(match.id);
      }
    }

    // Only reuse an unlinked placeholder TD... row for the primary snapshot if it wasn't already matched
    if (!matchedIds.has(primaryIdx)) {
      const placeholder =
        (existingLink
          ? existingAccounts.find(
              (a) =>
                !usedAccountIds.has(a.id) &&
                a.userId === params.userId &&
                (!a.tradeDerivUserId || a.tradeDerivUserId === params.externalUserId) &&
                a.id === existingLink.accountId &&
                !a.metat5AccountRef &&
                /^TD\d+$/i.test(a.accountNumber)
            )
          : undefined) ??
        existingAccounts.find(
          (a) =>
            !usedAccountIds.has(a.id) &&
            a.userId === params.userId &&
            (!a.tradeDerivUserId || a.tradeDerivUserId === params.externalUserId) &&
            a.adapterType === 'trade_deriv_cfd' &&
            !a.metat5AccountRef &&
            !a.cfdAccountId &&
            a.balance === 0 &&
            /^TD\d+$/i.test(a.accountNumber)
        );
      if (placeholder) {
        matchedIds.set(primaryIdx, placeholder);
        usedAccountIds.add(placeholder.id);
      }
    }

    // Ensure unique trade_deriv_user_id: clear old holder if primary is moving to a different row
    const targetPrimaryExisting = matchedIds.get(primaryIdx);
    for (const acc of existingAccounts) {
      if (
        acc.tradeDerivUserId === params.externalUserId &&
        (!targetPrimaryExisting || acc.id !== targetPrimaryExisting.id)
      ) {
        await this.updateAccount(acc.id, { tradeDerivUserId: null });
      }
    }

    // Process secondary rows first, then primary row so link points at final primary
    const orderedIndices = [
      ...validSnaps.map((_, idx) => idx).filter((idx) => idx !== primaryIdx),
      primaryIdx,
    ];

    for (const idx of orderedIndices) {
      const snap = validSnaps[idx];
      const isPrimary = idx === primaryIdx;
      const validRef = resolveValidRef(snap.metat5AccountRef ?? snap.accountRef);
      const cfdId = (snap.cfdAccountId || '').trim() || null;
      const incomingAcctNum = (snap.accountNumber || '').trim() || null;
      const accountEnv: 'real' | 'demo' =
        snap.isVirtual === true || snap.accountEnv === 'demo' ? 'demo' : 'real';
      const currency = (snap.currency || 'USD').trim().toUpperCase().slice(0, 8);
      const region = (snap.serverRegion || 'SVG').trim() || 'SVG';
      const marginMode = (snap.marginMode || 'Hedge').trim() || 'Hedge';
      const leverage =
        typeof snap.leverage === 'number' && Number.isFinite(snap.leverage) && snap.leverage > 0
          ? Math.max(1, Math.min(2000, Math.floor(snap.leverage)))
          : 100;

      const balance = Number(snap.allocatedBalance.toFixed(2));
      const marginRaw = snap.usedMargin ?? snap.reservedMargin;
      const margin =
        typeof marginRaw === 'number' && Number.isFinite(marginRaw) && marginRaw >= 0
          ? Number(marginRaw.toFixed(2))
          : 0;
      const reservedRaw = snap.reservedMargin ?? marginRaw;
      const reserved =
        typeof reservedRaw === 'number' && Number.isFinite(reservedRaw) && reservedRaw >= 0
          ? Number(reservedRaw.toFixed(2))
          : margin;
      const equity =
        typeof snap.equity === 'number' && Number.isFinite(snap.equity)
          ? Number(snap.equity.toFixed(2))
          : balance;
      const freeMarginRaw = snap.freeMargin ?? snap.availableBalance;
      const freeMargin =
        typeof freeMarginRaw === 'number' && Number.isFinite(freeMarginRaw)
          ? Number(freeMarginRaw.toFixed(2))
          : Math.max(0, Number((equity - margin).toFixed(2)));
      const marginLevel =
        typeof snap.marginLevel === 'number' && Number.isFinite(snap.marginLevel)
          ? Number(snap.marginLevel.toFixed(2))
          : margin > 0
            ? Number(((equity / margin) * 100).toFixed(2))
            : 0;
      const withdrawableRaw = snap.availableBalance ?? snap.freeMargin;
      const withdrawable =
        typeof withdrawableRaw === 'number' && Number.isFinite(withdrawableRaw) && withdrawableRaw >= 0
          ? Number(withdrawableRaw.toFixed(2))
          : Math.max(0, Number((balance - reserved).toFixed(2)));

      const { broker, server } = await this.ensureTradeDerivCfdBrokerServer({
        serverName: (snap.serverName || '').trim() || undefined,
        serverRegion: region,
        accountEnv,
      });

      const rawSnapName = (snap.accountName || snap.label || '').trim();
      const safeSnapName =
        rawSnapName && !/trade\s*deriv|TRADE[-_ ]?DERIV/i.test(rawSnapName) ? rawSnapName : '';
      const resolvedAccountName =
        safeSnapName ||
        (snap.fullName || '').trim() ||
        params.displayName.trim() ||
        'Trader';

      const existing = matchedIds.get(idx);
      if (existing) {
        const nextAcctNum = incomingAcctNum || existing.accountNumber;
        const nextRef = validRef || existing.metat5AccountRef || null;
        const nextCfdId = cfdId || existing.cfdAccountId || null;
        const updated =
          (await this.updateAccount(existing.id, {
            metat5AccountRef: nextRef,
            cfdAccountId: nextCfdId,
            externalAccountRef: nextRef || existing.externalAccountRef || params.externalUserId,
            tradeDerivUserId: isPrimary ? params.externalUserId : null,
            accountNumber: nextAcctNum,
            accountName: resolvedAccountName,
            brokerId: broker.id,
            brokerName: 'DERIV SVG LLC',
            brokerCompany: 'DERIV SVG LLC',
            serverId: server.id,
            serverName: server.serverName,
            serverRegion: region,
            marginMode,
            currency,
            leverage,
            balance,
            equity,
            margin,
            freeMargin,
            marginLevel,
            marginReserved: reserved,
            withdrawableAmount: withdrawable,
            fundingSource: 'trade_deriv_cfd',
            connectionStatus: 'connected',
            walletSyncedAt: now,
            lastSyncedAt: now,
          })) ?? existing;
        syncedAccounts.push(updated);
        if (isPrimary) primaryAccount = updated;
        if (idx === selectedIdx) selectedAccount = updated;
      } else {
        const fallbackNum =
          incomingAcctNum ||
          (cfdId ? cfdId.replace(/[^A-Za-z0-9]/g, '').slice(-10) : '') ||
          `TD${String(Math.floor(1000000 + Math.random() * 8999999))}`;
        const created = await this.createAccount({
          userId: params.userId,
          brokerId: broker.id,
          brokerName: 'DERIV SVG LLC',
          brokerCompany: 'DERIV SVG LLC',
          serverId: server.id,
          serverName: server.serverName,
          serverRegion: region,
          marginMode,
          adapterType: 'trade_deriv_cfd',
          platform: 'mt5',
          metaapiCloudType: null,
          executionEngine: 'NONE',
          accountNumber: fallbackNum,
          accountName: resolvedAccountName,
          actualAccountType: accountEnv,
          currency,
          leverage,
          balance,
          credit: 0,
          equity,
          margin,
          freeMargin,
          marginLevel,
          connectionStatus: 'connected',
          externalAccountRef: validRef || cfdId || params.externalUserId,
          metat5AccountRef: validRef,
          cfdAccountId: cfdId,
          encryptedCredentials: null,
          isVirtualPaper: accountEnv === 'demo',
          initialCapital: balance,
          resetCount: 0,
          marginReserved: reserved,
          withdrawableAmount: withdrawable,
          tradeDerivUserId: isPrimary ? params.externalUserId : null,
          walletSyncedAt: now,
          fundingSource: 'trade_deriv_cfd',
          isActive: true,
          isSelected: false,
        });
        syncedAccounts.push(created);
        if (isPrimary) primaryAccount = created;
        if (idx === selectedIdx) selectedAccount = created;
      }

      if (isPrimary && primaryAccount) {
        const linkCandidate: TradeDerivCfdLinkRecord = {
          id: existingLink?.id ?? generateId(),
          externalUserId: params.externalUserId,
          userId: params.userId,
          accountId: primaryAccount.id,
          accountNumber: primaryAccount.accountNumber,
          metat5AccountRef: primaryAccount.metat5AccountRef ?? validRef,
          cfdAccountId: primaryAccount.cfdAccountId ?? cfdId,
          accountEnv,
          serverName: primaryAccount.serverName,
          serverRegion: primaryAccount.serverRegion ?? region,
          currency: primaryAccount.currency,
          authoritativeBalance: primaryAccount.balance,
          reservedMargin: primaryAccount.marginReserved ?? primaryAccount.margin,
          withdrawableAmount: primaryAccount.withdrawableAmount ?? primaryAccount.freeMargin,
          lastReconciledAt: now,
          reconciliationStatus:
            params.reconciliationStatus ?? (primaryAccount.metat5AccountRef ? 'reconciled' : 'pending'),
          metadata: existingLink?.metadata ?? { source: 'trade_deriv_multi_account_sync' },
          createdAt: existingLink?.createdAt ?? now,
          updatedAt: now,
        };
        primaryLink = await this.upsertTradeDerivCfdLink(linkCandidate);
      }
    }

    return {
      accounts: syncedAccounts,
      primaryAccount,
      selectedAccount: selectedAccount ?? primaryAccount,
      link: primaryLink,
    };
  }

  async listWalletTransfersByAccount(accountId: string): Promise<WalletTransferRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM wallet_transfers WHERE account_id = $1 ORDER BY seq_no DESC',
        [accountId]
      );
      return res.rows.map((r) => this.mapPgWalletTransfer(r));
    }
    return this.state.walletTransfers
      .filter((t) => t.accountId === accountId)
      .sort((a, b) => b.seqNo - a.seqNo)
      .map((t) => Object.freeze({ ...t, metadata: Object.freeze({ ...t.metadata }) }));
  }

  async listWalletTransfersByUser(userId: string, limit = 50): Promise<WalletTransferRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM wallet_transfers WHERE user_id = $1 ORDER BY seq_no DESC LIMIT $2',
        [userId, safeLimit]
      );
      return res.rows.map((r) => this.mapPgWalletTransfer(r));
    }
    return this.state.walletTransfers
      .filter((t) => t.userId === userId)
      .sort((a, b) => b.seqNo - a.seqNo)
      .slice(0, safeLimit)
      .map((t) => Object.freeze({ ...t, metadata: Object.freeze({ ...t.metadata }) }));
  }

  /**
   * Atomically credits a real TRADE DERIV CFD allocation into the user's METAT5 CFD account.
   * Strictly idempotent: re-sending the same idempotencyKey NEVER double-credits funds.
   */
  async applyCfdAllocation(params: {
    externalUserId: string;
    idempotencyKey: string;
    externalTransferId?: string | null;
    metat5AccountRef?: string | null;
    sourceAccountRef?: string | null;
    destinationAccountRef?: string | null;
    amount: number;
    currency: string;
    notes?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{
    account: TradingAccountRecord;
    transfer: WalletTransferRecord;
    ledgerEntry: PaperLedgerRecord | null;
    duplicate: boolean;
  }> {
    const cleanAmount = Number(params.amount.toFixed(2));
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      throw new Error('CFD allocation amount must be strictly positive.');
    }
    const cleanCurrency = params.currency.trim().toUpperCase().slice(0, 8);
    const link = await this.getTradeDerivCfdLinkByExternalUserId(params.externalUserId);
    if (!link) {
      throw new Error(`No METAT5 CFD account linked to TRADE DERIV user ${params.externalUserId}.`);
    }
    this.invalidateCache(`account:${link.accountId}`);

    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const accRes = await client.query(
          `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
           FROM trading_accounts ta
           JOIN broker_providers bp ON ta.broker_id = bp.id
           JOIN broker_servers bs ON ta.server_id = bs.id
           WHERE ta.id = $1
           FOR UPDATE OF ta`,
          [link.accountId]
        );
        if (!accRes.rows[0]) {
          await client.query('ROLLBACK');
          throw new Error('Linked CFD trading account not found.');
        }
        const acc = this.mapPgAccount(accRes.rows[0]);
        if (acc.currency.toUpperCase() !== cleanCurrency) {
          await client.query('ROLLBACK');
          throw new Error(`Currency mismatch: account is ${acc.currency}, allocation is ${cleanCurrency}.`);
        }

        const resolvedMetat5Ref =
          params.metat5AccountRef?.trim() || acc.metat5AccountRef || link.metat5AccountRef || null;
        const allocRefCheck = validateMetat5AccountRef(resolvedMetat5Ref, {
          externalUserId: params.externalUserId,
        });
        if (!allocRefCheck.ok) {
          await client.query('ROLLBACK');
          throw new Error(`Invalid metat5_account_ref for CFD allocation: ${allocRefCheck.reason}.`);
        }
        const resolvedSourceRef = params.sourceAccountRef?.trim() || null;
        const resolvedDestRef = params.destinationAccountRef?.trim() || resolvedMetat5Ref;
        const resolvedEnv: 'real' | 'demo' =
          link.accountEnv || (acc.actualAccountType === 'demo' ? 'demo' : 'real');

        const existingTx = await client.query(
          'SELECT * FROM wallet_transfers WHERE idempotency_key = $1',
          [params.idempotencyKey]
        );
        if (existingTx.rows[0]) {
          await client.query('COMMIT');
          const led = await client.query(
            'SELECT * FROM paper_ledger WHERE idempotency_key = $1',
            [`alloc:${params.idempotencyKey}`]
          );
          return {
            account: acc,
            transfer: this.mapPgWalletTransfer(existingTx.rows[0]),
            ledgerEntry: led.rows[0] ? this.mapPgPaperLedger(led.rows[0]) : null,
            duplicate: true,
          };
        }

        const priorAllocCount = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM wallet_transfers
           WHERE account_id = $1 AND direction = 'allocation_in' AND status = 'completed'`,
          [acc.id]
        );
        const isInitial = Number(priorAllocCount.rows[0]?.cnt ?? 0) === 0;
        const balanceBefore = Number(acc.balance.toFixed(2));
        const balanceAfter = Number((balanceBefore + cleanAmount).toFixed(2));
        const freeMarginBefore = Number(acc.freeMargin.toFixed(2));
        const freeMarginAfter = Number((freeMarginBefore + cleanAmount).toFixed(2));
        const equityAfter = Number((acc.equity + cleanAmount).toFixed(2));
        const withdrawableAfter = Math.max(0, Number((acc.withdrawableAmount ?? acc.freeMargin) + cleanAmount));

        const txRes = await client.query(
          `INSERT INTO wallet_transfers (
            id, idempotency_key, external_transfer_id, external_user_id, user_id, account_id,
            metat5_account_ref, source_account_ref, destination_account_ref, account_env,
            direction, amount, currency, balance_before, balance_after,
            free_margin_before, free_margin_after, status, reason, metadata, reconciled_at, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'allocation_in',$11,$12,$13,$14,$15,$16,'completed',NULL,$17::jsonb,NOW(),NOW())
          RETURNING *`,
          [
            generateId(),
            params.idempotencyKey,
            params.externalTransferId ?? null,
            params.externalUserId,
            acc.userId,
            acc.id,
            resolvedMetat5Ref,
            resolvedSourceRef,
            resolvedDestRef,
            resolvedEnv,
            cleanAmount,
            cleanCurrency,
            balanceBefore,
            balanceAfter,
            freeMarginBefore,
            freeMarginAfter,
            JSON.stringify(params.metadata ?? {}),
          ]
        );

        const ledRes = await client.query(
          `INSERT INTO paper_ledger (
            id, idempotency_key, user_id, account_id, account_number,
            event_type, amount, balance_before, balance_after, currency,
            symbol, ticket_number, reference_id, notes, metadata, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULL,NULL,$11,$12,$13::jsonb,NOW())
          RETURNING *`,
          [
            generateId(),
            `alloc:${params.idempotencyKey}`,
            acc.userId,
            acc.id,
            acc.accountNumber,
            isInitial ? 'initial_cfd_allocation' : 'cfd_allocation',
            cleanAmount,
            balanceBefore,
            balanceAfter,
            cleanCurrency,
            params.externalTransferId ?? params.idempotencyKey,
            params.notes || `${isInitial ? 'Initial' : 'Additional'} TRADE DERIV CFD allocation (+${cleanAmount.toFixed(2)} ${cleanCurrency})`,
            JSON.stringify({ externalUserId: params.externalUserId, externalTransferId: params.externalTransferId ?? null, metat5AccountRef: resolvedMetat5Ref, ...(params.metadata ?? {}) }),
          ]
        );

        await client.query(
          `UPDATE trading_accounts
           SET balance = $1, equity = $2, free_margin = $3, withdrawable_amount = $4,
               metat5_account_ref = COALESCE(metat5_account_ref, $5),
               initial_capital = CASE WHEN COALESCE(initial_capital, 0) = 0 THEN $6 ELSE initial_capital END,
               wallet_synced_at = NOW(), funding_source = 'trade_deriv_cfd',
               updated_at = NOW(), last_synced_at = NOW()
           WHERE id = $7`,
          [balanceAfter, equityAfter, freeMarginAfter, withdrawableAfter, resolvedMetat5Ref, cleanAmount, acc.id]
        );

        await client.query(
          `UPDATE trade_deriv_cfd_links
           SET authoritative_balance = $1, withdrawable_amount = $2,
               metat5_account_ref = COALESCE(metat5_account_ref, $3),
               last_reconciled_at = NOW(), reconciliation_status = 'reconciled', updated_at = NOW()
           WHERE account_id = $4`,
          [balanceAfter, withdrawableAfter, resolvedMetat5Ref, acc.id]
        );

        await client.query('COMMIT');
        return {
          account: {
            ...acc,
            metat5AccountRef: acc.metat5AccountRef || resolvedMetat5Ref,
            balance: balanceAfter,
            equity: equityAfter,
            freeMargin: freeMarginAfter,
            withdrawableAmount: withdrawableAfter,
            initialCapital: (acc.initialCapital ?? 0) === 0 ? cleanAmount : acc.initialCapital,
            walletSyncedAt: new Date().toISOString(),
          },
          transfer: this.mapPgWalletTransfer(txRes.rows[0]),
          ledgerEntry: this.mapPgPaperLedger(ledRes.rows[0]),
          duplicate: false,
        };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    // Fallback atomic allocation
    const acc = this.state.accounts.find((a) => a.id === link.accountId);
    if (!acc) throw new Error('Linked CFD trading account not found.');
    if (acc.currency.toUpperCase() !== cleanCurrency) {
      throw new Error(`Currency mismatch: account is ${acc.currency}, allocation is ${cleanCurrency}.`);
    }
    const resolvedMetat5Ref =
      params.metat5AccountRef?.trim() || acc.metat5AccountRef || link.metat5AccountRef || null;
    const allocRefCheck = validateMetat5AccountRef(resolvedMetat5Ref, {
      externalUserId: params.externalUserId,
    });
    if (!allocRefCheck.ok) {
      throw new Error(`Invalid metat5_account_ref for CFD allocation: ${allocRefCheck.reason}.`);
    }
    const resolvedSourceRef = params.sourceAccountRef?.trim() || null;
    const resolvedDestRef = params.destinationAccountRef?.trim() || resolvedMetat5Ref;
    const resolvedEnv: 'real' | 'demo' =
      link.accountEnv || (acc.actualAccountType === 'demo' ? 'demo' : 'real');

    const existing = this.state.walletTransfers.find((t) => t.idempotencyKey === params.idempotencyKey);
    if (existing) {
      const led = this.state.paperLedger.find((e) => e.idempotencyKey === `alloc:${params.idempotencyKey}`) ?? null;
      return { account: { ...acc }, transfer: existing, ledgerEntry: led, duplicate: true };
    }

    const isInitial = !this.state.walletTransfers.some(
      (t) => t.accountId === acc.id && t.direction === 'allocation_in' && t.status === 'completed'
    );
    const balanceBefore = Number(acc.balance.toFixed(2));
    const balanceAfter = Number((balanceBefore + cleanAmount).toFixed(2));
    const freeMarginBefore = Number(acc.freeMargin.toFixed(2));
    const freeMarginAfter = Number((freeMarginBefore + cleanAmount).toFixed(2));
    const equityAfter = Number((acc.equity + cleanAmount).toFixed(2));
    const withdrawableAfter = Math.max(0, Number(((acc.withdrawableAmount ?? acc.freeMargin) + cleanAmount).toFixed(2)));
    const now = new Date().toISOString();

    const nextSeq = this.state.walletTransfers.length > 0
      ? Math.max(...this.state.walletTransfers.map((t) => t.seqNo)) + 1
      : 1;
    const transfer: WalletTransferRecord = Object.freeze({
      id: generateId(),
      seqNo: nextSeq,
      idempotencyKey: params.idempotencyKey,
      externalTransferId: params.externalTransferId ?? null,
      externalUserId: params.externalUserId,
      userId: acc.userId,
      accountId: acc.id,
      metat5AccountRef: resolvedMetat5Ref,
      sourceAccountRef: resolvedSourceRef,
      destinationAccountRef: resolvedDestRef,
      accountEnv: resolvedEnv,
      direction: 'allocation_in',
      amount: cleanAmount,
      currency: cleanCurrency,
      balanceBefore,
      balanceAfter,
      freeMarginBefore,
      freeMarginAfter,
      status: 'completed',
      reason: null,
      metadata: Object.freeze({ ...(params.metadata ?? {}) }),
      reconciledAt: now,
      createdAt: now,
    });
    this.state.walletTransfers.push(transfer);

    const ledgerEntry = await this.appendPaperLedgerEntry({
      idempotencyKey: `alloc:${params.idempotencyKey}`,
      userId: acc.userId,
      accountId: acc.id,
      accountNumber: acc.accountNumber,
      eventType: isInitial ? 'initial_cfd_allocation' : 'cfd_allocation',
      amount: cleanAmount,
      balanceBefore,
      balanceAfter,
      currency: cleanCurrency,
      referenceId: params.externalTransferId ?? params.idempotencyKey,
      notes: params.notes || `${isInitial ? 'Initial' : 'Additional'} TRADE DERIV CFD allocation (+${cleanAmount.toFixed(2)} ${cleanCurrency})`,
      metadata: { externalUserId: params.externalUserId, externalTransferId: params.externalTransferId ?? null, metat5AccountRef: resolvedMetat5Ref, ...(params.metadata ?? {}) },
    });

    acc.balance = balanceAfter;
    acc.equity = equityAfter;
    acc.freeMargin = freeMarginAfter;
    acc.withdrawableAmount = withdrawableAfter;
    acc.metat5AccountRef = acc.metat5AccountRef || resolvedMetat5Ref;
    if (!acc.initialCapital || acc.initialCapital === 0) acc.initialCapital = cleanAmount;
    acc.walletSyncedAt = now;
    acc.fundingSource = 'trade_deriv_cfd';
    acc.updatedAt = now;

    const memLink = this.state.tradeDerivCfdLinks.find((l) => l.accountId === acc.id);
    if (memLink) {
      memLink.authoritativeBalance = balanceAfter;
      memLink.withdrawableAmount = withdrawableAfter;
      memLink.metat5AccountRef = memLink.metat5AccountRef || resolvedMetat5Ref;
      memLink.lastReconciledAt = now;
      memLink.reconciliationStatus = 'reconciled';
      memLink.updatedAt = now;
    }
    this.persistFallback();
    return { account: { ...acc }, transfer, ledgerEntry, duplicate: false };
  }

  /**
   * Atomically debits a CFD withdrawal/transfer out to TRADE DERIV wallet.
   * Strictly enforces open-position margin reservations, free margin, and stop-out buffer rules.
   */
  async applyCfdWithdrawal(params: {
    externalUserId: string;
    idempotencyKey: string;
    externalTransferId?: string | null;
    metat5AccountRef?: string | null;
    sourceAccountRef?: string | null;
    destinationAccountRef?: string | null;
    amount: number;
    currency: string;
    safeMarginLevelPct?: number;
    notes?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{
    allowed: boolean;
    account: TradingAccountRecord;
    transfer: WalletTransferRecord;
    ledgerEntry: PaperLedgerRecord | null;
    duplicate: boolean;
    withdrawableAmount: number;
    reason?: string;
  }> {
    const cleanAmount = Number(params.amount.toFixed(2));
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      throw new Error('CFD withdrawal amount must be strictly positive.');
    }
    const cleanCurrency = params.currency.trim().toUpperCase().slice(0, 8);
    const link = await this.getTradeDerivCfdLinkByExternalUserId(params.externalUserId);
    if (!link) {
      throw new Error(`No METAT5 CFD account linked to TRADE DERIV user ${params.externalUserId}.`);
    }
    const minMarginLevelPct = Math.max(100, params.safeMarginLevelPct ?? 120);
    this.invalidateCache(`account:${link.accountId}`);

    const computeMaxWithdrawable = (acc: TradingAccountRecord, usedMargin: number) => {
      const requiredEquityFloor = usedMargin > 0 ? (usedMargin * minMarginLevelPct) / 100 : 0;
      const byEquity = acc.equity - requiredEquityFloor;
      const byBalance = acc.balance - usedMargin;
      return Math.max(0, Number(Math.min(byEquity, byBalance).toFixed(2)));
    };

    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const accRes = await client.query(
          `SELECT ta.*, bp.name AS broker_name, bp.company AS broker_company, bp.adapter_type, bs.server_name, bs.region AS bs_server_region
           FROM trading_accounts ta
           JOIN broker_providers bp ON ta.broker_id = bp.id
           JOIN broker_servers bs ON ta.server_id = bs.id
           WHERE ta.id = $1
           FOR UPDATE OF ta`,
          [link.accountId]
        );
        if (!accRes.rows[0]) {
          await client.query('ROLLBACK');
          throw new Error('Linked CFD trading account not found.');
        }
        const acc = this.mapPgAccount(accRes.rows[0]);
        if (acc.currency.toUpperCase() !== cleanCurrency) {
          await client.query('ROLLBACK');
          throw new Error(`Currency mismatch: account is ${acc.currency}, withdrawal is ${cleanCurrency}.`);
        }

        const resolvedMetat5Ref =
          params.metat5AccountRef?.trim() || acc.metat5AccountRef || link.metat5AccountRef || null;
        const wdrRefCheck = validateMetat5AccountRef(resolvedMetat5Ref, {
          externalUserId: params.externalUserId,
        });
        if (!wdrRefCheck.ok) {
          await client.query('ROLLBACK');
          throw new Error(`Invalid metat5_account_ref for CFD withdrawal: ${wdrRefCheck.reason}.`);
        }
        const resolvedSourceRef = params.sourceAccountRef?.trim() || resolvedMetat5Ref;
        const resolvedDestRef = params.destinationAccountRef?.trim() || null;
        const resolvedEnv: 'real' | 'demo' =
          link.accountEnv || (acc.actualAccountType === 'demo' ? 'demo' : 'real');

        const existingTx = await client.query(
          'SELECT * FROM wallet_transfers WHERE idempotency_key = $1',
          [params.idempotencyKey]
        );
        if (existingTx.rows[0]) {
          await client.query('COMMIT');
          const tr = this.mapPgWalletTransfer(existingTx.rows[0]);
          const led = await client.query(
            'SELECT * FROM paper_ledger WHERE idempotency_key = $1',
            [`wdr:${params.idempotencyKey}`]
          );
          return {
            allowed: tr.status === 'completed',
            account: acc,
            transfer: tr,
            ledgerEntry: led.rows[0] ? this.mapPgPaperLedger(led.rows[0]) : null,
            duplicate: true,
            withdrawableAmount: acc.withdrawableAmount ?? 0,
            reason: tr.reason ?? undefined,
          };
        }

        const withdrawable = computeMaxWithdrawable(acc, acc.margin);
        const balanceBefore = Number(acc.balance.toFixed(2));
        const freeMarginBefore = Number(acc.freeMargin.toFixed(2));

        if (cleanAmount > withdrawable + 1e-6) {
          const reason = `Withdrawal of ${cleanAmount.toFixed(2)} ${cleanCurrency} exceeds withdrawable amount (${withdrawable.toFixed(2)} ${cleanCurrency}) with open margin ${acc.margin.toFixed(2)} (safe floor ${minMarginLevelPct}%).`;
          const rejRes = await client.query(
            `INSERT INTO wallet_transfers (
              id, idempotency_key, external_transfer_id, external_user_id, user_id, account_id,
              metat5_account_ref, source_account_ref, destination_account_ref, account_env,
              direction, amount, currency, balance_before, balance_after,
              free_margin_before, free_margin_after, status, reason, metadata, reconciled_at, created_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'withdrawal_out',$11,$12,$13,$13,$14,$14,'rejected',$15,$16::jsonb,NOW(),NOW())
            RETURNING *`,
            [
              generateId(),
              params.idempotencyKey,
              params.externalTransferId ?? null,
              params.externalUserId,
              acc.userId,
              acc.id,
              resolvedMetat5Ref,
              resolvedSourceRef,
              resolvedDestRef,
              resolvedEnv,
              cleanAmount,
              cleanCurrency,
              balanceBefore,
              freeMarginBefore,
              reason,
              JSON.stringify(params.metadata ?? {}),
            ]
          );
          await client.query('COMMIT');
          return {
            allowed: false,
            account: acc,
            transfer: this.mapPgWalletTransfer(rejRes.rows[0]),
            ledgerEntry: null,
            duplicate: false,
            withdrawableAmount: withdrawable,
            reason,
          };
        }

        const balanceAfter = Number((balanceBefore - cleanAmount).toFixed(2));
        const equityAfter = Number((acc.equity - cleanAmount).toFixed(2));
        const freeMarginAfter = Number((equityAfter - acc.margin).toFixed(2));
        const marginLevelAfter = acc.margin > 0 ? Number(((equityAfter / acc.margin) * 100).toFixed(2)) : 0;
        const withdrawableAfter = computeMaxWithdrawable(
          { ...acc, balance: balanceAfter, equity: equityAfter, freeMargin: freeMarginAfter },
          acc.margin
        );

        const txRes = await client.query(
          `INSERT INTO wallet_transfers (
            id, idempotency_key, external_transfer_id, external_user_id, user_id, account_id,
            metat5_account_ref, source_account_ref, destination_account_ref, account_env,
            direction, amount, currency, balance_before, balance_after,
            free_margin_before, free_margin_after, status, reason, metadata, reconciled_at, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'withdrawal_out',$11,$12,$13,$14,$15,$16,'completed',NULL,$17::jsonb,NOW(),NOW())
          RETURNING *`,
          [
            generateId(),
            params.idempotencyKey,
            params.externalTransferId ?? null,
            params.externalUserId,
            acc.userId,
            acc.id,
            resolvedMetat5Ref,
            resolvedSourceRef,
            resolvedDestRef,
            resolvedEnv,
            cleanAmount,
            cleanCurrency,
            balanceBefore,
            balanceAfter,
            freeMarginBefore,
            freeMarginAfter,
            JSON.stringify(params.metadata ?? {}),
          ]
        );

        const ledRes = await client.query(
          `INSERT INTO paper_ledger (
            id, idempotency_key, user_id, account_id, account_number,
            event_type, amount, balance_before, balance_after, currency,
            symbol, ticket_number, reference_id, notes, metadata, created_at
          ) VALUES ($1,$2,$3,$4,$5,'cfd_withdrawal',$6,$7,$8,$9,NULL,NULL,$10,$11,$12::jsonb,NOW())
          RETURNING *`,
          [
            generateId(),
            `wdr:${params.idempotencyKey}`,
            acc.userId,
            acc.id,
            acc.accountNumber,
            -cleanAmount,
            balanceBefore,
            balanceAfter,
            cleanCurrency,
            params.externalTransferId ?? params.idempotencyKey,
            params.notes || `TRADE DERIV CFD withdrawal (-${cleanAmount.toFixed(2)} ${cleanCurrency})`,
            JSON.stringify({ externalUserId: params.externalUserId, externalTransferId: params.externalTransferId ?? null, metat5AccountRef: resolvedMetat5Ref, usedMargin: acc.margin, ...(params.metadata ?? {}) }),
          ]
        );

        await client.query(
          `UPDATE trading_accounts
           SET balance = $1, equity = $2, free_margin = $3, margin_level = $4,
               withdrawable_amount = $5, metat5_account_ref = COALESCE(metat5_account_ref, $6),
               wallet_synced_at = NOW(), updated_at = NOW(), last_synced_at = NOW()
           WHERE id = $7`,
          [balanceAfter, equityAfter, freeMarginAfter, marginLevelAfter, withdrawableAfter, resolvedMetat5Ref, acc.id]
        );
        await client.query(
          `UPDATE trade_deriv_cfd_links
           SET authoritative_balance = $1, withdrawable_amount = $2,
               metat5_account_ref = COALESCE(metat5_account_ref, $3),
               last_reconciled_at = NOW(), reconciliation_status = 'reconciled', updated_at = NOW()
           WHERE account_id = $4`,
          [balanceAfter, withdrawableAfter, resolvedMetat5Ref, acc.id]
        );

        await client.query('COMMIT');
        return {
          allowed: true,
          account: {
            ...acc,
            metat5AccountRef: acc.metat5AccountRef || resolvedMetat5Ref,
            balance: balanceAfter,
            equity: equityAfter,
            freeMargin: freeMarginAfter,
            marginLevel: marginLevelAfter,
            withdrawableAmount: withdrawableAfter,
            walletSyncedAt: new Date().toISOString(),
          },
          transfer: this.mapPgWalletTransfer(txRes.rows[0]),
          ledgerEntry: this.mapPgPaperLedger(ledRes.rows[0]),
          duplicate: false,
          withdrawableAmount: withdrawableAfter,
        };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    // Fallback atomic withdrawal
    const acc = this.state.accounts.find((a) => a.id === link.accountId);
    if (!acc) throw new Error('Linked CFD trading account not found.');
    if (acc.currency.toUpperCase() !== cleanCurrency) {
      throw new Error(`Currency mismatch: account is ${acc.currency}, withdrawal is ${cleanCurrency}.`);
    }
    const resolvedMetat5Ref =
      params.metat5AccountRef?.trim() || acc.metat5AccountRef || link.metat5AccountRef || null;
    const wdrRefCheck = validateMetat5AccountRef(resolvedMetat5Ref, {
      externalUserId: params.externalUserId,
    });
    if (!wdrRefCheck.ok) {
      throw new Error(`Invalid metat5_account_ref for CFD withdrawal: ${wdrRefCheck.reason}.`);
    }
    const resolvedSourceRef = params.sourceAccountRef?.trim() || resolvedMetat5Ref;
    const resolvedDestRef = params.destinationAccountRef?.trim() || null;
    const resolvedEnv: 'real' | 'demo' =
      link.accountEnv || (acc.actualAccountType === 'demo' ? 'demo' : 'real');

    const existing = this.state.walletTransfers.find((t) => t.idempotencyKey === params.idempotencyKey);
    if (existing) {
      const led = this.state.paperLedger.find((e) => e.idempotencyKey === `wdr:${params.idempotencyKey}`) ?? null;
      return {
        allowed: existing.status === 'completed',
        account: { ...acc },
        transfer: existing,
        ledgerEntry: led,
        duplicate: true,
        withdrawableAmount: acc.withdrawableAmount ?? 0,
        reason: existing.reason ?? undefined,
      };
    }

    const withdrawable = computeMaxWithdrawable(acc, acc.margin);
    const balanceBefore = Number(acc.balance.toFixed(2));
    const freeMarginBefore = Number(acc.freeMargin.toFixed(2));
    const now = new Date().toISOString();
    const nextSeq = this.state.walletTransfers.length > 0
      ? Math.max(...this.state.walletTransfers.map((t) => t.seqNo)) + 1
      : 1;

    if (cleanAmount > withdrawable + 1e-6) {
      const reason = `Withdrawal of ${cleanAmount.toFixed(2)} ${cleanCurrency} exceeds withdrawable amount (${withdrawable.toFixed(2)} ${cleanCurrency}) with open margin ${acc.margin.toFixed(2)} (safe floor ${minMarginLevelPct}%).`;
      const rej: WalletTransferRecord = Object.freeze({
        id: generateId(),
        seqNo: nextSeq,
        idempotencyKey: params.idempotencyKey,
        externalTransferId: params.externalTransferId ?? null,
        externalUserId: params.externalUserId,
        userId: acc.userId,
        accountId: acc.id,
        metat5AccountRef: resolvedMetat5Ref,
        sourceAccountRef: resolvedSourceRef,
        destinationAccountRef: resolvedDestRef,
        accountEnv: resolvedEnv,
        direction: 'withdrawal_out',
        amount: cleanAmount,
        currency: cleanCurrency,
        balanceBefore,
        balanceAfter: balanceBefore,
        freeMarginBefore,
        freeMarginAfter: freeMarginBefore,
        status: 'rejected',
        reason,
        metadata: Object.freeze({ ...(params.metadata ?? {}) }),
        reconciledAt: now,
        createdAt: now,
      });
      this.state.walletTransfers.push(rej);
      this.persistFallback();
      return {
        allowed: false,
        account: { ...acc },
        transfer: rej,
        ledgerEntry: null,
        duplicate: false,
        withdrawableAmount: withdrawable,
        reason,
      };
    }

    const balanceAfter = Number((balanceBefore - cleanAmount).toFixed(2));
    const equityAfter = Number((acc.equity - cleanAmount).toFixed(2));
    const freeMarginAfter = Number((equityAfter - acc.margin).toFixed(2));
    const marginLevelAfter = acc.margin > 0 ? Number(((equityAfter / acc.margin) * 100).toFixed(2)) : 0;
    const withdrawableAfter = computeMaxWithdrawable(
      { ...acc, balance: balanceAfter, equity: equityAfter, freeMargin: freeMarginAfter },
      acc.margin
    );

    const transfer: WalletTransferRecord = Object.freeze({
      id: generateId(),
      seqNo: nextSeq,
      idempotencyKey: params.idempotencyKey,
      externalTransferId: params.externalTransferId ?? null,
      externalUserId: params.externalUserId,
      userId: acc.userId,
      accountId: acc.id,
      metat5AccountRef: resolvedMetat5Ref,
      sourceAccountRef: resolvedSourceRef,
      destinationAccountRef: resolvedDestRef,
      accountEnv: resolvedEnv,
      direction: 'withdrawal_out',
      amount: cleanAmount,
      currency: cleanCurrency,
      balanceBefore,
      balanceAfter,
      freeMarginBefore,
      freeMarginAfter,
      status: 'completed',
      reason: null,
      metadata: Object.freeze({ ...(params.metadata ?? {}) }),
      reconciledAt: now,
      createdAt: now,
    });
    this.state.walletTransfers.push(transfer);

    const ledgerEntry = await this.appendPaperLedgerEntry({
      idempotencyKey: `wdr:${params.idempotencyKey}`,
      userId: acc.userId,
      accountId: acc.id,
      accountNumber: acc.accountNumber,
      eventType: 'cfd_withdrawal',
      amount: -cleanAmount,
      balanceBefore,
      balanceAfter,
      currency: cleanCurrency,
      referenceId: params.externalTransferId ?? params.idempotencyKey,
      notes: params.notes || `TRADE DERIV CFD withdrawal (-${cleanAmount.toFixed(2)} ${cleanCurrency})`,
      metadata: { externalUserId: params.externalUserId, externalTransferId: params.externalTransferId ?? null, metat5AccountRef: resolvedMetat5Ref, usedMargin: acc.margin, ...(params.metadata ?? {}) },
    });

    acc.balance = balanceAfter;
    acc.equity = equityAfter;
    acc.freeMargin = freeMarginAfter;
    acc.marginLevel = marginLevelAfter;
    acc.withdrawableAmount = withdrawableAfter;
    acc.metat5AccountRef = acc.metat5AccountRef || resolvedMetat5Ref;
    acc.walletSyncedAt = now;
    acc.updatedAt = now;

    const memLink = this.state.tradeDerivCfdLinks.find((l) => l.accountId === acc.id);
    if (memLink) {
      memLink.authoritativeBalance = balanceAfter;
      memLink.withdrawableAmount = withdrawableAfter;
      memLink.metat5AccountRef = memLink.metat5AccountRef || resolvedMetat5Ref;
      memLink.lastReconciledAt = now;
      memLink.reconciliationStatus = 'reconciled';
      memLink.updatedAt = now;
    }
    this.persistFallback();
    return { allowed: true, account: { ...acc }, transfer, ledgerEntry, duplicate: false, withdrawableAmount: withdrawableAfter };
  }

  async computeAccountReconciliation(params: {
    externalUserId: string;
    authoritativeBalance?: number | null;
  }): Promise<ReconciliationRunRecord> {
    const link = await this.getTradeDerivCfdLinkByExternalUserId(params.externalUserId);
    if (!link) {
      throw new Error(`No METAT5 CFD account linked to TRADE DERIV user ${params.externalUserId}.`);
    }
    const acc = await this.getAccountById(link.accountId);
    if (!acc) throw new Error('Linked CFD trading account not found.');

    const [ledger, positions, transfers] = await Promise.all([
      this.listPaperLedgerByAccount(acc.id),
      this.listPositionsByAccount(acc.id),
      this.listWalletTransfersByAccount(acc.id),
    ]);

    const ledgerNetSum = Number(ledger.reduce((sum, e) => sum + e.amount, 0).toFixed(2));
    const ledgerConsistent = Math.abs(ledgerNetSum - acc.balance) < 0.02;
    const authBal =
      typeof params.authoritativeBalance === 'number' && Number.isFinite(params.authoritativeBalance)
        ? Number(params.authoritativeBalance.toFixed(2))
        : null;
    const discrepancy = authBal !== null ? Number((acc.balance - authBal).toFixed(2)) : null;
    const status =
      !ledgerConsistent || (discrepancy !== null && Math.abs(discrepancy) >= 0.02)
        ? 'mismatch'
        : authBal !== null
          ? 'reconciled'
          : 'local_only_unconfigured';

    const record: ReconciliationRunRecord = {
      id: generateId(),
      externalUserId: params.externalUserId,
      accountId: acc.id,
      metat5Balance: acc.balance,
      authoritativeBalance: authBal,
      discrepancy,
      ledgerNetSum,
      ledgerConsistent,
      usedMargin: acc.margin,
      freeMargin: acc.freeMargin,
      openPositionsCount: positions.length,
      status,
      details: {
        ledgerEntriesCount: ledger.length,
        transfersCount: transfers.length,
        totalAllocated: Number(
          transfers
            .filter((t) => t.direction === 'allocation_in' && t.status === 'completed')
            .reduce((s, t) => s + t.amount, 0)
            .toFixed(2)
        ),
        totalWithdrawn: Number(
          transfers
            .filter((t) => t.direction === 'withdrawal_out' && t.status === 'completed')
            .reduce((s, t) => s + t.amount, 0)
            .toFixed(2)
        ),
        realizedPnlAndFees: Number(
          ledger
            .filter((e) =>
              ['partial_close', 'full_close', 'stop_out_close', 'commission_fee', 'swap_fee', 'realized_pnl'].includes(e.eventType)
            )
            .reduce((s, e) => s + e.amount, 0)
            .toFixed(2)
        ),
      },
      createdAt: new Date().toISOString(),
    };

    if (this.pool) {
      await this.pool.query(
        `INSERT INTO reconciliation_runs (
          id, external_user_id, account_id, metat5_balance, authoritative_balance,
          discrepancy, ledger_net_sum, ledger_consistent, used_margin, free_margin,
          open_positions_count, status, details, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,NOW())`,
        [
          record.id,
          record.externalUserId,
          record.accountId,
          record.metat5Balance,
          record.authoritativeBalance,
          record.discrepancy,
          record.ledgerNetSum,
          record.ledgerConsistent,
          record.usedMargin,
          record.freeMargin,
          record.openPositionsCount,
          record.status,
          JSON.stringify(record.details),
        ]
      );
      await this.pool.query(
        `UPDATE trade_deriv_cfd_links
         SET reconciliation_status = $1,
             authoritative_balance = COALESCE($2, authoritative_balance),
             last_reconciled_at = NOW(),
             updated_at = NOW()
         WHERE account_id = $3`,
        [status, authBal, acc.id]
      );
    } else {
      this.state.reconciliationRuns.unshift(record);
      const memLink = this.state.tradeDerivCfdLinks.find((l) => l.accountId === acc.id);
      if (memLink) {
        memLink.reconciliationStatus = status;
        if (authBal !== null) memLink.authoritativeBalance = authBal;
        memLink.lastReconciledAt = record.createdAt;
        memLink.updatedAt = record.createdAt;
      }
      this.persistFallback();
    }
    return record;
  }

  async upsertAppSetting(
    key: string,
    value: unknown,
    description: string,
    actorId: string
  ): Promise<ApplicationSettingRecord> {
    this.invalidateCache('paper:config');
    const rec: ApplicationSettingRecord = {
      key,
      value,
      description,
      updatedBy: actorId,
      updatedAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO application_settings (key, value, description, updated_by, updated_at)
         VALUES ($1, $2::jsonb, $3, $4, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, description = $3, updated_by = $4, updated_at = NOW()`,
        [key, JSON.stringify(value), description, actorId]
      );
      return rec;
    }
    const idx = this.state.appSettings.findIndex((s) => s.key === key);
    if (idx >= 0) this.state.appSettings[idx] = rec;
    else this.state.appSettings.push(rec);
    this.persistFallback();
    return rec;
  }

  async deleteAppSetting(key: string): Promise<boolean> {
    if (this.pool) {
      const res = await this.pool.query('DELETE FROM application_settings WHERE key = $1', [key]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.appSettings.findIndex((s) => s.key === key);
    if (idx === -1) return false;
    this.state.appSettings.splice(idx, 1);
    this.persistFallback();
    return true;
  }

  // ---------------- AUDIT, NOTIFICATIONS, JOURNAL ----------------
  async recordAuditLog(entry: Omit<AuditLogRecord, 'id' | 'createdAt'>): Promise<void> {
    const rec: AuditLogRecord = {
      id: generateId(),
      ...entry,
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO audit_logs (id, actor_user_id, actor_email, action, resource_type, resource_id, details, ip_address)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [
          rec.id,
          rec.actorUserId,
          rec.actorEmail,
          rec.action,
          rec.resourceType,
          rec.resourceId,
          JSON.stringify(rec.details),
          rec.ipAddress,
        ]
      );
      return;
    }
    this.state.auditLogs.unshift(rec);
    if (this.state.auditLogs.length > 1000) this.state.auditLogs.length = 1000;
    this.persistFallback();
  }

  async listAuditLogs(limit = 200): Promise<AuditLogRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT $1', [limit]);
      return res.rows.map((r) => ({
        id: r.id,
        actorUserId: r.actor_user_id,
        actorEmail: r.actor_email,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        details: r.details ?? {},
        ipAddress: r.ip_address,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.auditLogs.slice(0, limit);
  }

  async listAuditLogsPaginated(params: {
    page?: number;
    limit?: number;
    action?: string;
  }): Promise<{ items: AuditLogRecord[]; pagination: PaginationMeta }> {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(200, Math.max(1, params.limit ?? 50));
    const action = params.action?.trim() || undefined;
    const offset = (page - 1) * limit;
    if (this.pool) {
      const whereClause = action ? 'WHERE action = $1' : '';
      const countRes = await this.pool.query(
        `SELECT COUNT(*)::int AS total FROM audit_logs ${whereClause}`,
        action ? [action] : []
      );
      const total = Number(countRes.rows[0]?.total ?? 0);
      const res = await this.pool.query(
        `SELECT * FROM audit_logs ${whereClause} ORDER BY created_at DESC LIMIT $${action ? 2 : 1} OFFSET $${action ? 3 : 2}`,
        action ? [action, limit, offset] : [limit, offset]
      );
      return {
        items: res.rows.map((r) => ({
          id: r.id,
          actorUserId: r.actor_user_id,
          actorEmail: r.actor_email,
          action: r.action,
          resourceType: r.resource_type,
          resourceId: r.resource_id,
          details: r.details ?? {},
          ipAddress: r.ip_address,
          createdAt: new Date(r.created_at).toISOString(),
        })),
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    }
    const filtered = action
      ? this.state.auditLogs.filter((l) => l.action === action)
      : this.state.auditLogs;
    const total = filtered.length;
    return {
      items: filtered.slice(offset, offset + limit),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async listNotifications(userId: string): Promise<NotificationRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM notifications WHERE user_id = $1 OR user_id IS NULL ORDER BY created_at DESC LIMIT 100',
        [userId]
      );
      return res.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        title: r.title,
        body: r.body,
        category: r.category,
        isRead: r.is_read,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.notifications
      .filter((n) => n.userId === userId || n.userId === null)
      .slice(0, 100);
  }

  async createNotification(input: Omit<NotificationRecord, 'id' | 'createdAt' | 'isRead'>): Promise<NotificationRecord> {
    const rec: NotificationRecord = {
      id: generateId(),
      ...input,
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO notifications (id, user_id, title, body, category, is_read)
         VALUES ($1, $2, $3, $4, $5, FALSE)`,
        [rec.id, rec.userId, rec.title, rec.body, rec.category]
      );
      return rec;
    }
    this.state.notifications.unshift(rec);
    if (this.state.notifications.length > 500) this.state.notifications.length = 500;
    this.persistFallback();
    return rec;
  }

  async markNotificationRead(id: string, userId: string): Promise<void> {
    if (this.pool) {
      await this.pool.query('UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2', [id, userId]);
      return;
    }
    const n = this.state.notifications.find((item) => item.id === id && item.userId === userId);
    if (n) n.isRead = true;
    this.persistFallback();
  }

  async listJournalLogs(userId: string, limit = 150): Promise<JournalLogRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM journal_logs WHERE user_id = $1 OR user_id IS NULL ORDER BY created_at DESC LIMIT $2',
        [userId, limit]
      );
      return res.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        accountId: r.account_id,
        source: r.source,
        level: r.level,
        message: r.message,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.journalLogs
      .filter((j) => j.userId === userId || j.userId === null)
      .slice(0, limit);
  }

  async createJournalLog(input: Omit<JournalLogRecord, 'id' | 'createdAt'>): Promise<JournalLogRecord> {
    const rec: JournalLogRecord = {
      id: generateId(),
      ...input,
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO journal_logs (id, user_id, account_id, source, level, message)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [rec.id, rec.userId, rec.accountId, rec.source, rec.level, rec.message]
      );
      return rec;
    }
    this.state.journalLogs.unshift(rec);
    if (this.state.journalLogs.length > 500) this.state.journalLogs.length = 500;
    this.persistFallback();
    return rec;
  }

  // ---------------- EA REGISTRY ----------------
  private mapPgEaRegistry(r: any, includeStorage = false): EaRegistryRecord {
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      version: r.version,
      platform: r.platform,
      binaryFormat: r.binary_format,
      binaryFilename: r.binary_filename,
      assetPath: r.asset_path,
      sha256: r.sha256,
      byteSize: Number(r.byte_size),
      requiresDll: Boolean(r.requires_dll),
      supportedSymbols: r.supported_symbols ?? [],
      defaultTimeframe: r.default_timeframe,
      defaultParameters: r.default_parameters ?? {},
      storageData: includeStorage ? (r.storage_data ?? null) : null,
      uploadedBy: r.uploaded_by ?? null,
      compatibleHosting: r.compatible_hosting ?? 'cloud_mt4_mt5_vps',
      validationStatus: r.validation_status ?? 'verified',
      isActive: Boolean(r.is_active),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async listEaRegistry(): Promise<EaRegistryRecord[]> {
    const cached = this.getCached<EaRegistryRecord[]>('eaRegistry:all');
    if (cached) return cached;
    if (this.pool) {
      // Omit large storage_data column from list queries to keep DB bandwidth minimal
      const res = await this.pool.query(
        `SELECT id, code, name, version, platform, binary_format, binary_filename, asset_path,
                sha256, byte_size, requires_dll, supported_symbols, default_timeframe,
                default_parameters, uploaded_by, compatible_hosting, validation_status,
                is_active, created_at, updated_at
         FROM ea_registry ORDER BY created_at ASC`
      );
      return this.setCached(
        'eaRegistry:all',
        res.rows.map((r) => this.mapPgEaRegistry(r, false)),
        30_000
      );
    }
    return this.state.eaRegistry.map(({ storageData: _s, ...rest }) => ({ ...rest, storageData: null }));
  }

  async getEaById(id: string, includeStorage = false): Promise<EaRegistryRecord | undefined> {
    if (includeStorage && this.pool) {
      const res = await this.pool.query('SELECT * FROM ea_registry WHERE id = $1 OR code = $1', [id]);
      return res.rows[0] ? this.mapPgEaRegistry(res.rows[0], true) : undefined;
    }
    if (includeStorage && !this.pool) {
      return this.state.eaRegistry.find((e) => e.id === id || e.code === id);
    }
    const items = await this.listEaRegistry();
    return items.find((e) => e.id === id || e.code === id);
  }

  async createEaRegistryEntry(
    input: Omit<EaRegistryRecord, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<EaRegistryRecord> {
    this.invalidateCache('eaRegistry:');
    const now = new Date().toISOString();
    const rec: EaRegistryRecord = { id: generateId(), ...input, createdAt: now, updatedAt: now };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO ea_registry (
          id, code, name, version, platform, binary_format, binary_filename, asset_path,
          sha256, byte_size, requires_dll, supported_symbols, default_timeframe,
          default_parameters, storage_data, uploaded_by, compatible_hosting, validation_status, is_active
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb,$15,$16,$17,$18,$19)`,
        [
          rec.id,
          rec.code,
          rec.name,
          rec.version,
          rec.platform,
          rec.binaryFormat,
          rec.binaryFilename,
          rec.assetPath,
          rec.sha256,
          rec.byteSize,
          rec.requiresDll,
          JSON.stringify(rec.supportedSymbols),
          rec.defaultTimeframe,
          JSON.stringify(rec.defaultParameters),
          rec.storageData ?? null,
          rec.uploadedBy ?? null,
          rec.compatibleHosting ?? 'cloud_mt4_mt5_vps',
          rec.validationStatus ?? 'verified',
          rec.isActive,
        ]
      );
      return { ...rec, storageData: null };
    }
    this.state.eaRegistry.push(rec);
    this.persistFallback();
    return { ...rec, storageData: null };
  }

  async updateEaRegistryEntry(
    id: string,
    patch: Partial<Pick<EaRegistryRecord, 'name' | 'version' | 'isActive' | 'supportedSymbols' | 'defaultTimeframe' | 'defaultParameters' | 'compatibleHosting'>>
  ): Promise<EaRegistryRecord | undefined> {
    this.invalidateCache('eaRegistry:');
    const now = new Date().toISOString();
    if (this.pool) {
      const existing = await this.getEaById(id, false);
      if (!existing) return undefined;
      const merged = { ...existing, ...patch, updatedAt: now };
      await this.pool.query(
        `UPDATE ea_registry SET
          name = $1, version = $2, is_active = $3, supported_symbols = $4::jsonb,
          default_timeframe = $5, default_parameters = $6::jsonb, compatible_hosting = $7,
          updated_at = NOW()
         WHERE id = $8`,
        [
          merged.name,
          merged.version,
          merged.isActive,
          JSON.stringify(merged.supportedSymbols),
          merged.defaultTimeframe,
          JSON.stringify(merged.defaultParameters),
          merged.compatibleHosting ?? 'cloud_mt4_mt5_vps',
          existing.id,
        ]
      );
      return merged;
    }
    const existing = this.state.eaRegistry.find((e) => e.id === id || e.code === id);
    if (!existing) return undefined;
    Object.assign(existing, patch, { updatedAt: now });
    this.persistFallback();
    return { ...existing, storageData: null };
  }

  async deleteEaRegistryEntry(id: string): Promise<boolean> {
    this.invalidateCache('eaRegistry:');
    if (this.pool) {
      const res = await this.pool.query('DELETE FROM ea_registry WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.eaRegistry.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    this.state.eaRegistry.splice(idx, 1);
    this.persistFallback();
    return true;
  }

  // ---------------- WORKER INSTANCES ----------------
  private mapPgWorker(r: any): WorkerInstanceRecord {
    return {
      id: r.id,
      workerKey: r.worker_key,
      hostname: r.hostname,
      region: r.region,
      mt4TerminalPath: r.mt4_terminal_path,
      mt4DataDir: r.mt4_data_dir,
      osVersion: r.os_version,
      status: r.status,
      activeTerminals: Number(r.active_terminals ?? 0),
      capabilities: r.capabilities ?? {},
      lastHeartbeatAt: r.last_heartbeat_at ? new Date(r.last_heartbeat_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async listWorkerInstances(): Promise<WorkerInstanceRecord[]> {
    const staleThresholdMs = 3 * 60 * 1000;
    const now = Date.now();
    if (this.pool) {
      await this.pool.query(
        `UPDATE worker_instances
         SET status = 'offline', active_terminals = 0, updated_at = NOW()
         WHERE status = 'online'
           AND last_heartbeat_at IS NOT NULL
           AND last_heartbeat_at < NOW() - INTERVAL '3 minutes'`
      );
      const res = await this.pool.query('SELECT * FROM worker_instances ORDER BY created_at DESC');
      return res.rows.map((r) => this.mapPgWorker(r));
    }
    let mutated = false;
    for (const w of this.state.workerInstances) {
      if (w.status === 'online' && w.lastHeartbeatAt) {
        const ageMs = now - new Date(w.lastHeartbeatAt).getTime();
        if (ageMs > staleThresholdMs) {
          w.status = 'offline';
          w.activeTerminals = 0;
          w.updatedAt = new Date().toISOString();
          mutated = true;
        }
      }
    }
    if (mutated) this.persistFallback();
    return [...this.state.workerInstances].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getWorkerByKey(workerKey: string): Promise<WorkerInstanceRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM worker_instances WHERE worker_key = $1', [workerKey]);
      return res.rows[0] ? this.mapPgWorker(res.rows[0]) : undefined;
    }
    return this.state.workerInstances.find((w) => w.workerKey === workerKey || w.id === workerKey);
  }

  async upsertWorkerInstance(input: {
    workerKey: string;
    hostname: string;
    region?: string;
    mt4TerminalPath?: string;
    mt4DataDir?: string;
    osVersion?: string;
    status?: WorkerInstanceRecord['status'];
    activeTerminals?: number;
    capabilities?: Record<string, unknown>;
  }): Promise<WorkerInstanceRecord> {
    const now = new Date().toISOString();
    if (this.pool) {
      const res = await this.pool.query(
        `INSERT INTO worker_instances (
          id, worker_key, hostname, region, mt4_terminal_path, mt4_data_dir,
          os_version, status, active_terminals, capabilities, last_heartbeat_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,NOW())
        ON CONFLICT (worker_key) DO UPDATE SET
          hostname = EXCLUDED.hostname,
          region = EXCLUDED.region,
          mt4_terminal_path = EXCLUDED.mt4_terminal_path,
          mt4_data_dir = EXCLUDED.mt4_data_dir,
          os_version = EXCLUDED.os_version,
          status = EXCLUDED.status,
          active_terminals = EXCLUDED.active_terminals,
          capabilities = EXCLUDED.capabilities,
          last_heartbeat_at = NOW(),
          updated_at = NOW()
        RETURNING *`,
        [
          generateId(),
          input.workerKey,
          input.hostname,
          input.region ?? 'Windows-VPS',
          input.mt4TerminalPath ?? 'C:\\Program Files (x86)\\MetaTrader 4\\terminal.exe',
          input.mt4DataDir ?? 'C:\\MT4Data',
          input.osVersion ?? 'Windows Server 2022',
          input.status ?? 'online',
          input.activeTerminals ?? 0,
          JSON.stringify(input.capabilities ?? {}),
        ]
      );
      return this.mapPgWorker(res.rows[0]);
    }
    const existing = this.state.workerInstances.find((w) => w.workerKey === input.workerKey);
    if (existing) {
      Object.assign(existing, input, {
        status: input.status ?? 'online',
        lastHeartbeatAt: now,
        updatedAt: now,
      });
      this.persistFallback();
      return existing;
    }
    const created: WorkerInstanceRecord = {
      id: generateId(),
      workerKey: input.workerKey,
      hostname: input.hostname,
      region: input.region ?? 'Windows-VPS',
      mt4TerminalPath: input.mt4TerminalPath ?? 'C:\\Program Files (x86)\\MetaTrader 4\\terminal.exe',
      mt4DataDir: input.mt4DataDir ?? 'C:\\MT4Data',
      osVersion: input.osVersion ?? 'Windows Server 2022',
      status: input.status ?? 'online',
      activeTerminals: input.activeTerminals ?? 0,
      capabilities: input.capabilities ?? {},
      lastHeartbeatAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.state.workerInstances.unshift(created);
    this.persistFallback();
    return created;
  }

  async deleteWorkerInstance(id: string): Promise<boolean> {
    if (this.pool) {
      const res = await this.pool.query('DELETE FROM worker_instances WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.workerInstances.findIndex((w) => w.id === id);
    if (idx === -1) return false;
    this.state.workerInstances.splice(idx, 1);
    this.persistFallback();
    return true;
  }

  // ---------------- EA ASSIGNMENTS ----------------
  private mapPgAssignment(r: any): EaAssignmentRecord {
    return {
      id: r.id,
      userId: r.user_id,
      brokerAccountId: r.broker_account_id,
      eaId: r.ea_id,
      executionEngine: r.execution_engine,
      workerId: r.worker_id ?? null,
      activationStatus: r.activation_status,
      tradingEnabled: Boolean(r.trading_enabled),
      selectedStrategy: (r.selected_strategy ?? 'NONE') as XmtStrategyType,
      runtimeState: (r.runtime_state ?? 'WAITING_AUTHORIZATION') as XmtRuntimeState,
      adminApproved: Boolean(r.admin_approved),
      liveApproved: Boolean(r.live_approved),
      liveApprovedBy: r.live_approved_by ?? null,
      liveApprovedAt: r.live_approved_at ? new Date(r.live_approved_at).toISOString() : null,
      magicNumber: Number(r.magic_number ?? 740001),
      instanceId: r.instance_id ?? null,
      presetName: r.preset_name ?? 'Demo_Conservative',
      symbol: r.symbol,
      timeframe: r.timeframe,
      sessionLockToken: r.session_lock_token ?? null,
      activatedBy: r.activated_by ?? null,
      activatedAt: r.activated_at ? new Date(r.activated_at).toISOString() : null,
      pausedAt: r.paused_at ? new Date(r.paused_at).toISOString() : null,
      revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
      emergencyStoppedAt: r.emergency_stopped_at ? new Date(r.emergency_stopped_at).toISOString() : null,
      lastBarTime: r.last_bar_time !== null && r.last_bar_time !== undefined ? Number(r.last_bar_time) : null,
      lastSignalKey: r.last_signal_key ?? null,
      lastTradeAt: r.last_trade_at ? new Date(r.last_trade_at).toISOString() : null,
      lastAnalysisAt: r.last_analysis_at ? new Date(r.last_analysis_at).toISOString() : null,
      lastSignalSummary: r.last_signal_summary ?? null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async listEaAssignments(): Promise<EaAssignmentRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM ea_assignments ORDER BY created_at DESC');
      return res.rows.map((r) => this.mapPgAssignment(r));
    }
    return [...this.state.eaAssignments].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listActiveBackendAssignments(): Promise<EaAssignmentRecord[]> {
    const cached = this.getCached<EaAssignmentRecord[]>('eaAssignments:backendActive');
    if (cached) return cached;
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT * FROM ea_assignments
         WHERE activation_status = 'active'
           AND trading_enabled = TRUE
           AND admin_approved = TRUE
           AND execution_engine = 'BACKEND_METAAPI'
           AND selected_strategy <> 'NONE'
         ORDER BY updated_at ASC`
      );
      return this.setCached(
        'eaAssignments:backendActive',
        res.rows.map((r) => this.mapPgAssignment(r)),
        5_000
      );
    }
    return this.setCached(
      'eaAssignments:backendActive',
      this.state.eaAssignments.filter(
        (a) =>
          a.activationStatus === 'active' &&
          a.tradingEnabled &&
          a.adminApproved &&
          a.executionEngine === 'BACKEND_METAAPI' &&
          a.selectedStrategy !== 'NONE'
      ),
      5_000
    );
  }

  async getEaAssignmentById(id: string): Promise<EaAssignmentRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM ea_assignments WHERE id = $1', [id]);
      return res.rows[0] ? this.mapPgAssignment(res.rows[0]) : undefined;
    }
    return this.state.eaAssignments.find((a) => a.id === id);
  }

  async getEaAssignmentByAccountId(accountId: string): Promise<EaAssignmentRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM ea_assignments WHERE broker_account_id = $1', [accountId]);
      return res.rows[0] ? this.mapPgAssignment(res.rows[0]) : undefined;
    }
    return this.state.eaAssignments.find((a) => a.brokerAccountId === accountId);
  }

  async createEaAssignment(
    input: Omit<
      EaAssignmentRecord,
      | 'id'
      | 'createdAt'
      | 'updatedAt'
      | 'selectedStrategy'
      | 'runtimeState'
      | 'adminApproved'
      | 'liveApproved'
      | 'liveApprovedBy'
      | 'liveApprovedAt'
      | 'magicNumber'
      | 'instanceId'
      | 'presetName'
    > &
      Partial<
        Pick<
          EaAssignmentRecord,
          | 'selectedStrategy'
          | 'runtimeState'
          | 'adminApproved'
          | 'liveApproved'
          | 'liveApprovedBy'
          | 'liveApprovedAt'
          | 'magicNumber'
          | 'instanceId'
          | 'presetName'
          | 'lastBarTime'
          | 'lastSignalKey'
          | 'lastTradeAt'
          | 'lastAnalysisAt'
          | 'lastSignalSummary'
        >
      >
  ): Promise<EaAssignmentRecord> {
    this.invalidateCache('eaAssignments:');
    const now = new Date().toISOString();
    const rec: EaAssignmentRecord = {
      id: generateId(),
      ...input,
      selectedStrategy: input.selectedStrategy ?? 'NONE',
      runtimeState: input.runtimeState ?? 'WAITING_AUTHORIZATION',
      adminApproved: input.adminApproved ?? false,
      liveApproved: input.liveApproved ?? false,
      liveApprovedBy: input.liveApprovedBy ?? null,
      liveApprovedAt: input.liveApprovedAt ?? null,
      magicNumber: input.magicNumber ?? 740001,
      instanceId: input.instanceId ?? null,
      presetName: input.presetName ?? 'Demo_Conservative',
      lastBarTime: input.lastBarTime ?? null,
      lastSignalKey: input.lastSignalKey ?? null,
      lastTradeAt: input.lastTradeAt ?? null,
      lastAnalysisAt: input.lastAnalysisAt ?? null,
      lastSignalSummary: input.lastSignalSummary ?? null,
      createdAt: now,
      updatedAt: now,
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO ea_assignments (
          id, user_id, broker_account_id, ea_id, execution_engine, worker_id,
          activation_status, trading_enabled, selected_strategy, runtime_state,
          admin_approved, live_approved, live_approved_by, live_approved_at,
          magic_number, instance_id, preset_name, symbol, timeframe, session_lock_token,
          activated_by, activated_at, paused_at, revoked_at, emergency_stopped_at,
          last_bar_time, last_signal_key, last_trade_at, last_analysis_at, last_signal_summary
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)`,
        [
          rec.id,
          rec.userId,
          rec.brokerAccountId,
          rec.eaId,
          rec.executionEngine,
          rec.workerId,
          rec.activationStatus,
          rec.tradingEnabled,
          rec.selectedStrategy,
          rec.runtimeState,
          rec.adminApproved,
          rec.liveApproved,
          rec.liveApprovedBy,
          rec.liveApprovedAt,
          rec.magicNumber,
          rec.instanceId,
          rec.presetName,
          rec.symbol,
          rec.timeframe,
          rec.sessionLockToken,
          rec.activatedBy,
          rec.activatedAt,
          rec.pausedAt,
          rec.revokedAt,
          rec.emergencyStoppedAt,
          rec.lastBarTime ?? null,
          rec.lastSignalKey ?? null,
          rec.lastTradeAt ?? null,
          rec.lastAnalysisAt ?? null,
          rec.lastSignalSummary ?? null,
        ]
      );
      return rec;
    }
    if (this.state.eaAssignments.some((a) => a.brokerAccountId === rec.brokerAccountId)) {
      throw new Error('Duplicate EA assignment blocked: account already has an assigned EA.');
    }
    this.state.eaAssignments.unshift(rec);
    this.persistFallback();
    return rec;
  }

  async updateEaAssignment(
    id: string,
    patch: Partial<EaAssignmentRecord>
  ): Promise<EaAssignmentRecord | undefined> {
    this.invalidateCache('eaAssignments:');
    const now = new Date().toISOString();
    if (this.pool) {
      const existing = await this.getEaAssignmentById(id);
      if (!existing) return undefined;
      const merged = { ...existing, ...patch, updatedAt: now };
      await this.pool.query(
        `UPDATE ea_assignments SET
          ea_id = $1, execution_engine = $2, worker_id = $3, activation_status = $4,
          trading_enabled = $5, selected_strategy = $6, runtime_state = $7,
          admin_approved = $8, live_approved = $9, live_approved_by = $10, live_approved_at = $11,
          magic_number = $12, instance_id = $13, preset_name = $14,
          symbol = $15, timeframe = $16, session_lock_token = $17,
          activated_by = $18, activated_at = $19, paused_at = $20, revoked_at = $21,
          emergency_stopped_at = $22, last_bar_time = $23, last_signal_key = $24,
          last_trade_at = $25, last_analysis_at = $26, last_signal_summary = $27, updated_at = NOW()
         WHERE id = $28`,
        [
          merged.eaId,
          merged.executionEngine,
          merged.workerId,
          merged.activationStatus,
          merged.tradingEnabled,
          merged.selectedStrategy,
          merged.runtimeState,
          merged.adminApproved,
          merged.liveApproved,
          merged.liveApprovedBy,
          merged.liveApprovedAt,
          merged.magicNumber,
          merged.instanceId,
          merged.presetName,
          merged.symbol,
          merged.timeframe,
          merged.sessionLockToken,
          merged.activatedBy,
          merged.activatedAt,
          merged.pausedAt,
          merged.revokedAt,
          merged.emergencyStoppedAt,
          merged.lastBarTime ?? null,
          merged.lastSignalKey ?? null,
          merged.lastTradeAt ?? null,
          merged.lastAnalysisAt ?? null,
          merged.lastSignalSummary ?? null,
          id,
        ]
      );
      return merged;
    }
    const existing = this.state.eaAssignments.find((a) => a.id === id);
    if (!existing) return undefined;
    Object.assign(existing, patch, { updatedAt: now });
    this.persistFallback();
    return existing;
  }

  async claimStrategySignal(assignmentId: string, barTime: number, signalKey: string): Promise<boolean> {
    this.invalidateCache('eaAssignments:');
    if (this.pool) {
      const res = await this.pool.query(
        `UPDATE ea_assignments
         SET last_bar_time = $2, last_signal_key = $3, updated_at = NOW()
         WHERE id = $1
           AND (last_signal_key IS DISTINCT FROM $3)
           AND (last_bar_time IS DISTINCT FROM $2)
         RETURNING id`,
        [assignmentId, barTime, signalKey]
      );
      return (res.rowCount ?? 0) > 0;
    }
    const existing = this.state.eaAssignments.find((a) => a.id === assignmentId);
    if (!existing) return false;
    if (existing.lastSignalKey === signalKey || existing.lastBarTime === barTime) {
      return false;
    }
    existing.lastBarTime = barTime;
    existing.lastSignalKey = signalKey;
    existing.updatedAt = new Date().toISOString();
    this.persistFallback();
    return true;
  }

  async releaseStrategySignal(assignmentId: string, expectedSignalKey: string): Promise<void> {
    this.invalidateCache('eaAssignments:');
    if (this.pool) {
      await this.pool.query(
        `UPDATE ea_assignments
         SET last_bar_time = NULL, last_signal_key = NULL, updated_at = NOW()
         WHERE id = $1 AND last_signal_key = $2`,
        [assignmentId, expectedSignalKey]
      );
      return;
    }
    const existing = this.state.eaAssignments.find((a) => a.id === assignmentId);
    if (existing && existing.lastSignalKey === expectedSignalKey) {
      existing.lastBarTime = null;
      existing.lastSignalKey = null;
      existing.updatedAt = new Date().toISOString();
      this.persistFallback();
    }
  }

  async deleteEaAssignment(id: string): Promise<boolean> {
    this.invalidateCache('eaAssignments:');
    if (this.pool) {
      const res = await this.pool.query('DELETE FROM ea_assignments WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.eaAssignments.findIndex((a) => a.id === id);
    if (idx === -1) return false;
    this.state.eaAssignments.splice(idx, 1);
    this.state.eaConfigurations = this.state.eaConfigurations.filter((c) => c.assignmentId !== id);
    this.state.eaDeployments = this.state.eaDeployments.filter((d) => d.assignmentId !== id);
    this.persistFallback();
    return true;
  }

  // ---------------- EA CONFIGURATIONS ----------------
  private mapPgEaConfig(r: any): EaConfigurationRecord {
    return {
      id: r.id,
      assignmentId: r.assignment_id,
      brokerAccountId: r.broker_account_id,
      userId: r.user_id,
      presetName: r.preset_name,
      useEx4Defaults: Boolean(r.use_ex4_defaults),
      parameters: r.parameters ?? {},
      presetIni: r.preset_ini ?? '',
      version: Number(r.version ?? 1),
      updatedBy: r.updated_by ?? null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async listEaConfigurations(): Promise<EaConfigurationRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM ea_configurations ORDER BY updated_at DESC');
      return res.rows.map((r) => this.mapPgEaConfig(r));
    }
    return this.state.eaConfigurations;
  }

  async getEaConfigurationByAssignment(assignmentId: string): Promise<EaConfigurationRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM ea_configurations WHERE assignment_id = $1', [assignmentId]);
      return res.rows[0] ? this.mapPgEaConfig(res.rows[0]) : undefined;
    }
    return this.state.eaConfigurations.find((c) => c.assignmentId === assignmentId);
  }

  async upsertEaConfiguration(input: {
    assignmentId: string;
    brokerAccountId: string;
    userId: string;
    presetName: string;
    useEx4Defaults: boolean;
    parameters: Record<string, string | number | boolean>;
    presetIni: string;
    updatedBy: string | null;
  }): Promise<EaConfigurationRecord> {
    const now = new Date().toISOString();
    if (this.pool) {
      const res = await this.pool.query(
        `INSERT INTO ea_configurations (
          id, assignment_id, broker_account_id, user_id, preset_name, use_ex4_defaults,
          parameters, preset_ini, version, updated_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,1,$9)
        ON CONFLICT (assignment_id) DO UPDATE SET
          preset_name = EXCLUDED.preset_name,
          use_ex4_defaults = EXCLUDED.use_ex4_defaults,
          parameters = EXCLUDED.parameters,
          preset_ini = EXCLUDED.preset_ini,
          version = ea_configurations.version + 1,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
        RETURNING *`,
        [
          generateId(),
          input.assignmentId,
          input.brokerAccountId,
          input.userId,
          input.presetName,
          input.useEx4Defaults,
          JSON.stringify(input.parameters),
          input.presetIni,
          input.updatedBy,
        ]
      );
      return this.mapPgEaConfig(res.rows[0]);
    }
    const existing = this.state.eaConfigurations.find((c) => c.assignmentId === input.assignmentId);
    if (existing) {
      Object.assign(existing, input, { version: existing.version + 1, updatedAt: now });
      this.persistFallback();
      return existing;
    }
    const rec: EaConfigurationRecord = {
      id: generateId(),
      ...input,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.state.eaConfigurations.unshift(rec);
    this.persistFallback();
    return rec;
  }

  // ---------------- RISK SETTINGS ----------------
  private mapPgRiskSettings(r: any): RiskSettingsRecord {
    return {
      id: r.id,
      brokerAccountId: r.broker_account_id,
      userId: r.user_id,
      maxLotSize: Number(r.max_lot_size),
      maxOpenPositions: Number(r.max_open_positions),
      maxDailyLoss: Number(r.max_daily_loss),
      maxDrawdownPct: Number(r.max_drawdown_pct),
      maxSpreadPoints: Number(r.max_spread_points),
      sessionStartUtc: r.session_start_utc,
      sessionEndUtc: r.session_end_utc,
      allowedSessions: r.allowed_sessions ?? ['London', 'NewYork'],
      emergencyStop: Boolean(r.emergency_stop),
      updatedBy: r.updated_by ?? null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async listRiskSettings(): Promise<RiskSettingsRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM risk_settings ORDER BY updated_at DESC');
      return res.rows.map((r) => this.mapPgRiskSettings(r));
    }
    return this.state.riskSettings;
  }

  async getRiskSettingsByAccount(brokerAccountId: string): Promise<RiskSettingsRecord | undefined> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM risk_settings WHERE broker_account_id = $1', [brokerAccountId]);
      return res.rows[0] ? this.mapPgRiskSettings(res.rows[0]) : undefined;
    }
    return this.state.riskSettings.find((r) => r.brokerAccountId === brokerAccountId);
  }

  async upsertRiskSettings(
    brokerAccountId: string,
    userId: string,
    patch: Partial<Omit<RiskSettingsRecord, 'id' | 'brokerAccountId' | 'userId' | 'createdAt' | 'updatedAt'>>,
    updatedBy: string | null
  ): Promise<RiskSettingsRecord> {
    const now = new Date().toISOString();
    const existing = await this.getRiskSettingsByAccount(brokerAccountId);
    const merged: RiskSettingsRecord = {
      id: existing?.id ?? generateId(),
      brokerAccountId,
      userId,
      maxLotSize: patch.maxLotSize ?? existing?.maxLotSize ?? 1.0,
      maxOpenPositions: patch.maxOpenPositions ?? existing?.maxOpenPositions ?? 5,
      maxDailyLoss: patch.maxDailyLoss ?? existing?.maxDailyLoss ?? 500,
      maxDrawdownPct: patch.maxDrawdownPct ?? existing?.maxDrawdownPct ?? 15,
      maxSpreadPoints: patch.maxSpreadPoints ?? existing?.maxSpreadPoints ?? 30,
      sessionStartUtc: patch.sessionStartUtc ?? existing?.sessionStartUtc ?? '00:00',
      sessionEndUtc: patch.sessionEndUtc ?? existing?.sessionEndUtc ?? '23:59',
      allowedSessions: patch.allowedSessions ?? existing?.allowedSessions ?? ['London', 'NewYork', 'Tokyo', 'Sydney'],
      emergencyStop: patch.emergencyStop ?? existing?.emergencyStop ?? false,
      updatedBy,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    if (this.pool) {
      const res = await this.pool.query(
        `INSERT INTO risk_settings (
          id, broker_account_id, user_id, max_lot_size, max_open_positions,
          max_daily_loss, max_drawdown_pct, max_spread_points, session_start_utc,
          session_end_utc, allowed_sessions, emergency_stop, updated_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)
        ON CONFLICT (broker_account_id) DO UPDATE SET
          max_lot_size = EXCLUDED.max_lot_size,
          max_open_positions = EXCLUDED.max_open_positions,
          max_daily_loss = EXCLUDED.max_daily_loss,
          max_drawdown_pct = EXCLUDED.max_drawdown_pct,
          max_spread_points = EXCLUDED.max_spread_points,
          session_start_utc = EXCLUDED.session_start_utc,
          session_end_utc = EXCLUDED.session_end_utc,
          allowed_sessions = EXCLUDED.allowed_sessions,
          emergency_stop = EXCLUDED.emergency_stop,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
        RETURNING *`,
        [
          merged.id,
          merged.brokerAccountId,
          merged.userId,
          merged.maxLotSize,
          merged.maxOpenPositions,
          merged.maxDailyLoss,
          merged.maxDrawdownPct,
          merged.maxSpreadPoints,
          merged.sessionStartUtc,
          merged.sessionEndUtc,
          JSON.stringify(merged.allowedSessions),
          merged.emergencyStop,
          merged.updatedBy,
        ]
      );
      return this.mapPgRiskSettings(res.rows[0]);
    }
    if (existing) {
      Object.assign(existing, merged);
    } else {
      this.state.riskSettings.unshift(merged);
    }
    this.persistFallback();
    return merged;
  }

  // ---------------- EA DEPLOYMENTS ----------------
  private mapPgDeployment(r: any): EaDeploymentRecord {
    return {
      id: r.id,
      assignmentId: r.assignment_id,
      brokerAccountId: r.broker_account_id,
      userId: r.user_id,
      executionEngine: r.execution_engine,
      targetRef: r.target_ref ?? null,
      ex4Sha256: r.ex4_sha256,
      status: r.status,
      terminalConfirmed: Boolean(r.terminal_confirmed),
      confirmationDetails: r.confirmation_details ?? {},
      lastError: r.last_error ?? null,
      confirmedAt: r.confirmed_at ? new Date(r.confirmed_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async listEaDeployments(assignmentId?: string): Promise<EaDeploymentRecord[]> {
    if (this.pool) {
      const res = assignmentId
        ? await this.pool.query('SELECT * FROM ea_deployments WHERE assignment_id = $1 ORDER BY created_at DESC', [assignmentId])
        : await this.pool.query('SELECT * FROM ea_deployments ORDER BY created_at DESC LIMIT 200');
      return res.rows.map((r) => this.mapPgDeployment(r));
    }
    return this.state.eaDeployments
      .filter((d) => !assignmentId || d.assignmentId === assignmentId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createEaDeployment(
    input: Omit<EaDeploymentRecord, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<EaDeploymentRecord> {
    const now = new Date().toISOString();
    const rec: EaDeploymentRecord = { id: generateId(), ...input, createdAt: now, updatedAt: now };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO ea_deployments (
          id, assignment_id, broker_account_id, user_id, execution_engine, target_ref,
          ex4_sha256, status, terminal_confirmed, confirmation_details, last_error, confirmed_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12)`,
        [
          rec.id,
          rec.assignmentId,
          rec.brokerAccountId,
          rec.userId,
          rec.executionEngine,
          rec.targetRef,
          rec.ex4Sha256,
          rec.status,
          rec.terminalConfirmed,
          JSON.stringify(rec.confirmationDetails),
          rec.lastError,
          rec.confirmedAt,
        ]
      );
      return rec;
    }
    this.state.eaDeployments.unshift(rec);
    this.persistFallback();
    return rec;
  }

  async updateEaDeployment(
    id: string,
    patch: Partial<EaDeploymentRecord>
  ): Promise<EaDeploymentRecord | undefined> {
    const now = new Date().toISOString();
    if (this.pool) {
      const list = await this.listEaDeployments();
      const existing = list.find((d) => d.id === id);
      if (!existing) return undefined;
      const merged = { ...existing, ...patch, updatedAt: now };
      await this.pool.query(
        `UPDATE ea_deployments SET
          target_ref = $1, status = $2, terminal_confirmed = $3,
          confirmation_details = $4::jsonb, last_error = $5, confirmed_at = $6, updated_at = NOW()
         WHERE id = $7`,
        [
          merged.targetRef,
          merged.status,
          merged.terminalConfirmed,
          JSON.stringify(merged.confirmationDetails),
          merged.lastError,
          merged.confirmedAt,
          id,
        ]
      );
      return merged;
    }
    const d = this.state.eaDeployments.find((item) => item.id === id);
    if (!d) return undefined;
    Object.assign(d, patch, { updatedAt: now });
    this.persistFallback();
    return d;
  }

  // ---------------- EA EXECUTION LOGS ----------------
  async recordEaExecutionLog(
    entry: Omit<EaExecutionLogRecord, 'id' | 'createdAt'>
  ): Promise<EaExecutionLogRecord> {
    const rec: EaExecutionLogRecord = {
      id: generateId(),
      ...entry,
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO ea_execution_logs (
          id, assignment_id, broker_account_id, user_id, execution_engine,
          worker_id, level, event_type, message, details
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
        [
          rec.id,
          rec.assignmentId,
          rec.brokerAccountId,
          rec.userId,
          rec.executionEngine,
          rec.workerId,
          rec.level,
          rec.eventType,
          rec.message,
          JSON.stringify(rec.details),
        ]
      );
      return rec;
    }
    this.state.eaExecutionLogs.unshift(rec);
    if (this.state.eaExecutionLogs.length > 1000) this.state.eaExecutionLogs.length = 1000;
    this.persistFallback();
    return rec;
  }

  async listEaExecutionLogs(accountId?: string, limit = 200): Promise<EaExecutionLogRecord[]> {
    if (this.pool) {
      const res = accountId
        ? await this.pool.query(
            'SELECT * FROM ea_execution_logs WHERE broker_account_id = $1 ORDER BY created_at DESC LIMIT $2',
            [accountId, limit]
          )
        : await this.pool.query('SELECT * FROM ea_execution_logs ORDER BY created_at DESC LIMIT $1', [limit]);
      return res.rows.map((r) => ({
        id: r.id,
        assignmentId: r.assignment_id ?? null,
        brokerAccountId: r.broker_account_id,
        userId: r.user_id,
        executionEngine: r.execution_engine,
        workerId: r.worker_id ?? null,
        level: r.level,
        eventType: r.event_type,
        message: r.message,
        details: r.details ?? {},
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.eaExecutionLogs
      .filter((l) => !accountId || l.brokerAccountId === accountId)
      .slice(0, limit);
  }

  async listEaExecutionLogsPaginated(params: {
    accountId?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: EaExecutionLogRecord[]; pagination: PaginationMeta }> {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(200, Math.max(1, params.limit ?? 50));
    const offset = (page - 1) * limit;

    if (this.pool) {
      const countRes = params.accountId
        ? await this.pool.query('SELECT COUNT(*)::int AS total FROM ea_execution_logs WHERE broker_account_id = $1', [
            params.accountId,
          ])
        : await this.pool.query('SELECT COUNT(*)::int AS total FROM ea_execution_logs');
      const total = Number(countRes.rows[0]?.total ?? 0);
      const res = params.accountId
        ? await this.pool.query(
            'SELECT * FROM ea_execution_logs WHERE broker_account_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
            [params.accountId, limit, offset]
          )
        : await this.pool.query('SELECT * FROM ea_execution_logs ORDER BY created_at DESC LIMIT $1 OFFSET $2', [
            limit,
            offset,
          ]);
      return {
        items: res.rows.map((r) => ({
          id: r.id,
          assignmentId: r.assignment_id ?? null,
          brokerAccountId: r.broker_account_id,
          userId: r.user_id,
          executionEngine: r.execution_engine,
          workerId: r.worker_id ?? null,
          level: r.level,
          eventType: r.event_type,
          message: r.message,
          details: r.details ?? {},
          createdAt: new Date(r.created_at).toISOString(),
        })),
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    }

    const filtered = this.state.eaExecutionLogs.filter((l) => !params.accountId || l.brokerAccountId === params.accountId);
    const total = filtered.length;
    return {
      items: filtered.slice(offset, offset + limit),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ---------------- WORKER COMMANDS ----------------
  async enqueueWorkerCommand(
    input: Omit<WorkerCommandRecord, 'id' | 'status' | 'ackMessage' | 'createdAt' | 'acknowledgedAt'>
  ): Promise<WorkerCommandRecord> {
    const rec: WorkerCommandRecord = {
      id: generateId(),
      ...input,
      status: 'pending',
      ackMessage: null,
      createdAt: new Date().toISOString(),
      acknowledgedAt: null,
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO worker_commands (
          id, worker_id, assignment_id, broker_account_id, user_id, command_type, payload, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'pending')`,
        [
          rec.id,
          rec.workerId,
          rec.assignmentId,
          rec.brokerAccountId,
          rec.userId,
          rec.commandType,
          JSON.stringify(rec.payload),
        ]
      );
      return rec;
    }
    this.state.workerCommands.push(rec);
    this.persistFallback();
    return rec;
  }

  async listPendingWorkerCommands(workerId: string): Promise<WorkerCommandRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT * FROM worker_commands
         WHERE status IN ('pending', 'dispatched') AND (worker_id = $1 OR worker_id IS NULL)
         ORDER BY created_at ASC LIMIT 50`,
        [workerId]
      );
      return res.rows.map((r) => ({
        id: r.id,
        workerId: r.worker_id ?? null,
        assignmentId: r.assignment_id,
        brokerAccountId: r.broker_account_id,
        userId: r.user_id,
        commandType: r.command_type,
        payload: r.payload ?? {},
        status: r.status,
        ackMessage: r.ack_message ?? null,
        createdAt: new Date(r.created_at).toISOString(),
        acknowledgedAt: r.acknowledged_at ? new Date(r.acknowledged_at).toISOString() : null,
      }));
    }
    return this.state.workerCommands.filter(
      (c) => (c.status === 'pending' || c.status === 'dispatched') && (!c.workerId || c.workerId === workerId)
    );
  }

  async acknowledgeWorkerCommand(
    commandId: string,
    status: 'acknowledged' | 'failed',
    ackMessage: string
  ): Promise<WorkerCommandRecord | undefined> {
    const now = new Date().toISOString();
    if (this.pool) {
      const res = await this.pool.query(
        `UPDATE worker_commands SET status = $1, ack_message = $2, acknowledged_at = NOW()
         WHERE id = $3 RETURNING *`,
        [status, ackMessage, commandId]
      );
      const r = res.rows[0];
      if (!r) return undefined;
      return {
        id: r.id,
        workerId: r.worker_id ?? null,
        assignmentId: r.assignment_id,
        brokerAccountId: r.broker_account_id,
        userId: r.user_id,
        commandType: r.command_type,
        payload: r.payload ?? {},
        status: r.status,
        ackMessage: r.ack_message ?? null,
        createdAt: new Date(r.created_at).toISOString(),
        acknowledgedAt: r.acknowledged_at ? new Date(r.acknowledged_at).toISOString() : null,
      };
    }
    const cmd = this.state.workerCommands.find((c) => c.id === commandId);
    if (!cmd) return undefined;
    cmd.status = status;
    cmd.ackMessage = ackMessage;
    cmd.acknowledgedAt = now;
    this.persistFallback();
    return cmd;
  }

  // ---------------- NATIVE MT5 & CUSTOM STRATEGIES (ADMIN CRUD) ----------------
  private mapPgStrategy(r: any): EaStrategyRecord {
    return {
      id: r.id,
      code: r.code,
      numericCode: Number(r.numeric_code),
      name: r.name,
      description: r.description ?? '',
      baseEngine: (r.base_engine ?? (['NONE', 'TREND', 'BREAKOUT', 'MEAN_REVERSION', 'MOMENTUM'].includes(r.code) ? r.code : 'TREND')) as BuiltInStrategyEngine,
      parameters: r.parameters ?? {},
      allowedSymbols: Array.isArray(r.allowed_symbols) ? r.allowed_symbols : ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'],
      timeframe: r.timeframe ?? 'M5',
      riskDefaults: r.risk_defaults ?? { fixedLotSize: 0.01, stopLossPoints: 150, takeProfitPoints: 300, trailingStopPoints: 80 },
      isSystem: Boolean(r.is_system ?? ['NONE', 'TREND', 'BREAKOUT', 'MEAN_REVERSION', 'MOMENTUM'].includes(r.code)),
      isActive: Boolean(r.is_active),
      classification: (r.classification ?? 'INSUFFICIENT_EVIDENCE') as StrategyClassification,
      liveApproved: Boolean(r.live_approved ?? false),
      liveApprovedBy: r.live_approved_by ?? null,
      liveApprovedAt: r.live_approved_at ? new Date(r.live_approved_at).toISOString() : null,
      validationStatusReason:
        r.validation_status_reason ??
        'Awaiting historical backtest, out-of-sample, and 48-hour (2-day) forward demo evaluation.',
      rankingScore: Number(r.ranking_score ?? 0),
      latestEvaluationId: r.latest_evaluation_id ?? null,
      demoTestStartedAt: r.demo_test_started_at ? new Date(r.demo_test_started_at).toISOString() : null,
      demoTimerResetAt: r.demo_timer_reset_at ? new Date(r.demo_timer_reset_at).toISOString() : null,
      demoTimerResetReason: r.demo_timer_reset_reason ?? null,
      createdBy: r.created_by ?? null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date(r.created_at).toISOString(),
    };
  }

  async listEaStrategies(): Promise<EaStrategyRecord[]> {
    const cached = this.getCached<EaStrategyRecord[]>('eaStrategies:all');
    if (cached) return cached;
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM ea_strategies ORDER BY numeric_code ASC, created_at ASC');
      return this.setCached(
        'eaStrategies:all',
        res.rows.map((r) => this.mapPgStrategy(r)),
        30_000
      );
    }
    return [...this.state.eaStrategies].sort((a, b) => a.numericCode - b.numericCode);
  }

  async getEaStrategyByIdOrCode(idOrCode: string): Promise<EaStrategyRecord | undefined> {
    const all = await this.listEaStrategies();
    const target = idOrCode.trim();
    return all.find((s) => s.id === target || s.code.toUpperCase() === target.toUpperCase());
  }

  async createEaStrategy(input: {
    code: string;
    name: string;
    description: string;
    baseEngine: BuiltInStrategyEngine;
    parameters?: Record<string, string | number | boolean>;
    allowedSymbols?: string[];
    timeframe?: string;
    riskDefaults?: Record<string, number | boolean>;
    isActive?: boolean;
    createdBy?: string | null;
  }): Promise<EaStrategyRecord> {
    this.invalidateCache('eaStrategies:');
    const normalizedCode = input.code
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '_')
      .slice(0, 32);
    if (!normalizedCode || normalizedCode.length < 2) {
      throw new Error('Strategy code must be at least 2 alphanumeric/underscore characters.');
    }
    const existing = await this.listEaStrategies();
    if (existing.some((s) => s.code.toUpperCase() === normalizedCode)) {
      throw new Error(`Strategy code '${normalizedCode}' already exists.`);
    }
    const nextNumeric = existing.reduce((max, s) => Math.max(max, s.numericCode), 4) + 1;
    const now = new Date().toISOString();
    const rec: EaStrategyRecord = {
      id: generateId(),
      code: normalizedCode,
      numericCode: nextNumeric,
      name: input.name.trim(),
      description: input.description.trim(),
      baseEngine: input.baseEngine,
      parameters: input.parameters ?? {},
      allowedSymbols: input.allowedSymbols?.length ? input.allowedSymbols : ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'],
      timeframe: input.timeframe ?? 'M5',
      riskDefaults: input.riskDefaults ?? { fixedLotSize: 0.01, stopLossPoints: 150, takeProfitPoints: 300, trailingStopPoints: 80 },
      isSystem: false,
      isActive: input.isActive ?? true,
      classification: 'INSUFFICIENT_EVIDENCE',
      liveApproved: false,
      liveApprovedBy: null,
      liveApprovedAt: null,
      validationStatusReason: 'Newly created strategy awaiting historical backtest, OOS, and 48-hour (2-day) forward demo evaluation.',
      rankingScore: 0,
      latestEvaluationId: null,
      demoTestStartedAt: null,
      demoTimerResetAt: null,
      demoTimerResetReason: null,
      createdBy: input.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
    };

    if (this.pool) {
      await this.pool.query(
        `INSERT INTO ea_strategies (
          id, code, numeric_code, name, description, base_engine, parameters,
          allowed_symbols, timeframe, risk_defaults, is_system, is_active,
          classification, live_approved, validation_status_reason, ranking_score, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10::jsonb,FALSE,$11,$12,FALSE,$13,0,$14)`,
        [
          rec.id,
          rec.code,
          rec.numericCode,
          rec.name,
          rec.description,
          rec.baseEngine,
          JSON.stringify(rec.parameters),
          JSON.stringify(rec.allowedSymbols),
          rec.timeframe,
          JSON.stringify(rec.riskDefaults),
          rec.isActive,
          rec.classification,
          rec.validationStatusReason,
          rec.createdBy,
        ]
      );
      return rec;
    }
    this.state.eaStrategies.push(rec);
    this.persistFallback();
    return rec;
  }

  async updateEaStrategy(
    idOrCode: string,
    patch: Partial<
      Pick<
        EaStrategyRecord,
        | 'name'
        | 'description'
        | 'baseEngine'
        | 'parameters'
        | 'allowedSymbols'
        | 'timeframe'
        | 'riskDefaults'
        | 'isActive'
        | 'classification'
        | 'liveApproved'
        | 'liveApprovedBy'
        | 'liveApprovedAt'
        | 'validationStatusReason'
        | 'rankingScore'
        | 'latestEvaluationId'
        | 'demoTestStartedAt'
        | 'demoTimerResetAt'
        | 'demoTimerResetReason'
      >
    >
  ): Promise<EaStrategyRecord | undefined> {
    this.invalidateCache('eaStrategies:');
    const existing = await this.getEaStrategyByIdOrCode(idOrCode);
    if (!existing) return undefined;
    const now = new Date().toISOString();
    const merged: EaStrategyRecord = {
      ...existing,
      ...patch,
      baseEngine: existing.code === 'NONE' ? 'NONE' : (patch.baseEngine ?? existing.baseEngine),
      updatedAt: now,
    };
    if (this.pool) {
      await this.pool.query(
        `UPDATE ea_strategies SET
          name = $1, description = $2, base_engine = $3, parameters = $4::jsonb,
          allowed_symbols = $5::jsonb, timeframe = $6, risk_defaults = $7::jsonb,
          is_active = $8, classification = $9, live_approved = $10, live_approved_by = $11,
          live_approved_at = $12, validation_status_reason = $13, ranking_score = $14,
          latest_evaluation_id = $15, demo_test_started_at = $16, demo_timer_reset_at = $17,
          demo_timer_reset_reason = $18, updated_at = NOW()
         WHERE id = $19`,
        [
          merged.name,
          merged.description,
          merged.baseEngine,
          JSON.stringify(merged.parameters),
          JSON.stringify(merged.allowedSymbols),
          merged.timeframe,
          JSON.stringify(merged.riskDefaults),
          merged.isActive,
          merged.classification ?? 'INSUFFICIENT_EVIDENCE',
          Boolean(merged.liveApproved),
          merged.liveApprovedBy ?? null,
          merged.liveApprovedAt ?? null,
          merged.validationStatusReason ?? '',
          Number(merged.rankingScore ?? 0),
          merged.latestEvaluationId ?? null,
          merged.demoTestStartedAt ?? null,
          merged.demoTimerResetAt ?? null,
          merged.demoTimerResetReason ?? null,
          existing.id,
        ]
      );
      return merged;
    }
    const idx = this.state.eaStrategies.findIndex((s) => s.id === existing.id);
    if (idx >= 0) {
      this.state.eaStrategies[idx] = merged;
      this.persistFallback();
    }
    return merged;
  }

  async deleteEaStrategy(idOrCode: string): Promise<{ deleted: boolean; reason?: string }> {
    this.invalidateCache('eaStrategies:');
    const existing = await this.getEaStrategyByIdOrCode(idOrCode);
    if (!existing) return { deleted: false, reason: 'Strategy not found.' };
    if (existing.isSystem || ['NONE', 'TREND', 'BREAKOUT', 'MEAN_REVERSION', 'MOMENTUM'].includes(existing.code)) {
      return { deleted: false, reason: 'Built-in core strategies cannot be deleted; you may deactivate them instead.' };
    }
    const assignments = await this.listEaAssignments();
    if (assignments.some((a) => a.selectedStrategy === existing.code && a.activationStatus === 'active')) {
      return { deleted: false, reason: 'Strategy is actively assigned to a running account. Pause or reassign first.' };
    }
    if (this.pool) {
      await this.pool.query(
        `UPDATE ea_assignments SET selected_strategy = 'NONE', updated_at = NOW() WHERE selected_strategy = $1`,
        [existing.code]
      );
      await this.pool.query(
        `UPDATE ea_instances SET selected_strategy = 'NONE', updated_at = NOW() WHERE selected_strategy = $1`,
        [existing.code]
      );
      const res = await this.pool.query('DELETE FROM ea_strategies WHERE id = $1 AND is_system = FALSE', [existing.id]);
      return { deleted: (res.rowCount ?? 0) > 0 };
    }
    for (const a of this.state.eaAssignments) {
      if (a.selectedStrategy === existing.code) a.selectedStrategy = 'NONE';
    }
    for (const inst of this.state.eaInstances) {
      if (inst.selectedStrategy === existing.code) inst.selectedStrategy = 'NONE';
    }
    this.state.eaStrategies = this.state.eaStrategies.filter((s) => s.id !== existing.id);
    this.persistFallback();
    return { deleted: true };
  }

  async listEaStrategyVersions(): Promise<EaStrategyVersionRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM ea_strategy_versions ORDER BY strategy_code ASC');
      return res.rows.map((r) => ({
        id: r.id,
        strategyCode: r.strategy_code,
        version: r.version,
        sourcePath: r.source_path,
        checksumSha256: r.checksum_sha256,
        defaultParams: r.default_params ?? {},
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.eaStrategyVersions;
  }

  async listEaInstances(): Promise<EaInstanceRecord[]> {
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM ea_instances ORDER BY updated_at DESC');
      return res.rows.map((r) => ({
        id: r.id,
        instanceId: r.instance_id,
        assignmentId: r.assignment_id,
        brokerAccountId: r.broker_account_id,
        userId: r.user_id,
        workerId: r.worker_id ?? null,
        expectedLogin: r.expected_login,
        expectedServer: r.expected_server,
        accountEnvironment: r.account_environment,
        runtimeState: r.runtime_state,
        selectedStrategy: r.selected_strategy,
        magicNumber: Number(r.magic_number),
        terminalConnected: Boolean(r.terminal_connected),
        mqlTradeAllowed: Boolean(r.mql_trade_allowed),
        terminalTradeAllowed: Boolean(r.terminal_trade_allowed),
        statusMessage: r.status_message,
        lastHeartbeatAt: r.last_heartbeat_at ? new Date(r.last_heartbeat_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      }));
    }
    return [...this.state.eaInstances].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getEaInstanceByInstanceId(instanceId: string): Promise<EaInstanceRecord | undefined> {
    const items = await this.listEaInstances();
    return items.find((i) => i.instanceId === instanceId);
  }

  async getEaInstanceByAccountId(accountId: string): Promise<EaInstanceRecord | undefined> {
    const items = await this.listEaInstances();
    return items.find((i) => i.brokerAccountId === accountId);
  }

  async upsertEaInstance(
    input: Omit<EaInstanceRecord, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<EaInstanceRecord> {
    const now = new Date().toISOString();
    if (this.pool) {
      const res = await this.pool.query(
        `INSERT INTO ea_instances (
          id, instance_id, assignment_id, broker_account_id, user_id, worker_id,
          expected_login, expected_server, account_environment, runtime_state,
          selected_strategy, magic_number, terminal_connected, mql_trade_allowed,
          terminal_trade_allowed, status_message, last_heartbeat_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
        ON CONFLICT (broker_account_id) DO UPDATE SET
          instance_id = EXCLUDED.instance_id,
          assignment_id = EXCLUDED.assignment_id,
          worker_id = EXCLUDED.worker_id,
          expected_login = EXCLUDED.expected_login,
          expected_server = EXCLUDED.expected_server,
          account_environment = EXCLUDED.account_environment,
          runtime_state = EXCLUDED.runtime_state,
          selected_strategy = EXCLUDED.selected_strategy,
          magic_number = EXCLUDED.magic_number,
          terminal_connected = EXCLUDED.terminal_connected,
          mql_trade_allowed = EXCLUDED.mql_trade_allowed,
          terminal_trade_allowed = EXCLUDED.terminal_trade_allowed,
          status_message = EXCLUDED.status_message,
          last_heartbeat_at = COALESCE(EXCLUDED.last_heartbeat_at, ea_instances.last_heartbeat_at),
          updated_at = NOW()
        RETURNING *`,
        [
          generateId(),
          input.instanceId,
          input.assignmentId,
          input.brokerAccountId,
          input.userId,
          input.workerId,
          input.expectedLogin,
          input.expectedServer,
          input.accountEnvironment,
          input.runtimeState,
          input.selectedStrategy,
          input.magicNumber,
          input.terminalConnected,
          input.mqlTradeAllowed,
          input.terminalTradeAllowed,
          input.statusMessage,
          input.lastHeartbeatAt,
        ]
      );
      const r = res.rows[0];
      return {
        id: r.id,
        instanceId: r.instance_id,
        assignmentId: r.assignment_id,
        brokerAccountId: r.broker_account_id,
        userId: r.user_id,
        workerId: r.worker_id ?? null,
        expectedLogin: r.expected_login,
        expectedServer: r.expected_server,
        accountEnvironment: r.account_environment,
        runtimeState: r.runtime_state,
        selectedStrategy: r.selected_strategy,
        magicNumber: Number(r.magic_number),
        terminalConnected: Boolean(r.terminal_connected),
        mqlTradeAllowed: Boolean(r.mql_trade_allowed),
        terminalTradeAllowed: Boolean(r.terminal_trade_allowed),
        statusMessage: r.status_message,
        lastHeartbeatAt: r.last_heartbeat_at ? new Date(r.last_heartbeat_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      };
    }
    const existing = this.state.eaInstances.find(
      (i) => i.brokerAccountId === input.brokerAccountId || i.instanceId === input.instanceId
    );
    if (existing) {
      Object.assign(existing, input, { updatedAt: now });
      this.persistFallback();
      return existing;
    }
    const rec: EaInstanceRecord = { id: generateId(), ...input, createdAt: now, updatedAt: now };
    this.state.eaInstances.unshift(rec);
    this.persistFallback();
    return rec;
  }

  async recordEaAuthorization(
    input: Omit<EaAuthorizationRecord, 'id' | 'createdAt'>
  ): Promise<EaAuthorizationRecord> {
    const rec: EaAuthorizationRecord = { id: generateId(), ...input, createdAt: new Date().toISOString() };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO ea_authorizations (
          id, assignment_id, broker_account_id, user_id, instance_id, authorized,
          admin_approved, live_approved, selected_strategy, signature_hmac, granted_by, revoked_by, revoked_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          rec.id,
          rec.assignmentId,
          rec.brokerAccountId,
          rec.userId,
          rec.instanceId,
          rec.authorized,
          rec.adminApproved,
          rec.liveApproved,
          rec.selectedStrategy,
          rec.signatureHmac,
          rec.grantedBy,
          rec.revokedBy,
          rec.revokedAt,
        ]
      );
      return rec;
    }
    this.state.eaAuthorizations.unshift(rec);
    if (this.state.eaAuthorizations.length > 500) this.state.eaAuthorizations.length = 500;
    this.persistFallback();
    return rec;
  }

  async listEaAuthorizations(accountId?: string, limit = 100): Promise<EaAuthorizationRecord[]> {
    if (this.pool) {
      const res = accountId
        ? await this.pool.query(
            'SELECT * FROM ea_authorizations WHERE broker_account_id = $1 ORDER BY created_at DESC LIMIT $2',
            [accountId, limit]
          )
        : await this.pool.query('SELECT * FROM ea_authorizations ORDER BY created_at DESC LIMIT $1', [limit]);
      return res.rows.map((r) => ({
        id: r.id,
        assignmentId: r.assignment_id,
        brokerAccountId: r.broker_account_id,
        userId: r.user_id,
        instanceId: r.instance_id ?? null,
        authorized: Boolean(r.authorized),
        adminApproved: Boolean(r.admin_approved),
        liveApproved: Boolean(r.live_approved),
        selectedStrategy: r.selected_strategy,
        signatureHmac: r.signature_hmac,
        grantedBy: r.granted_by ?? null,
        revokedBy: r.revoked_by ?? null,
        revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.eaAuthorizations
      .filter((a) => !accountId || a.brokerAccountId === accountId)
      .slice(0, limit);
  }

  async recordEaTradeEvent(
    input: Omit<EaTradeEventRecord, 'id' | 'createdAt'>
  ): Promise<EaTradeEventRecord> {
    const rec: EaTradeEventRecord = { id: generateId(), ...input, createdAt: new Date().toISOString() };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO ea_trade_events (
          id, assignment_id, broker_account_id, user_id, instance_id, trans_type,
          order_ticket, deal_ticket, symbol, side, volume, price, retcode, profit, message
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          rec.id,
          rec.assignmentId,
          rec.brokerAccountId,
          rec.userId,
          rec.instanceId,
          rec.transType,
          rec.orderTicket,
          rec.dealTicket,
          rec.symbol,
          rec.side,
          rec.volume,
          rec.price,
          rec.retcode,
          rec.profit,
          rec.message,
        ]
      );
      return rec;
    }
    this.state.eaTradeEvents.unshift(rec);
    if (this.state.eaTradeEvents.length > 1000) this.state.eaTradeEvents.length = 1000;
    this.persistFallback();
    return rec;
  }

  async listEaTradeEvents(accountId?: string, limit = 150): Promise<EaTradeEventRecord[]> {
    if (this.pool) {
      const res = accountId
        ? await this.pool.query(
            'SELECT * FROM ea_trade_events WHERE broker_account_id = $1 ORDER BY created_at DESC LIMIT $2',
            [accountId, limit]
          )
        : await this.pool.query('SELECT * FROM ea_trade_events ORDER BY created_at DESC LIMIT $1', [limit]);
      return res.rows.map((r) => ({
        id: r.id,
        assignmentId: r.assignment_id ?? null,
        brokerAccountId: r.broker_account_id,
        userId: r.user_id,
        instanceId: r.instance_id ?? null,
        transType: Number(r.trans_type),
        orderTicket: Number(r.order_ticket),
        dealTicket: Number(r.deal_ticket),
        symbol: r.symbol,
        side: r.side,
        volume: Number(r.volume),
        price: Number(r.price),
        retcode: Number(r.retcode),
        profit: Number(r.profit),
        message: r.message,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.eaTradeEvents
      .filter((e) => !accountId || e.brokerAccountId === accountId)
      .slice(0, limit);
  }

  async recordEaTerminalHeartbeat(
    input: Omit<EaTerminalHeartbeatRecord, 'id' | 'createdAt'>
  ): Promise<EaTerminalHeartbeatRecord> {
    const rec: EaTerminalHeartbeatRecord = {
      id: generateId(),
      ...input,
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO ea_terminal_heartbeats (
          id, instance_id, assignment_id, broker_account_id, user_id, runtime_state,
          selected_strategy, balance, equity, margin, free_margin,
          terminal_connected, mql_trade_allowed, terminal_trade_allowed, trading_enabled
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          rec.id,
          rec.instanceId,
          rec.assignmentId,
          rec.brokerAccountId,
          rec.userId,
          rec.runtimeState,
          rec.selectedStrategy,
          rec.balance,
          rec.equity,
          rec.margin,
          rec.freeMargin,
          rec.terminalConnected,
          rec.mqlTradeAllowed,
          rec.terminalTradeAllowed,
          rec.tradingEnabled,
        ]
      );
      return rec;
    }
    this.state.eaTerminalHeartbeats.unshift(rec);
    if (this.state.eaTerminalHeartbeats.length > 500) this.state.eaTerminalHeartbeats.length = 500;
    this.persistFallback();
    return rec;
  }

  async listEaTerminalHeartbeats(accountId?: string, limit = 100): Promise<EaTerminalHeartbeatRecord[]> {
    if (this.pool) {
      const res = accountId
        ? await this.pool.query(
            'SELECT * FROM ea_terminal_heartbeats WHERE broker_account_id = $1 ORDER BY created_at DESC LIMIT $2',
            [accountId, limit]
          )
        : await this.pool.query('SELECT * FROM ea_terminal_heartbeats ORDER BY created_at DESC LIMIT $1', [limit]);
      return res.rows.map((r) => ({
        id: r.id,
        instanceId: r.instance_id,
        assignmentId: r.assignment_id ?? null,
        brokerAccountId: r.broker_account_id,
        userId: r.user_id,
        runtimeState: r.runtime_state,
        selectedStrategy: r.selected_strategy,
        balance: Number(r.balance),
        equity: Number(r.equity),
        margin: Number(r.margin),
        freeMargin: Number(r.free_margin),
        terminalConnected: Boolean(r.terminal_connected),
        mqlTradeAllowed: Boolean(r.mql_trade_allowed),
        terminalTradeAllowed: Boolean(r.terminal_trade_allowed),
        tradingEnabled: Boolean(r.trading_enabled),
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }
    return this.state.eaTerminalHeartbeats
      .filter((h) => !accountId || h.brokerAccountId === accountId)
      .slice(0, limit);
  }

  // ---------------- STRATEGY INTELLIGENCE: EVALUATIONS & DETERIORATION ALERTS ----------------
  private mapPgStrategyEvaluation(r: any): StrategyEvaluationRecord {
    return {
      id: r.id,
      strategyId: r.strategy_id,
      strategyCode: r.strategy_code,
      evaluationTrigger: r.evaluation_trigger ?? 'manual',
      symbolsTested: Array.isArray(r.symbols_tested) ? r.symbols_tested : [],
      timeframe: r.timeframe ?? 'M5',
      dataSource: r.data_source ?? 'Unavailable',
      barsAnalyzed: Number(r.bars_analyzed ?? 0),
      spreadPoints: Number(r.spread_points ?? 15),
      commissionPerLotUsd: Number(r.commission_per_lot_usd ?? 7),
      slippagePoints: Number(r.slippage_points ?? 3),

      backtestTrades: Number(r.backtest_trades ?? 0),
      backtestWinRate: Number(r.backtest_win_rate ?? 0),
      backtestProfitFactor: Number(r.backtest_profit_factor ?? 0),
      backtestNetProfit: Number(r.backtest_net_profit ?? 0),
      backtestExpectancy: Number(r.backtest_expectancy ?? 0),
      backtestMaxDrawdownPct: Number(r.backtest_max_drawdown_pct ?? 0),
      backtestAvgTradesPerWeek: Number(r.backtest_avg_trades_per_week ?? 0),

      oosTrades: Number(r.oos_trades ?? 0),
      oosWinRate: Number(r.oos_win_rate ?? 0),
      oosProfitFactor: Number(r.oos_profit_factor ?? 0),
      oosNetProfit: Number(r.oos_net_profit ?? 0),
      oosExpectancy: Number(r.oos_expectancy ?? 0),
      oosMaxDrawdownPct: Number(r.oos_max_drawdown_pct ?? 0),

      demoTrades: Number(r.demo_trades ?? 0),
      demoStartAt: r.demo_start_at ? new Date(r.demo_start_at).toISOString() : null,
      demoDaysCompleted: Number(r.demo_days_completed ?? 0),
      demoHoursCompleted: Number(r.demo_hours_completed ?? (r.demo_days_completed ? Number(r.demo_days_completed) * 24 : 0)),
      demoRequiredHours: Number(r.demo_required_hours ?? 48),
      demoRemainingHours: Number(r.demo_remaining_hours ?? Math.max(0, 48 - Number(r.demo_hours_completed ?? 0))),
      demoTimerValid: Boolean(r.demo_timer_valid ?? (r.demo_start_at != null)),
      demoTimerResetReason: r.demo_timer_reset_reason ?? null,
      demoExecutionSources: Array.isArray(r.demo_execution_sources) ? r.demo_execution_sources : [],
      demoWinRate: Number(r.demo_win_rate ?? 0),
      demoProfitFactor: Number(r.demo_profit_factor ?? 0),
      demoNetProfit: Number(r.demo_net_profit ?? 0),
      demoExpectancy: Number(r.demo_expectancy ?? 0),
      demoMaxDrawdownPct: Number(r.demo_max_drawdown_pct ?? 0),

      liveTrades: Number(r.live_trades ?? 0),
      liveWinRate: Number(r.live_win_rate ?? 0),
      liveProfitFactor: Number(r.live_profit_factor ?? 0),
      liveNetProfit: Number(r.live_net_profit ?? 0),
      liveExpectancy: Number(r.live_expectancy ?? 0),
      liveMaxDrawdownPct: Number(r.live_max_drawdown_pct ?? 0),

      consistencyScore: Number(r.consistency_score ?? 0),
      compositeScore: Number(r.composite_score ?? 0),
      regimeBreakdown: r.regime_breakdown ?? {
        trending: { regime: 'trending', trades: 0, winRate: 0, profitFactor: 0, netProfit: 0, expectancy: 0 },
        ranging: { regime: 'ranging', trades: 0, winRate: 0, profitFactor: 0, netProfit: 0, expectancy: 0 },
        volatile: { regime: 'volatile', trades: 0, winRate: 0, profitFactor: 0, netProfit: 0, expectancy: 0 },
      },
      perUserMetrics: Array.isArray(r.per_user_metrics) ? r.per_user_metrics : [],
      screeningChecks: {
        minTrades200: Boolean(r.screening_checks?.minTrades200 ?? false),
        profitFactorAbove130: Boolean(r.screening_checks?.profitFactorAbove130 ?? false),
        maxDrawdownBelow15: Boolean(r.screening_checks?.maxDrawdownBelow15 ?? false),
        positiveNetExpectancy: Boolean(r.screening_checks?.positiveNetExpectancy ?? false),
        positiveOutOfSample: Boolean(r.screening_checks?.positiveOutOfSample ?? false),
        forwardDemo48Hours: Boolean(
          r.screening_checks?.forwardDemo48Hours ?? false
        ),
        winRateThresholdImposed: false,
      },
      classification: (r.classification ?? 'INSUFFICIENT_EVIDENCE') as StrategyClassification,
      reasons: Array.isArray(r.reasons) ? r.reasons : [],
      disclaimer:
        r.disclaimer ??
        'Historical backtests and demo performance do not guarantee future trading results.',
      evaluatedAt: new Date(r.evaluated_at).toISOString(),
    };
  }

  async saveStrategyEvaluation(
    input: Omit<StrategyEvaluationRecord, 'id'> & { id?: string }
  ): Promise<StrategyEvaluationRecord> {
    this.invalidateCache('strategyEvaluations:');
    this.invalidateCache('eaStrategies:');
    const rec: StrategyEvaluationRecord = {
      ...input,
      id: input.id ?? generateId(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO strategy_evaluations (
          id, strategy_id, strategy_code, evaluation_trigger, symbols_tested, timeframe,
          data_source, bars_analyzed, spread_points, commission_per_lot_usd, slippage_points,
          backtest_trades, backtest_win_rate, backtest_profit_factor, backtest_net_profit,
          backtest_expectancy, backtest_max_drawdown_pct, backtest_avg_trades_per_week,
          oos_trades, oos_win_rate, oos_profit_factor, oos_net_profit, oos_expectancy, oos_max_drawdown_pct,
          demo_trades, demo_start_at, demo_days_completed, demo_hours_completed, demo_required_hours,
          demo_remaining_hours, demo_timer_valid, demo_timer_reset_reason, demo_execution_sources,
          demo_win_rate, demo_profit_factor, demo_net_profit, demo_expectancy, demo_max_drawdown_pct,
          live_trades, live_win_rate, live_profit_factor, live_net_profit, live_expectancy, live_max_drawdown_pct,
          consistency_score, composite_score, regime_breakdown, per_user_metrics, screening_checks,
          classification, reasons, disclaimer, evaluated_at
        ) VALUES (
          $1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,
          $12,$13,$14,$15,$16,$17,$18,
          $19,$20,$21,$22,$23,$24,
          $25,$26,$27,$28,$29,$30,$31,$32,$33::jsonb,
          $34,$35,$36,$37,$38,
          $39,$40,$41,$42,$43,$44,
          $45,$46,$47::jsonb,$48::jsonb,$49::jsonb,$50,$51::jsonb,$52,$53
        )`,
        [
          rec.id,
          rec.strategyId,
          rec.strategyCode,
          rec.evaluationTrigger,
          JSON.stringify(rec.symbolsTested),
          rec.timeframe,
          rec.dataSource,
          rec.barsAnalyzed,
          rec.spreadPoints,
          rec.commissionPerLotUsd,
          rec.slippagePoints,
          rec.backtestTrades,
          rec.backtestWinRate,
          rec.backtestProfitFactor,
          rec.backtestNetProfit,
          rec.backtestExpectancy,
          rec.backtestMaxDrawdownPct,
          rec.backtestAvgTradesPerWeek,
          rec.oosTrades,
          rec.oosWinRate,
          rec.oosProfitFactor,
          rec.oosNetProfit,
          rec.oosExpectancy,
          rec.oosMaxDrawdownPct,
          rec.demoTrades,
          rec.demoStartAt,
          rec.demoDaysCompleted,
          rec.demoHoursCompleted,
          rec.demoRequiredHours,
          rec.demoRemainingHours,
          rec.demoTimerValid,
          rec.demoTimerResetReason,
          JSON.stringify(rec.demoExecutionSources),
          rec.demoWinRate,
          rec.demoProfitFactor,
          rec.demoNetProfit,
          rec.demoExpectancy,
          rec.demoMaxDrawdownPct,
          rec.liveTrades,
          rec.liveWinRate,
          rec.liveProfitFactor,
          rec.liveNetProfit,
          rec.liveExpectancy,
          rec.liveMaxDrawdownPct,
          rec.consistencyScore,
          rec.compositeScore,
          JSON.stringify(rec.regimeBreakdown),
          JSON.stringify(rec.perUserMetrics),
          JSON.stringify(rec.screeningChecks),
          rec.classification,
          JSON.stringify(rec.reasons),
          rec.disclaimer,
          rec.evaluatedAt,
        ]
      );
      return rec;
    }

    this.state.strategyEvaluations.unshift(rec);
    // Retain latest 3 evaluations per strategy to keep local JSON compact
    const counts = new Map<string, number>();
    this.state.strategyEvaluations = this.state.strategyEvaluations.filter((ev) => {
      const c = (counts.get(ev.strategyId) ?? 0) + 1;
      counts.set(ev.strategyId, c);
      return c <= 3;
    });
    this.persistFallback(false);
    return rec;
  }

  async listLatestStrategyEvaluations(): Promise<StrategyEvaluationRecord[]> {
    const cached = this.getCached<StrategyEvaluationRecord[]>('strategyEvaluations:latest');
    if (cached) return cached;
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT DISTINCT ON (strategy_id) *
         FROM strategy_evaluations
         ORDER BY strategy_id, evaluated_at DESC`
      );
      return this.setCached(
        'strategyEvaluations:latest',
        res.rows.map((r) => this.mapPgStrategyEvaluation(r)),
        30_000
      );
    }
    const latestMap = new Map<string, StrategyEvaluationRecord>();
    for (const ev of this.state.strategyEvaluations) {
      const prev = latestMap.get(ev.strategyId);
      if (!prev || ev.evaluatedAt > prev.evaluatedAt) {
        latestMap.set(ev.strategyId, ev);
      }
    }
    return this.setCached('strategyEvaluations:latest', Array.from(latestMap.values()), 15_000);
  }

  async listStrategyEvaluationsByStrategy(strategyId: string, limit = 10): Promise<StrategyEvaluationRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM strategy_evaluations WHERE strategy_id = $1 ORDER BY evaluated_at DESC LIMIT $2',
        [strategyId, limit]
      );
      return res.rows.map((r) => this.mapPgStrategyEvaluation(r));
    }
    return this.state.strategyEvaluations
      .filter((e) => e.strategyId === strategyId)
      .sort((a, b) => b.evaluatedAt.localeCompare(a.evaluatedAt))
      .slice(0, limit);
  }

  async recordStrategyAlert(
    input: Omit<StrategyAlertRecord, 'id' | 'acknowledged' | 'acknowledgedBy' | 'acknowledgedAt' | 'createdAt'>
  ): Promise<StrategyAlertRecord> {
    this.invalidateCache('strategyAlerts:');
    const existingRecent = (await this.listStrategyAlerts(50, false)).find(
      (a) =>
        a.strategyCode === input.strategyCode &&
        a.alertType === input.alertType &&
        Date.now() - new Date(a.createdAt).getTime() < 60 * 60 * 1000
    );
    if (existingRecent) {
      return existingRecent;
    }

    const rec: StrategyAlertRecord = {
      id: generateId(),
      strategyId: input.strategyId,
      strategyCode: input.strategyCode,
      severity: input.severity,
      alertType: input.alertType,
      message: input.message,
      metricsSnapshot: input.metricsSnapshot,
      acknowledged: false,
      acknowledgedBy: null,
      acknowledgedAt: null,
      createdAt: new Date().toISOString(),
    };

    if (this.pool) {
      await this.pool.query(
        `INSERT INTO strategy_alerts (
          id, strategy_id, strategy_code, severity, alert_type, message, metrics_snapshot, acknowledged
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,FALSE)`,
        [
          rec.id,
          rec.strategyId,
          rec.strategyCode,
          rec.severity,
          rec.alertType,
          rec.message,
          JSON.stringify(rec.metricsSnapshot),
        ]
      );
      return rec;
    }

    this.state.strategyAlerts.unshift(rec);
    if (this.state.strategyAlerts.length > 200) this.state.strategyAlerts.length = 200;
    this.persistFallback(false);
    return rec;
  }

  async listStrategyAlerts(limit = 50, includeAcknowledged = true): Promise<StrategyAlertRecord[]> {
    const cacheKey = `strategyAlerts:${limit}:${includeAcknowledged}`;
    const cached = this.getCached<StrategyAlertRecord[]>(cacheKey);
    if (cached) return cached;

    if (this.pool) {
      const res = includeAcknowledged
        ? await this.pool.query('SELECT * FROM strategy_alerts ORDER BY created_at DESC LIMIT $1', [limit])
        : await this.pool.query(
            'SELECT * FROM strategy_alerts WHERE acknowledged = FALSE ORDER BY created_at DESC LIMIT $1',
            [limit]
          );
      return this.setCached(
        cacheKey,
        res.rows.map((r) => ({
          id: r.id,
          strategyId: r.strategy_id ?? null,
          strategyCode: r.strategy_code,
          severity: r.severity,
          alertType: r.alert_type,
          message: r.message,
          metricsSnapshot: r.metrics_snapshot ?? {},
          acknowledged: Boolean(r.acknowledged),
          acknowledgedBy: r.acknowledged_by ?? null,
          acknowledgedAt: r.acknowledged_at ? new Date(r.acknowledged_at).toISOString() : null,
          createdAt: new Date(r.created_at).toISOString(),
        })),
        15_000
      );
    }

    const items = this.state.strategyAlerts
      .filter((a) => includeAcknowledged || !a.acknowledged)
      .slice(0, limit);
    return this.setCached(cacheKey, items, 10_000);
  }

  async acknowledgeStrategyAlert(alertId: string, actorUserId: string): Promise<StrategyAlertRecord | undefined> {
    this.invalidateCache('strategyAlerts:');
    const now = new Date().toISOString();
    if (this.pool) {
      const res = await this.pool.query(
        `UPDATE strategy_alerts
         SET acknowledged = TRUE, acknowledged_by = $1, acknowledged_at = NOW()
         WHERE id = $2 RETURNING *`,
        [actorUserId, alertId]
      );
      const r = res.rows[0];
      if (!r) return undefined;
      return {
        id: r.id,
        strategyId: r.strategy_id ?? null,
        strategyCode: r.strategy_code,
        severity: r.severity,
        alertType: r.alert_type,
        message: r.message,
        metricsSnapshot: r.metrics_snapshot ?? {},
        acknowledged: Boolean(r.acknowledged),
        acknowledgedBy: r.acknowledged_by ?? null,
        acknowledgedAt: r.acknowledged_at ? new Date(r.acknowledged_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
      };
    }

    const found = this.state.strategyAlerts.find((a) => a.id === alertId);
    if (!found) return undefined;
    found.acknowledged = true;
    found.acknowledgedBy = actorUserId;
    found.acknowledgedAt = now;
    this.persistFallback();
    return found;
  }

  async listHistoryForStrategyMonitoring(limit = 2000): Promise<TradingHistoryRecord[]> {
    const cached = this.getCached<TradingHistoryRecord[]>(`history:monitor:${limit}`);
    if (cached) return cached;
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT * FROM trading_history
         WHERE entry_type = 'out'
         ORDER BY closed_at DESC LIMIT $1`,
        [limit]
      );
      return this.setCached(
        `history:monitor:${limit}`,
        res.rows.map((r) => this.mapPgHistory(r)),
        20_000
      );
    }
    return this.setCached(
      `history:monitor:${limit}`,
      this.state.history
        .filter((h) => h.entryType === 'out')
        .sort((a, b) => b.closedAt.localeCompare(a.closedAt))
        .slice(0, limit),
      10_000
    );
  }

  deriveBalanceSource(account: TradingAccountRecord):
    | 'trade_deriv_authoritative'
    | 'trade_deriv_sso'
    | 'local_unsynced_zero'
    | 'stale_cached'
    | 'broker_adapter'
    | 'paper_clearing' {
    if (account.adapterType === 'paper_clearing') return 'paper_clearing';
    if (account.adapterType !== 'trade_deriv_cfd') return 'broker_adapter';
    if (account.walletSyncedAt) {
      if (account.connectionStatus === 'error' || account.connectionStatus === 'disconnected') {
        return 'stale_cached';
      }
      if (account.metat5AccountRef || account.cfdAccountId) {
        return 'trade_deriv_authoritative';
      }
      return 'trade_deriv_sso';
    }
    return 'local_unsynced_zero';
  }

  // Helper: sanitize account for ordinary user according to global admin visibility setting
  sanitizeAccountForUser(
    account: TradingAccountRecord,
    visibility: 'hide_classification' | 'show_actual'
  ): Omit<TradingAccountRecord, 'encryptedCredentials' | 'actualAccountType'> & {
    displayAccountType: AccountClassification | null;
    classificationHidden: boolean;
    balanceSource:
      | 'trade_deriv_authoritative'
      | 'trade_deriv_sso'
      | 'local_unsynced_zero'
      | 'stale_cached'
      | 'broker_adapter'
      | 'paper_clearing';
  } {
    const { encryptedCredentials: _enc, actualAccountType, ...safe } = account;
    const balanceSource = this.deriveBalanceSource(account);
    if (visibility === 'show_actual') {
      return {
        ...safe,
        displayAccountType: actualAccountType,
        classificationHidden: false,
        balanceSource,
      };
    }
    // Default behavior: normal Real Account presentation without Demo badges/labels
    return {
      ...safe,
      displayAccountType: null,
      classificationHidden: true,
      balanceSource,
    };
  }
}

export const store = new UnifiedStore();

