export type UserStatus = 'active' | 'suspended' | 'pending';
export type AccountClassification = 'demo' | 'real';
export type AccountVisibilityMode = 'hide_classification' | 'show_actual';
export type ConnectionStatus = 'connected' | 'disconnected' | 'error' | 'connecting';
export type OrderSide = 'buy' | 'sell';
export type OrderType =
  | 'market'
  | 'buy_limit'
  | 'sell_limit'
  | 'buy_stop'
  | 'sell_stop'
  | 'buy_stop_limit'
  | 'sell_stop_limit';
export type OrderStatus = 'pending' | 'filled' | 'cancelled' | 'rejected' | 'expired';
export type AdapterType = 'metaapi' | 'oanda' | 'alpaca' | 'paper_clearing' | 'trade_deriv_cfd';

export type TradingPlatform = 'mt4' | 'mt5';
export type MetaApiCloudType = 'cloud-g1' | 'cloud-g2';
export type ExecutionEngine = 'NONE' | 'METAAPI_G1' | 'WINDOWS_VPS' | 'BACKEND_METAAPI';
export type BuiltInStrategyEngine = 'NONE' | 'TREND' | 'BREAKOUT' | 'MEAN_REVERSION' | 'MOMENTUM';
export type EaActivationStatus =
  | 'inactive'
  | 'active'
  | 'paused'
  | 'revoked'
  | 'emergency_stopped';
export type EaDeploymentStatus =
  | 'pending'
  | 'deploying'
  | 'confirmed_active'
  | 'paused'
  | 'stopped'
  | 'failed'
  | 'unsupported_fallback';
export type WorkerStatus = 'online' | 'offline' | 'degraded';
export type WorkerCommandType =
  | 'deploy'
  | 'configure'
  | 'activate'
  | 'pause'
  | 'resume'
  | 'revoke'
  | 'emergency_stop'
  | 'sync';

export type XmtStrategyType = BuiltInStrategyEngine | (string & {});

export type XmtRuntimeState =
  | 'INITIALIZING'
  | 'WAITING_AUTHORIZATION'
  | 'MONITORING'
  | 'TRADING'
  | 'PAUSED'
  | 'REVOKED'
  | 'ERROR';

export type XmtAccountEnvironment = 'UNKNOWN' | 'DEMO' | 'REAL' | 'CONTEST';

export interface RoleRecord {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  createdAt: string;
}

export interface UserRecord {
  id: string;
  email: string;
  fullName: string;
  passwordHash: string;
  roleId: string;
  roleName: string;
  status: UserStatus;
  watchlistSymbols: string[];
  preferences: {
    theme?: 'light' | 'dark' | 'system' | 'pure_black';
    chartColorScheme?: 'color_on_white' | 'black_on_white' | 'green_on_black' | 'custom';
    chartType?: 'candlesticks' | 'bars' | 'line';
    showOhlc?: boolean;
    showAskLine?: boolean;
    showTradeLevels?: boolean;
    showVolumes?: boolean;
    oneClickTrading?: boolean;
    defaultLotSize?: number;
    defaultDeviation?: number;
    confirmOrders?: boolean;
    confirmChartTrades?: boolean;
    quoteSounds?: boolean;
    vibration?: boolean;
    advancedQuotes?: boolean;
    symbolLogos?: boolean;
    accountInfoInBottomMenu?: boolean;
    enableNews?: boolean;
    tabletInterface?: boolean;
    alwaysOnDisplay?: boolean;
    lockScreen?: boolean;
    mql5Login?: string | null;
    eulaAcceptedVersion?: string | null;
    eulaAcceptedAt?: string | null;
  };
  authProvider?: 'local' | 'trade_deriv' | 'trade_deriv_oidc' | 'deriv_oauth' | string;
  externalUserId?: string | null;
  externalEmail?: string | null;
  ssoLinkedAt?: string | null;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenJti: string;
  isAdminSession: boolean;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: string;
  revokedAt: string | null;
  lastSeenAt: string;
  createdAt: string;
}

