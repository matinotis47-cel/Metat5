export const EULA_POLICY_VERSION = '2026-12-v1';

export type AccountVisibilityMode = 'hide_classification' | 'show_actual';
export type AccountClassification = 'demo' | 'real';
export type AdapterType = 'metaapi' | 'oanda' | 'alpaca' | 'paper_clearing' | 'trade_deriv_cfd';
export type TradingPlatform = 'mt4' | 'mt5';
export type ExecutionEngine = 'METAAPI_G1' | 'WINDOWS_VPS' | 'NONE';

export type BalanceSource =
  | 'trade_deriv_authoritative'
  | 'trade_deriv_sso'
  | 'local_unsynced_zero'
  | 'stale_cached'
  | 'broker_adapter'
  | 'paper_clearing';

export interface SyncDiagnostics {
  accountId: string;
  accountNumber: string;
  accountRef: string | null;
  cfdAccountId: string | null;
  serverName: string;
  serverRegion: string | null;
  balanceSource: BalanceSource;
  balance: number;
  currency: string;
  lastSyncedAt: string | null;
  walletSyncedAt: string | null;
  isPlaceholderAccountNumber: boolean;
  totalHydratedAccounts?: number;
  fundedAccountId?: string | null;
  syncStatus?: string;
  demoProvisioned?: boolean;
  summary: string | null;
}

export interface UserPreferences {
  theme?: 'light' | 'dark' | 'system' | 'pure_black';
  chartColorScheme?: 'color_on_white' | 'black_on_white' | 'green_on_black' | 'custom';
  chartType?: 'candlesticks' | 'bars' | 'line';
  showOhlc?: boolean;
  showAskLine?: boolean;
  showTradeLevels?: boolean;
  showVolumes?: boolean;
  oneClickTrading?: boolean;
  confirmChartTrades?: boolean;
  defaultLotSize?: number;
  defaultDeviation?: number;
  confirmOrders?: boolean;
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
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  roleId: string;
  roleName: string;
  status: 'active' | 'suspended' | 'pending';
  watchlistSymbols: string[];
  preferences: UserPreferences;
  authProvider?: string | null;
  externalUserId?: string | null;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  createdAt: string;
}

export interface BrokerServerItem {
  id: string;
  brokerId: string;
  serverName: string;
  displayName: string;
  platform?: TradingPlatform;
  region: string;
  latencyMs: number;
  classification: AccountClassification | null;
}

export interface BrokerItem {
  id: string;
  code: string;
  name: string;
  company: string;
  adapterType: AdapterType;
  website: string;
  requiresApiCredentials: boolean;
  metaapiConfigured: boolean;
  servers: BrokerServerItem[];
}

export interface TradingAccountClient {
  id: string;
  userId: string;
  brokerId: string;
  brokerName: string;
  brokerCompany?: string | null;
  serverId: string;
  serverName: string;
  serverRegion?: string | null;
  marginMode?: string | null;
  adapterType: AdapterType;
  platform?: TradingPlatform;
  metaapiCloudType?: 'cloud-g1' | 'cloud-g2' | null;
  executionEngine?: ExecutionEngine;
  liveApproved?: boolean;
  liveApprovedAt?: string | null;
  accountNumber: string;
  accountName: string;
  externalAccountRef?: string | null;
  metat5AccountRef?: string | null;
  cfdAccountId?: string | null;
  tradeDerivUserId?: string | null;
  withdrawableAmount?: number | null;
  marginReserved?: number | null;
  walletSyncedAt?: string | null;
  fundingSource?: string | null;
  displayAccountType: AccountClassification | null;
  classificationHidden: boolean;
  currency: string;
  leverage: number;
  balance: number;
  credit: number;
  equity: number;
  margin: number;
  freeMargin: number;
  marginLevel: number;
  connectionStatus: 'connected' | 'disconnected' | 'error' | 'connecting';
  isActive: boolean;
  isSelected: boolean;
  lastSyncedAt: string;
  balanceSource?: BalanceSource;
}

export interface ExecutionDiagnostics {
  accountId: string;
  accountNumber: string;
  accountRef?: string | null;
  cfdAccountId?: string | null;
  balanceSource?: BalanceSource;
  adapterType: AdapterType;
  connectionStatus: 'connected' | 'disconnected' | 'error' | 'connecting';
  executionEngine: ExecutionEngine;
  liveApproved: boolean;
  metat5AccountRefBound: boolean;
  cfdAccountIdBound: boolean;
  tradeDerivUserIdBound: boolean;
  walletSyncedAt: string | null;
  lastSyncedAt: string | null;
  blockReasons: string[];
  summary: string | null;
}

