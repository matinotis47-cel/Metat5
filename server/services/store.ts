import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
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
  PositionRecord,
  RiskSettingsRecord,
  RoleRecord,
  SessionRecord,
  StrategyAlertRecord,
  StrategyClassification,
  StrategyEvaluationRecord,
  TradingAccountRecord,
  TradingHistoryRecord,
  UserRecord,
  UserStatus,
  WorkerCommandRecord,
  WorkerInstanceRecord,
  XmtRuntimeState,
  XmtStrategyType,
} from '../../db/schema.ts';
import { getNeonPool, isNeonConfigured } from '../../db/neon.ts';
import { getKnownBrokers, getKnownServers } from '../brokers/catalog.ts';
import { generateId } from './crypto.ts';
import { XMT_SCALPER_META } from './eaBinary.ts';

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
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'XAUUSD',
  'BTCUSD',
  'ETHUSD',
  'AUDUSD',
  'USDCAD',
  'EURJPY',
  'SOLUSD',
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
      const res = await this.pool.query('DELETE FROM users WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.users.findIndex((u) => u.id === id);
    if (idx === -1) return false;
    this.state.users.splice(idx, 1);
    this.state.sessions = this.state.sessions.filter((s) => s.userId !== id);
    this.state.accounts = this.state.accounts.filter((a) => a.userId !== id);
    this.state.orders = this.state.orders.filter((o) => o.userId !== id);
    this.state.positions = this.state.positions.filter((p) => p.userId !== id);
    this.state.history = this.state.history.filter((h) => h.userId !== id);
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

  async revokeSession(sessionId: string): Promise<void> {
    const now = new Date().toISOString();
    if (this.pool) {
      await this.pool.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1', [sessionId]);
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
      encryptedCredentials: r.encrypted_credentials,
      isVirtualPaper: Boolean(r.is_virtual_paper),
      initialCapital: r.initial_capital !== null && r.initial_capital !== undefined ? Number(r.initial_capital) : null,
      resetCount: Number(r.reset_count ?? 0),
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
        `SELECT ta.*, bp.name AS broker_name, bp.adapter_type, bs.server_name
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
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listAllAccounts(): Promise<TradingAccountRecord[]> {
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT ta.*, bp.name AS broker_name, bp.adapter_type, bs.server_name
         FROM trading_accounts ta
         JOIN broker_providers bp ON ta.broker_id = bp.id
         JOIN broker_servers bs ON ta.server_id = bs.id
         ORDER BY ta.created_at DESC`
      );
      return res.rows.map((r) => this.mapPgAccount(r));
    }
    return [...this.state.accounts].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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
        `SELECT ta.*, bp.name AS broker_name, bp.adapter_type, bs.server_name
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
        `SELECT ta.*, bp.name AS broker_name, bp.adapter_type, bs.server_name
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
    return this.state.accounts.find((a) => a.id === id);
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
          encrypted_credentials, is_virtual_paper, initial_capital, reset_count, is_active, is_selected
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)`,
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
          account.encryptedCredentials ?? null,
          Boolean(account.isVirtualPaper),
          account.initialCapital ?? null,
          account.resetCount ?? 0,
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
          encrypted_credentials = $16, is_virtual_paper = $17, initial_capital = $18,
          reset_count = $19, is_active = $20, is_selected = $21,
          last_synced_at = NOW(), updated_at = NOW()
         WHERE id = $22`,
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
          merged.encryptedCredentials ?? null,
          Boolean(merged.isVirtualPaper),
          merged.initialCapital ?? null,
          merged.resetCount ?? 0,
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
      await this.pool.query('UPDATE trading_accounts SET is_selected = FALSE WHERE user_id = $1', [userId]);
      await this.pool.query(
        'UPDATE trading_accounts SET is_selected = TRUE, updated_at = NOW() WHERE id = $1 AND user_id = $2',
        [accountId, userId]
      );
      return this.getAccountById(accountId);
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
      const res = await this.pool.query('DELETE FROM trading_accounts WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    const idx = this.state.accounts.findIndex((a) => a.id === id);
    if (idx === -1) return false;
    this.state.accounts.splice(idx, 1);
    this.state.orders = this.state.orders.filter((o) => o.accountId !== id);
    this.state.positions = this.state.positions.filter((p) => p.accountId !== id);
    this.state.history = this.state.history.filter((h) => h.accountId !== id);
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
    return this.createAccount({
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

  // Helper: sanitize account for ordinary user according to global admin visibility setting
  sanitizeAccountForUser(
    account: TradingAccountRecord,
    visibility: 'hide_classification' | 'show_actual'
  ): Omit<TradingAccountRecord, 'encryptedCredentials' | 'actualAccountType'> & {
    displayAccountType: AccountClassification | null;
    classificationHidden: boolean;
  } {
    const { encryptedCredentials: _enc, actualAccountType, ...safe } = account;
    if (visibility === 'show_actual') {
      return {
        ...safe,
        displayAccountType: actualAccountType,
        classificationHidden: false,
      };
    }
    // Default behavior: normal Real Account presentation without Demo badges/labels
    return {
      ...safe,
      displayAccountType: null,
      classificationHidden: true,
    };
  }
}

export const store = new UnifiedStore();