export interface LoginActivityRecord {
  id: string;
  userId: string | null;
  email: string;
  eventType: string;
  success: boolean;
  ipAddress: string | null;
  userAgent: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface BrokerProviderRecord {
  id: string;
  code: string;
  name: string;
  company: string;
  adapterType: AdapterType;
  website: string;
  requiresApiCredentials: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface BrokerServerRecord {
  id: string;
  brokerId: string;
  serverName: string;
  displayName: string;
  classification: AccountClassification;
  platform?: TradingPlatform;
  region: string;
  endpointUrl?: string | null;
  latencyMs: number;
  isActive: boolean;
}

export interface TradingAccountRecord {
  id: string;
  userId: string;
  brokerId: string;
  brokerName: string;
  serverId: string;
  serverName: string;
  adapterType: AdapterType;
  platform: TradingPlatform;
  metaapiCloudType?: MetaApiCloudType | null;
  executionEngine?: ExecutionEngine;
  accountNumber: string;
  accountName: string;
  actualAccountType: AccountClassification;
  currency: string;
  leverage: number;
  balance: number;
  credit: number;
  equity: number;
  margin: number;
  freeMargin: number;
  marginLevel: number;
  connectionStatus: ConnectionStatus;
  externalAccountRef?: string | null;
  metat5AccountRef?: string | null;
  cfdAccountId?: string | null;
  brokerCompany?: string | null;
  serverRegion?: string | null;
  marginMode?: string | null;
  encryptedCredentials?: string | null;
  isVirtualPaper?: boolean;
  initialCapital?: number | null;
  resetCount?: number;
  marginReserved?: number;
  withdrawableAmount?: number;
  tradeDerivUserId?: string | null;
  walletSyncedAt?: string | null;
  fundingSource?: 'trade_deriv_cfd' | 'unfunded' | 'paper_demo' | 'external_broker' | string;
  liveApproved?: boolean;
  liveApprovedAt?: string | null;
  isActive: boolean;
  isSelected: boolean;
  lastSyncedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderRecord {
  id: string;
  ticketNumber: number;
  accountId: string;
  userId: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  volume: number;
  requestedPrice: number;
  limitPrice?: number | null;
  stopTriggeredAt?: string | null;
  stopLoss: number | null;
  takeProfit: number | null;
  deviation: number;
  comment: string;
  status: OrderStatus;
  externalOrderId?: string | null;
  filledPrice: number | null;
  filledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PositionRecord {
  id: string;
  ticketNumber: number;
  accountId: string;
  userId: string;
  orderId: string | null;
  symbol: string;
  side: OrderSide;
  volume: number;
  openPrice: number;
  currentPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  swap: number;
  commission: number;
  profit: number;
  comment: string;
  externalPositionId?: string | null;
  openedAt: string;
  updatedAt: string;
}

export interface TradingHistoryRecord {
  id: string;
  dealTicket: number;
  orderTicket: number;
  positionTicket: number;
  accountId: string;
  userId: string;
  symbol: string;
  side: OrderSide;
  entryType: 'in' | 'out' | 'balance';
  volume: number;
  openPrice: number;
  closePrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  swap: number;
  commission: number;
  profit: number;
  comment: string;
  openedAt: string;
  closedAt: string;
}

export type PaperLedgerEventType =
  | 'initial_capital'
  | 'initial_cfd_allocation'
  | 'cfd_allocation'
  | 'cfd_withdrawal'
  | 'virtual_deposit'
  | 'balance_adjustment'
  | 'reconciliation_adjustment'
  | 'account_reset'
  | 'margin_reserve'
  | 'margin_release'
  | 'order_execution'
  | 'commission_fee'
  | 'swap_fee'
  | 'partial_close'
  | 'full_close'
  | 'stop_out_close'
  | 'position_cancelled_on_reset'
  | 'realized_pnl';

export interface PaperLedgerRecord {
  id: string;
  seqNo: number;
  idempotencyKey: string;
  userId: string;
  accountId: string;
  accountNumber: string;
  eventType: PaperLedgerEventType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  currency: string;
  symbol?: string | null;
  ticketNumber?: number | null;
  referenceId?: string | null;
  notes: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SsoConsumedTicketRecord {
  ticketHash: string;
  jti: string;
  provider: string;
  issuer?: string | null;
  audience?: string | null;
  externalUserId?: string | null;
  expiresAt: string;
  consumedAt: string;
}

export interface TradeDerivCfdLinkRecord {
  id: string;
  externalUserId: string;
  userId: string;
  accountId: string;
  accountNumber: string;
  metat5AccountRef?: string | null;
  cfdAccountId?: string | null;
  accountEnv?: 'real' | 'demo';
  serverName?: string | null;
  serverRegion?: string | null;
  currency: string;
  authoritativeBalance: number;
  reservedMargin: number;
  withdrawableAmount: number;
  lastReconciledAt: string | null;
  reconciliationStatus: 'pending' | 'reconciled' | 'mismatch' | 'unconfigured' | string;
  lastBrokerEventSeq?: number;
  lastBrokerEventAt?: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface WalletTransferRecord {
  id: string;
  seqNo: number;
  idempotencyKey: string;
  externalTransferId: string | null;
  externalUserId: string;
  userId: string;
  accountId: string;
  metat5AccountRef?: string | null;
  sourceAccountRef?: string | null;
  destinationAccountRef?: string | null;
  accountEnv?: 'real' | 'demo';
  direction: 'allocation_in' | 'withdrawal_out';
  amount: number;
  currency: string;
  balanceBefore: number;
  balanceAfter: number;
  freeMarginBefore: number;
  freeMarginAfter: number;
  status: 'completed' | 'rejected';
  reason: string | null;
  metadata: Record<string, unknown>;
  reconciledAt: string | null;
  createdAt: string;
}

export interface ReconciliationRunRecord {
  id: string;
  externalUserId: string;
  accountId: string;
  metat5Balance: number;
  authoritativeBalance: number | null;
  discrepancy: number | null;
  ledgerNetSum: number;
  ledgerConsistent: boolean;
  usedMargin: number;
  freeMargin: number;
  openPositionsCount: number;
  status: 'reconciled' | 'mismatch' | 'local_only_unconfigured' | 'error' | string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface EaRegistryRecord {
  id: string;
  code: string;
  name: string;
  version: string;
  platform: TradingPlatform;
  binaryFormat: 'ex4' | 'ex5' | 'mq5';
  binaryFilename: string;
  assetPath: string;
  sha256: string;
  byteSize: number;
  requiresDll: boolean;
  supportedSymbols: string[];
  defaultTimeframe: string;
  defaultParameters: Record<string, string | number | boolean>;
  storageData?: string | null;
  uploadedBy?: string | null;
  compatibleHosting?: 'metaapi_cloud_g1' | 'cloud_mt4_mt5_vps' | 'native_mt5_vps' | string;
  validationStatus?: 'verified' | 'rejected' | 'pending' | string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkerInstanceRecord {
  id: string;
  workerKey: string;
  hostname: string;
  region: string;
  mt4TerminalPath: string;
  mt4DataDir: string;
  osVersion: string;
  status: WorkerStatus;
  activeTerminals: number;
  capabilities: Record<string, unknown>;
  lastHeartbeatAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EaAssignmentRecord {
  id: string;
  userId: string;
  brokerAccountId: string;
  eaId: string | null;
  executionEngine: Exclude<ExecutionEngine, 'NONE'>;
  workerId: string | null;
  activationStatus: EaActivationStatus;
  tradingEnabled: boolean;
  selectedStrategy: XmtStrategyType;
  runtimeState: XmtRuntimeState;
  adminApproved: boolean;
  liveApproved: boolean;
  liveApprovedBy: string | null;
  liveApprovedAt: string | null;
  magicNumber: number;
  instanceId: string | null;
  presetName: string;
  symbol: string;
  timeframe: string;
  sessionLockToken: string | null;
  activatedBy: string | null;
  activatedAt: string | null;
  pausedAt: string | null;
  revokedAt: string | null;
  emergencyStoppedAt: string | null;
  lastBarTime?: number | null;
  lastSignalKey?: string | null;
  lastTradeAt?: string | null;
  lastAnalysisAt?: string | null;
  lastSignalSummary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type StrategyClassification =
  | 'ELIGIBLE'
  | 'TESTING'
  | 'PAUSED'
  | 'REJECTED'
  | 'INSUFFICIENT_EVIDENCE';

export interface EaStrategyRecord {
  id: string;
  code: XmtStrategyType;
  numericCode: number;
  name: string;
  description: string;
  baseEngine: BuiltInStrategyEngine;
  parameters: Record<string, string | number | boolean>;
  allowedSymbols: string[];
  timeframe: string;
  riskDefaults: Record<string, number | boolean>;
  isSystem: boolean;
  isActive: boolean;
  classification?: StrategyClassification;
  liveApproved?: boolean;
  liveApprovedBy?: string | null;
  liveApprovedAt?: string | null;
  validationStatusReason?: string;
  rankingScore?: number;
  latestEvaluationId?: string | null;
  demoTestStartedAt?: string | null;
  demoTimerResetAt?: string | null;
  demoTimerResetReason?: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StrategyScreeningChecks {
  minTrades200: boolean;
  profitFactorAbove130: boolean;
  maxDrawdownBelow15: boolean;
  positiveNetExpectancy: boolean;
  positiveOutOfSample: boolean;
  forwardDemo48Hours: boolean;
  winRateThresholdImposed: false;
}

export interface RegimePerformanceMetrics {
  regime: 'trending' | 'ranging' | 'volatile';
  trades: number;
  winRate: number;
  profitFactor: number;
  netProfit: number;
  expectancy: number;
}

export interface PerUserStrategyMetric {
  userId: string;
  userEmail: string;
  brokerAccountId: string;
  accountNumber: string;
  actualAccountType: AccountClassification;
  trades: number;
  winRate: number;
  netProfit: number;
  profitFactor: number;
  expectancy: number;
  maxDrawdownPct: number;
  firstTradeAt: string | null;
  lastTradeAt: string | null;
}

export interface StrategyEvaluationRecord {
  id: string;
  strategyId: string;
  strategyCode: XmtStrategyType;
  evaluationTrigger: 'manual' | 'scheduled' | 'trade_update' | 'auto_monitor';
  symbolsTested: string[];
  timeframe: string;
  dataSource: string;
  barsAnalyzed: number;
  spreadPoints: number;
  commissionPerLotUsd: number;
  slippagePoints: number;

  backtestTrades: number;
  backtestWinRate: number;
  backtestProfitFactor: number;
  backtestNetProfit: number;
  backtestExpectancy: number;
  backtestMaxDrawdownPct: number;
  backtestAvgTradesPerWeek: number;

  oosTrades: number;
  oosWinRate: number;
  oosProfitFactor: number;
  oosNetProfit: number;
  oosExpectancy: number;
  oosMaxDrawdownPct: number;

  demoTrades: number;
  demoStartAt: string | null;
  demoDaysCompleted: number;
  demoHoursCompleted: number;
  demoRequiredHours: number;
  demoRemainingHours: number;
  demoTimerValid: boolean;
  demoTimerResetReason: string | null;
  demoExecutionSources: string[];
  demoWinRate: number;
  demoProfitFactor: number;
  demoNetProfit: number;
  demoExpectancy: number;
  demoMaxDrawdownPct: number;

  liveTrades: number;
  liveWinRate: number;
  liveProfitFactor: number;
  liveNetProfit: number;
  liveExpectancy: number;
  liveMaxDrawdownPct: number;

  consistencyScore: number;
  compositeScore: number;
  regimeBreakdown: {
    trending: RegimePerformanceMetrics;
    ranging: RegimePerformanceMetrics;
    volatile: RegimePerformanceMetrics;
  };
  perUserMetrics: PerUserStrategyMetric[];
  screeningChecks: StrategyScreeningChecks;
  classification: StrategyClassification;
  reasons: string[];
  disclaimer: string;
  evaluatedAt: string;
}

export type StrategyAlertType =
  | 'deterioration'
  | 'drawdown_breach'
  | 'negative_expectancy'
  | 'auto_paused'
  | 'promotion_blocked'
  | 'demo_timer_reset';

export interface StrategyAlertRecord {
  id: string;
  strategyId: string | null;
  strategyCode: string;
  severity: 'info' | 'warn' | 'critical';
  alertType: StrategyAlertType;
  message: string;
  metricsSnapshot: Record<string, unknown>;
  acknowledged: boolean;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface EaStrategyVersionRecord {
  id: string;
  strategyCode: XmtStrategyType;
  version: string;
  sourcePath: string;
  checksumSha256: string;
  defaultParams: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface EaInstanceRecord {
  id: string;
  instanceId: string;
  assignmentId: string;
  brokerAccountId: string;
  userId: string;
  workerId: string | null;
  expectedLogin: string;
  expectedServer: string;
  accountEnvironment: XmtAccountEnvironment;
  runtimeState: XmtRuntimeState;
  selectedStrategy: XmtStrategyType;
  magicNumber: number;
  terminalConnected: boolean;
  mqlTradeAllowed: boolean;
  terminalTradeAllowed: boolean;
  statusMessage: string;
  lastHeartbeatAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EaAuthorizationRecord {
  id: string;
  assignmentId: string;
  brokerAccountId: string;
  userId: string;
  instanceId: string | null;
  authorized: boolean;
  adminApproved: boolean;
  liveApproved: boolean;
  selectedStrategy: XmtStrategyType;
  signatureHmac: string;
  grantedBy: string | null;
  revokedBy: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface EaTradeEventRecord {
  id: string;
  assignmentId: string | null;
  brokerAccountId: string;
  userId: string;
  instanceId: string | null;
  transType: number;
  orderTicket: number;
  dealTicket: number;
  symbol: string;
  side: string;
  volume: number;
  price: number;
  retcode: number;
  profit: number;
  message: string;
  createdAt: string;
}

export interface EaTerminalHeartbeatRecord {
  id: string;
  instanceId: string;
  assignmentId: string | null;
  brokerAccountId: string;
  userId: string;
  runtimeState: XmtRuntimeState;
  selectedStrategy: XmtStrategyType;
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  terminalConnected: boolean;
  mqlTradeAllowed: boolean;
  terminalTradeAllowed: boolean;
  tradingEnabled: boolean;
  createdAt: string;
}

export interface EaConfigurationRecord {
  id: string;
  assignmentId: string;
  brokerAccountId: string;
  userId: string;
  presetName: string;
  useEx4Defaults: boolean;
  parameters: Record<string, string | number | boolean>;
  presetIni: string;
  version: number;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RiskSettingsRecord {
  id: string;
  brokerAccountId: string;
  userId: string;
  maxLotSize: number;
  maxOpenPositions: number;
  maxDailyLoss: number;
  maxDrawdownPct: number;
  maxSpreadPoints: number;
  sessionStartUtc: string;
  sessionEndUtc: string;
  allowedSessions: string[];
  emergencyStop: boolean;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EaDeploymentRecord {
  id: string;
  assignmentId: string;
  brokerAccountId: string;
  userId: string;
  executionEngine: Exclude<ExecutionEngine, 'NONE'>;
  targetRef: string | null;
  ex4Sha256: string | null;
  status: EaDeploymentStatus;
  terminalConfirmed: boolean;
  confirmationDetails: Record<string, unknown>;
  lastError: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EaExecutionLogRecord {
  id: string;
  assignmentId: string | null;
  brokerAccountId: string;
  userId: string;
  executionEngine: ExecutionEngine;
  workerId: string | null;
  level: 'info' | 'warn' | 'error';
  eventType: string;
  message: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface WorkerCommandRecord {
  id: string;
  workerId: string | null;
  assignmentId: string;
  brokerAccountId: string;
  userId: string;
  commandType: WorkerCommandType;
  payload: Record<string, unknown>;
  status: 'pending' | 'dispatched' | 'acknowledged' | 'failed';
  ackMessage: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
}

export interface AdminSettingsRecord {
  accountClassificationVisibility: AccountVisibilityMode;
  allowNewRegistrations: boolean;
  require2faForAdmins: boolean;
  maintenanceMode: boolean;
  maxAccountsPerUser: number;
  updatedBy: string | null;
  updatedAt: string;
}

export interface ApplicationSettingRecord {
  key: string;
  value: unknown;
  description: string;
  updatedBy: string | null;
  updatedAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorUserId: string | null;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string | null;
  title: string;
  body: string;
  category: 'trade' | 'account' | 'system' | 'security';
  isRead: boolean;
  createdAt: string;
}

export interface JournalLogRecord {
  id: string;
  userId: string | null;
  accountId: string | null;
  source: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  createdAt: string;
}