export interface TransferEndpointClient {
  id: string;
  kind: 'wallet' | 'cfd';
  label: string;
  accountRef: string | null;
  accountNumber: string | null;
  currency: string;
  availableBalance: number | null;
  accountEnv: 'real' | 'demo';
  serverName: string | null;
}

export interface WalletTransferClient {
  id: string;
  seqNo: number;
  idempotencyKey: string;
  externalTransferId: string | null;
  metat5AccountRef?: string | null;
  sourceAccountRef?: string | null;
  destinationAccountRef?: string | null;
  accountEnv?: 'real' | 'demo';
  direction: 'allocation_in' | 'withdrawal_out';
  amount: number;
  currency: string;
  balanceBefore: number;
  balanceAfter: number;
  status: 'completed' | 'rejected';
  reason: string | null;
  createdAt: string;
}

export interface TransferContextClient {
  configured: boolean;
  brokerName?: string;
  accountEnv?: 'real' | 'demo';
  customerRef?: string | null;
  metat5AccountRef?: string | null;
  walletAccountRef?: string | null;
  walletBalance?: number | null;
  withdrawableBalance?: number | null;
  syncError?: string | null;
  syncStatus?: 'synced' | 'needs_ref_sync' | 'sync_error' | 'not_configured';
  walletSyncedAt?: string | null;
  missingRefs: string[];
  account: TradingAccountClient | null;
  endpoints: TransferEndpointClient[];
  transfers: WalletTransferClient[];
}

export interface SymbolSpecClient {
  symbol: string;
  description: string;
  category: 'Forex' | 'Metals' | 'Crypto' | 'Indices' | 'Stocks';
  digits: number;
  contractSize: number;
  pipSize: number;
  spreadPoints: number;
  tickSize: number;
  marginRate: number;
  swapLong: number;
  swapShort: number;
  minVolume: number;
  maxVolume: number;
  volumeStep: number;
  baseCurrency: string;
  quoteCurrency: string;
  brokerCatalogStatus?: 'live' | 'stale' | 'unconfigured' | 'unavailable';
  brokerOffered?: boolean;
  brokerTradable?: boolean;
  brokerSymbol?: string;
}

export interface LiveQuoteClient {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  high: number;
  low: number;
  open: number;
  changePct: number;
  timestamp: string;
  direction: 'up' | 'down' | 'flat';
  feedSource: string;
  isLive?: boolean;
  stale?: boolean;
  marketClosed?: boolean;
}

export interface CandleBarClient {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface PositionClient {
  id: string;
  ticketNumber: number;
  accountId: string;
  symbol: string;
  side: 'buy' | 'sell';
  volume: number;
  openPrice: number;
  currentPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  swap: number;
  commission: number;
  profit: number;
  comment: string;
  openedAt: string;
}

export interface OrderClient {
  id: string;
  ticketNumber: number;
  accountId: string;
  symbol: string;
  side: 'buy' | 'sell';
  type:
    | 'market'
    | 'buy_limit'
    | 'sell_limit'
    | 'buy_stop'
    | 'sell_stop'
    | 'buy_stop_limit'
    | 'sell_stop_limit';
  volume: number;
  requestedPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  deviation: number;
  comment: string;
  status: 'pending' | 'filled' | 'cancelled' | 'rejected' | 'expired';
  filledPrice: number | null;
  filledAt: string | null;
  createdAt: string;
}

export interface HistoryDealClient {
  id: string;
  dealTicket: number;
  orderTicket: number;
  positionTicket: number;
  accountId: string;
  symbol: string;
  side: 'buy' | 'sell';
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

export interface NotificationClient {
  id: string;
  title: string;
  body: string;
  category: 'trade' | 'account' | 'system' | 'security';
  isRead: boolean;
  createdAt: string;
}

export interface JournalLogClient {
  id: string;
  source: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  createdAt: string;
}

export type Mt5Tab =
  | 'quotes'
  | 'chart'
  | 'trade'
  | 'history'
  | 'messages'
  | 'settings'
  | 'news'
  | 'mailbox'
  | 'journal'
  | 'calendar'
  | 'community'
  | 'algo'
  | 'guide'
  | 'about';

export type SettingsSubView =
  | 'root'
  | 'general'
  | 'quotes'
  | 'charts'
  | 'trading'
  | 'messages'
  | 'journal'
  | 'security'
  | 'news'
  | 'interface'
  | 'about';
