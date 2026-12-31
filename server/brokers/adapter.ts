import type {
  AccountClassification,
  AdapterType,
  ConnectionStatus,
  OrderRecord,
  OrderSide,
  OrderType,
  PositionRecord,
  TradingAccountRecord,
  TradingHistoryRecord,
} from '../../db/schema.ts';
import { marketData } from '../services/marketData.ts';

export class BrokerExecutionError extends Error {
  public readonly statusCode: number;
  public readonly code?: string;
  public readonly diagnostics?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    options?: { code?: string; diagnostics?: Record<string, unknown> }
  ) {
    super(message);
    this.name = 'BrokerExecutionError';
    this.statusCode = statusCode >= 400 && statusCode < 600 ? statusCode : 502;
    this.code = options?.code;
    this.diagnostics = options?.diagnostics;
  }
}

export interface ConnectBrokerParams {
  userId: string;
  brokerId: string;
  brokerName: string;
  brokerCompany?: string;
  serverId: string;
  serverName: string;
  actualAccountType: AccountClassification;
  platform?: 'mt4' | 'mt5';
  metaapiCloudType?: 'cloud-g1' | 'cloud-g2' | null;
  provisioningProfileId?: string;
  accountNumber: string;
  accountName: string;
  password?: string;
  apiKey?: string;
  apiSecret?: string;
  leverage?: number;
  initialDeposit?: number;
  currency?: string;
}

export interface PlaceOrderParams {
  account: TradingAccountRecord;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  volume: number;
  requestedPrice?: number;
  limitPrice?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
  deviation?: number;
  comment?: string;
  idempotencyKey?: string;
}

export interface ModifyPositionParams {
  account: TradingAccountRecord;
  position: PositionRecord;
  stopLoss: number | null;
  takeProfit: number | null;
  idempotencyKey?: string;
}

export interface ClosePositionParams {
  account: TradingAccountRecord;
  position: PositionRecord;
  volume?: number;
  ledgerEventType?: 'partial_close' | 'full_close' | 'stop_out_close';
  idempotencyKey?: string;
}

export interface IBrokerAdapter {
  readonly type: AdapterType;
  connectAccount(params: ConnectBrokerParams): Promise<{
    balance: number;
    equity: number;
    margin: number;
    freeMargin: number;
    leverage: number;
    currency: string;
    externalAccountRef: string | null;
    accountNumber?: string;
    connectionStatus: ConnectionStatus;
    metaapiCloudType?: 'cloud-g1' | 'cloud-g2' | null;
    message: string;
  }>;
  placeOrder(params: PlaceOrderParams): Promise<{
    order: OrderRecord;
    position?: PositionRecord;
    updatedAccount: TradingAccountRecord;
  }>;
  modifyPosition(params: ModifyPositionParams): Promise<PositionRecord>;
  closePosition(params: ClosePositionParams): Promise<{
    history: TradingHistoryRecord;
    updatedAccount: TradingAccountRecord;
  }>;
  cancelPendingOrder(
    account: TradingAccountRecord,
    order: OrderRecord,
    idempotencyKey?: string
  ): Promise<OrderRecord>;
}

/**
 * Computes genuine FX / Metals / Crypto profit in USD using contract size and live quotes.
 */
export function calculatePositionProfitUsd(
  symbol: string,
  side: OrderSide,
  volume: number,
  openPrice: number,
  currentPrice: number
): number {
  const spec = marketData.getSpec(symbol);
  if (!spec) return 0;

  const priceDiff = side === 'buy' ? currentPrice - openPrice : openPrice - currentPrice;
  const rawProfitInQuote = priceDiff * volume * spec.contractSize;

  if (spec.quoteCurrency === 'USD') {
    return Number(rawProfitInQuote.toFixed(2));
  }

  // Convert quote currency profit to USD
  if (spec.quoteCurrency === 'JPY') {
    const usdjpy = marketData.getQuote('USDJPY')?.bid || 150;
    return Number((rawProfitInQuote / usdjpy).toFixed(2));
  }
  if (spec.quoteCurrency === 'GBP') {
    const gbpusd = marketData.getQuote('GBPUSD')?.bid || 1.27;
    return Number((rawProfitInQuote * gbpusd).toFixed(2));
  }
  if (spec.quoteCurrency === 'CHF') {
    const usdchf = marketData.getQuote('USDCHF')?.bid || 0.88;
    return Number((rawProfitInQuote / usdchf).toFixed(2));
  }
  if (spec.quoteCurrency === 'EUR') {
    const eurusd = marketData.getQuote('EURUSD')?.bid || 1.08;
    return Number((rawProfitInQuote * eurusd).toFixed(2));
  }
  if (spec.quoteCurrency === 'CAD') {
    const usdcad = marketData.getQuote('USDCAD')?.bid || 1.38;
    return Number((rawProfitInQuote / usdcad).toFixed(2));
  }
  if (spec.quoteCurrency === 'AUD') {
    const audusd = marketData.getQuote('AUDUSD')?.bid || 0.65;
    return Number((rawProfitInQuote * audusd).toFixed(2));
  }
  if (spec.quoteCurrency === 'NZD') {
    const nzdusd = marketData.getQuote('NZDUSD')?.bid || 0.6;
    return Number((rawProfitInQuote * nzdusd).toFixed(2));
  }

  return Number(rawProfitInQuote.toFixed(2));
}

export function calculateRequiredMarginUsd(
  symbol: string,
  volume: number,
  price: number,
  leverage: number
): number {
  const spec = marketData.getSpec(symbol);
  if (!spec) return 0;
  const safeLeverage = Math.max(1, leverage);

  let notionalUsd = volume * spec.contractSize * price;
  if (spec.baseCurrency === 'EUR') {
    const eurusd = marketData.getQuote('EURUSD')?.bid || 1.08;
    notionalUsd = volume * spec.contractSize * eurusd;
  } else if (spec.baseCurrency === 'GBP') {
    const gbpusd = marketData.getQuote('GBPUSD')?.bid || 1.27;
    notionalUsd = volume * spec.contractSize * gbpusd;
  } else if (spec.baseCurrency === 'AUD') {
    const audusd = marketData.getQuote('AUDUSD')?.bid || 0.65;
    notionalUsd = volume * spec.contractSize * audusd;
  } else if (spec.baseCurrency === 'NZD') {
    const nzdusd = marketData.getQuote('NZDUSD')?.bid || 0.6;
    notionalUsd = volume * spec.contractSize * nzdusd;
  } else if (spec.baseCurrency === 'USD') {
    notionalUsd = volume * spec.contractSize;
  }

  return Number((notionalUsd / safeLeverage).toFixed(2));
}
