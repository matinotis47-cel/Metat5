import type {
  OrderRecord,
  PositionRecord,
  TradingAccountRecord,
  TradingHistoryRecord,
} from '../../db/schema.ts';
import { decryptCredentials, generateTicketNumber } from '../services/crypto.ts';
import {
  aggregateCandles,
  marketData,
  TIMEFRAME_SECONDS,
  type CandleBar,
} from '../services/marketData.ts';
import { store } from '../services/store.ts';
import {
  calculatePositionProfitUsd,
  calculateRequiredMarginUsd,
  type ClosePositionParams,
  type ConnectBrokerParams,
  type IBrokerAdapter,
  type ModifyPositionParams,
  type PlaceOrderParams,
} from './adapter.ts';

const OANDA_INSTRUMENT_MAP: Record<string, string> = {
  XAUUSD: 'XAU_USD',
  XAGUSD: 'XAG_USD',
  US30: 'US30_USD',
  US100: 'NAS100_USD',
  NAS100: 'NAS100_USD',
  SPX500: 'SPX500_USD',
  GER40: 'DE30_EUR',
  UK100: 'UK100_GBP',
  BTCUSD: 'BTC_USD',
  ETHUSD: 'ETH_USD',
  SOLUSD: 'SOL_USD',
  XRPUSD: 'XRP_USD',
  LTCUSD: 'LTC_USD',
};

const OANDA_REVERSE_MAP: Record<string, string> = {
  XAU_USD: 'XAUUSD',
  XAG_USD: 'XAGUSD',
  US30_USD: 'US30',
  NAS100_USD: 'US100',
  SPX500_USD: 'SPX500',
  DE30_EUR: 'GER40',
  UK100_GBP: 'UK100',
  BTC_USD: 'BTCUSD',
  ETH_USD: 'ETHUSD',
  SOL_USD: 'SOLUSD',
  XRP_USD: 'XRPUSD',
  LTC_USD: 'LTCUSD',
};

export function toOandaInstrument(symbol: string): string {
  const s = symbol.toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (OANDA_INSTRUMENT_MAP[s]) return OANDA_INSTRUMENT_MAP[s];
  if (s.includes('_')) return s;
  if (s.length === 6) return `${s.slice(0, 3)}_${s.slice(3, 6)}`;
  return s;
}

export function fromOandaInstrument(instrument: string): string {
  const upper = instrument.toUpperCase();
  if (OANDA_REVERSE_MAP[upper]) return OANDA_REVERSE_MAP[upper];
  return upper.replace('_', '');
}

export function toOandaGranularity(timeframe: string): {
  granularity: string;
  needsAggregation: boolean;
} {
  const tf = timeframe.trim().toUpperCase();
  switch (tf) {
    case 'M1':
      return { granularity: 'M1', needsAggregation: false };
    case 'M2':
      return { granularity: 'M2', needsAggregation: false };
    case 'M3':
      return { granularity: 'M1', needsAggregation: true };
    case 'M4':
      return { granularity: 'M4', needsAggregation: false };
    case 'M5':
      return { granularity: 'M5', needsAggregation: false };
    case 'M6':
      return { granularity: 'M1', needsAggregation: true };
    case 'M10':
      return { granularity: 'M10', needsAggregation: false };
    case 'M12':
      return { granularity: 'M4', needsAggregation: true };
    case 'M15':
      return { granularity: 'M15', needsAggregation: false };
    case 'M20':
      return { granularity: 'M5', needsAggregation: true };
    case 'M30':
      return { granularity: 'M30', needsAggregation: false };
    case 'H1':
      return { granularity: 'H1', needsAggregation: false };
    case 'H2':
      return { granularity: 'H2', needsAggregation: false };
    case 'H3':
      return { granularity: 'H3', needsAggregation: false };
    case 'H4':
      return { granularity: 'H4', needsAggregation: false };
    case 'H6':
      return { granularity: 'H6', needsAggregation: false };
    case 'H8':
      return { granularity: 'H8', needsAggregation: false };
    case 'H12':
      return { granularity: 'H12', needsAggregation: false };
    case 'D1':
      return { granularity: 'D', needsAggregation: false };
    case 'W1':
      return { granularity: 'W', needsAggregation: false };
    case 'MN':
    case 'MN1':
      return { granularity: 'M', needsAggregation: false };
    default:
      return { granularity: 'H1', needsAggregation: false };
  }
}

/**
 * OANDA v20 REST API Adapter (Live & Practice)
 */
export class OandaBrokerAdapter implements IBrokerAdapter {
  public readonly type = 'oanda' as const;

  private getBaseUrl(serverName: string): string {
    return serverName.toLowerCase().includes('live')
      ? 'https://api-fxtrade.oanda.com'
      : 'https://api-fxpractice.oanda.com';
  }

  private getAccountCreds(account: TradingAccountRecord): { apiKey: string; accountId: string } {
    if (!account.encryptedCredentials) {
      throw new Error('OANDA API credentials are not stored on this account.');
    }
    const creds = decryptCredentials<{ apiKey?: string; accountId?: string }>(account.encryptedCredentials);
    if (!creds.apiKey) {
      throw new Error('Missing OANDA API token.');
    }
    return { apiKey: creds.apiKey, accountId: account.externalAccountRef || creds.accountId || account.accountNumber };
  }

  async connectAccount(params: ConnectBrokerParams) {
    if (!params.apiKey) {
      throw new Error('OANDA v20 API Token is required.');
    }
    const baseUrl = this.getBaseUrl(params.serverName);
    let targetAccountId = params.accountNumber?.trim();

    if (!targetAccountId || targetAccountId.toLowerCase() === 'auto') {
      const listRes = await fetch(`${baseUrl}/v3/accounts`, {
        headers: { Authorization: `Bearer ${params.apiKey}` },
      });
      if (!listRes.ok) {
        const txt = await listRes.text();
        throw new Error(`OANDA v20 account discovery failed (${listRes.status}): ${txt}`);
      }
      const listJson = (await listRes.json()) as { accounts?: Array<{ id: string }> };
      const first = listJson.accounts?.[0]?.id;
      if (!first) {
        throw new Error('No active OANDA v20 accounts found for this API token.');
      }
      targetAccountId = first;
    }

    const res = await fetch(
      `${baseUrl}/v3/accounts/${encodeURIComponent(targetAccountId)}/summary`,
      {
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
        },
      }
    );
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`OANDA v20 authentication failed (${res.status}): ${txt}`);
    }
    const json = (await res.json()) as { account: any };
    const acc = json.account;
    const balance = Number(parseFloat(acc.balance ?? '0').toFixed(2));
    const equity = Number(parseFloat(acc.NAV ?? acc.balance ?? '0').toFixed(2));
    const margin = Number(parseFloat(acc.marginUsed ?? '0').toFixed(2));
    const freeMargin = Number(parseFloat(acc.marginAvailable ?? String(equity - margin)).toFixed(2));
    return {
      balance,
      equity,
      margin,
      freeMargin,
      leverage: Math.max(1, Math.round(1 / parseFloat(acc.marginRate ?? '0.02'))),
      currency: String(acc.currency ?? 'USD'),
      externalAccountRef: String(acc.id),
      accountNumber: String(acc.id),
      connectionStatus: 'connected' as const,
      message: `Connected to ${params.serverName} via OANDA v20 (#${acc.id})`,
    };
  }

  async syncAccountSnapshot(account: TradingAccountRecord) {
    const { apiKey, accountId } = this.getAccountCreds(account);
    const baseUrl = this.getBaseUrl(account.serverName);
    const headers = { Authorization: `Bearer ${apiKey}` };

    const [summaryRes, tradesRes, ordersRes] = await Promise.all([
      fetch(`${baseUrl}/v3/accounts/${encodeURIComponent(accountId)}/summary`, { headers }),
      fetch(`${baseUrl}/v3/accounts/${encodeURIComponent(accountId)}/openTrades`, { headers }),
      fetch(`${baseUrl}/v3/accounts/${encodeURIComponent(accountId)}/pendingOrders`, { headers }),
    ]);

    if (!summaryRes.ok) {
      throw new Error(`OANDA sync failed (${summaryRes.status}): ${await summaryRes.text()}`);
    }
    const summaryJson = (await summaryRes.json()) as { account: any };
    const acc = summaryJson.account;
    const tradesJson = tradesRes.ok ? ((await tradesRes.json()) as { trades?: any[] }) : { trades: [] };
    const ordersJson = ordersRes.ok ? ((await ordersRes.json()) as { orders?: any[] }) : { orders: [] };

    const trades = tradesJson.trades ?? [];
    const pendingOrders = ordersJson.orders ?? [];

    const existingPositions = await store.listPositionsByAccount(account.id);
    const seenIds = new Set<string>();

    for (const tr of trades) {
      const extId = String(tr.id);
      seenIds.add(extId);
      const rawUnits = parseFloat(tr.currentUnits ?? tr.initialUnits ?? '0');
      const side = rawUnits >= 0 ? 'buy' : 'sell';
      const symbol = fromOandaInstrument(String(tr.instrument));
      const spec = marketData.getSpec(symbol);
      const contractSize = spec?.contractSize ?? 100000;
      const volume = Number((Math.abs(rawUnits) / contractSize).toFixed(4));
      const openPrice = parseFloat(tr.price ?? '0');
      const quote = marketData.getQuote(symbol);
      const currentPrice = side === 'buy' ? quote?.bid ?? openPrice : quote?.ask ?? openPrice;
      const unrealizedPL = parseFloat(tr.unrealizedPL ?? '0');

      const existing = existingPositions.find((p) => p.externalPositionId === extId);
      if (existing) {
        await store.updatePosition(existing.id, {
          currentPrice,
          profit: Number(unrealizedPL.toFixed(2)),
          stopLoss: tr.stopLossOrder?.price ? parseFloat(tr.stopLossOrder.price) : null,
          takeProfit: tr.takeProfitOrder?.price ? parseFloat(tr.takeProfitOrder.price) : null,
        });
      } else {
        const order = await store.createOrder({
          ticketNumber: Number(tr.id) || generateTicketNumber(),
          accountId: account.id,
          userId: account.userId,
          symbol,
          side,
          type: 'market',
          volume,
          requestedPrice: openPrice,
          stopLoss: tr.stopLossOrder?.price ? parseFloat(tr.stopLossOrder.price) : null,
          takeProfit: tr.takeProfitOrder?.price ? parseFloat(tr.takeProfitOrder.price) : null,
          deviation: 10,
          comment: 'OANDA v20 Sync',
          status: 'filled',
          externalOrderId: extId,
          filledPrice: openPrice,
          filledAt: tr.openTime || new Date().toISOString(),
        });
        await store.createPosition({
          ticketNumber: order.ticketNumber,
          accountId: account.id,
          userId: account.userId,
          orderId: order.id,
          symbol,
          side,
          volume,
          openPrice,
          currentPrice,
          stopLoss: order.stopLoss,
          takeProfit: order.takeProfit,
          swap: Number(parseFloat(tr.financing ?? '0').toFixed(2)),
          commission: 0,
          profit: Number(unrealizedPL.toFixed(2)),
          comment: 'OANDA v20 Sync',
          externalPositionId: extId,
        });
      }
    }

    for (const lp of existingPositions) {
      if (lp.externalPositionId && !seenIds.has(lp.externalPositionId)) {
        await store.createHistoryRecord({
          dealTicket: generateTicketNumber(),
          orderTicket: lp.ticketNumber,
          positionTicket: lp.ticketNumber,
          accountId: account.id,
          userId: account.userId,
          symbol: lp.symbol,
          side: lp.side,
          entryType: 'out',
          volume: lp.volume,
          openPrice: lp.openPrice,
          closePrice: lp.currentPrice,
          stopLoss: lp.stopLoss,
          takeProfit: lp.takeProfit,
          swap: lp.swap,
          commission: lp.commission,
          profit: lp.profit,
          comment: lp.comment,
          openedAt: lp.openedAt,
          closedAt: new Date().toISOString(),
        });
        await store.deletePosition(lp.id);
      }
    }

    const balance = Number(parseFloat(acc.balance ?? String(account.balance)).toFixed(2));
    const equity = Number(parseFloat(acc.NAV ?? String(balance)).toFixed(2));
    const margin = Number(parseFloat(acc.marginUsed ?? '0').toFixed(2));
    const freeMargin = Number(parseFloat(acc.marginAvailable ?? String(equity - margin)).toFixed(2));
    const marginLevel = margin > 0 ? Number(((equity / margin) * 100).toFixed(2)) : 0;

    await store.updateAccount(account.id, {
      balance,
      equity,
      margin,
      freeMargin,
      marginLevel,
      connectionStatus: 'connected',
    });

    return {
      syncedAt: new Date().toISOString(),
      balance,
      equity,
      margin,
      freeMargin,
      positionsCount: trades.length,
      ordersCount: pendingOrders.length,
      connectionStatus: 'connected' as const,
      metaapiCloudType: null,
    };
  }

  async placeOrder(params: PlaceOrderParams) {
    const { account, symbol, side, type, volume } = params;
    const { apiKey, accountId } = this.getAccountCreds(account);
    const baseUrl = this.getBaseUrl(account.serverName);
    const spec = marketData.getSpec(symbol);
    const contractSize = spec?.contractSize ?? 100000;
    const magnitude = Math.max(1, Math.round(volume * contractSize));
    const units = magnitude * (side === 'buy' ? 1 : -1);

    const oandaOrder: Record<string, unknown> = {
      instrument: toOandaInstrument(symbol),
      units: String(units),
      type: type === 'market' ? 'MARKET' : type.includes('limit') ? 'LIMIT' : 'STOP',
      timeInForce: type === 'market' ? 'FOK' : 'GTC',
    };
    if (type !== 'market' && params.requestedPrice) {
      oandaOrder.price = String(params.requestedPrice);
    }
    if (params.stopLoss) {
      oandaOrder.stopLossOnFill = { price: String(params.stopLoss) };
    }
    if (params.takeProfit) {
      oandaOrder.takeProfitOnFill = { price: String(params.takeProfit) };
    }

    const res = await fetch(`${baseUrl}/v3/accounts/${encodeURIComponent(accountId)}/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ order: oandaOrder }),
    });

    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`OANDA order rejected: ${txt}`);
    }

    const result = (await res.json()) as any;
    const fill = result.orderFillTransaction;
    const quote = marketData.getQuote(symbol);
    const fillPrice = fill?.price
      ? parseFloat(fill.price)
      : side === 'buy'
        ? quote?.ask ?? params.requestedPrice ?? 1
        : quote?.bid ?? params.requestedPrice ?? 1;

    const order = await store.createOrder({
      ticketNumber: generateTicketNumber(),
      accountId: account.id,
      userId: account.userId,
      symbol,
      side,
      type,
      volume,
      requestedPrice: params.requestedPrice ?? fillPrice,
      stopLoss: params.stopLoss ?? null,
      takeProfit: params.takeProfit ?? null,
      deviation: params.deviation ?? 10,
      comment: params.comment ?? '',
      status: type === 'market' ? 'filled' : 'pending',
      externalOrderId: result.orderCreateTransaction?.id ?? null,
      filledPrice: type === 'market' ? fillPrice : null,
      filledAt: type === 'market' ? new Date().toISOString() : null,
    });

    let position: PositionRecord | undefined;
    if (type === 'market') {
      position = await store.createPosition({
        ticketNumber: order.ticketNumber,
        accountId: account.id,
        userId: account.userId,
        orderId: order.id,
        symbol,
        side,
        volume,
        openPrice: fillPrice,
        currentPrice: fillPrice,
        stopLoss: params.stopLoss ?? null,
        takeProfit: params.takeProfit ?? null,
        swap: 0,
        commission: 0,
        profit: 0,
        comment: params.comment ?? '',
        externalPositionId: fill?.tradeOpened?.tradeID ?? null,
      });
    }

    const positions = await store.listPositionsByAccount(account.id);
    const totalMargin = positions.reduce(
      (sum, p) => sum + calculateRequiredMarginUsd(p.symbol, p.volume, p.openPrice, account.leverage),
      0
    );
    const updatedAccount =
      (await store.updateAccount(account.id, {
        margin: Number(totalMargin.toFixed(2)),
        freeMargin: Number((account.equity - totalMargin).toFixed(2)),
      })) ?? account;

    return { order, position, updatedAccount };
  }

  async modifyPosition(params: ModifyPositionParams): Promise<PositionRecord> {
    const { account, position, stopLoss, takeProfit } = params;
    const { apiKey, accountId } = this.getAccountCreds(account);
    const baseUrl = this.getBaseUrl(account.serverName);

    if (position.externalPositionId) {
      const res = await fetch(
        `${baseUrl}/v3/accounts/${encodeURIComponent(accountId)}/trades/${encodeURIComponent(
          position.externalPositionId
        )}/dependentOrders`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            stopLoss: stopLoss ? { price: String(stopLoss) } : undefined,
            takeProfit: takeProfit ? { price: String(takeProfit) } : undefined,
          }),
        }
      );
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`OANDA modify trade failed: ${txt}`);
      }
    }
    const updated = await store.updatePosition(position.id, { stopLoss, takeProfit });
    if (!updated) throw new Error('Position not found');
    return updated;
  }

  async closePosition(params: ClosePositionParams): Promise<{
    history: TradingHistoryRecord;
    updatedAccount: TradingAccountRecord;
  }> {
    const { account, position } = params;
    const { apiKey, accountId } = this.getAccountCreds(account);
    const baseUrl = this.getBaseUrl(account.serverName);

    if (position.externalPositionId) {
      const res = await fetch(
        `${baseUrl}/v3/accounts/${encodeURIComponent(accountId)}/trades/${encodeURIComponent(
          position.externalPositionId
        )}/close`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
        }
      );
      if (!res.ok && res.status !== 404) {
        const txt = await res.text();
        throw new Error(`OANDA trade close failed: ${txt}`);
      }
    }

    const quote = marketData.getQuote(position.symbol);
    const closePrice =
      position.side === 'buy' ? quote?.bid ?? position.currentPrice : quote?.ask ?? position.currentPrice;
    const realizedProfit = calculatePositionProfitUsd(
      position.symbol,
      position.side,
      position.volume,
      position.openPrice,
      closePrice
    );

    const history = await store.createHistoryRecord({
      dealTicket: generateTicketNumber(),
      orderTicket: position.ticketNumber,
      positionTicket: position.ticketNumber,
      accountId: account.id,
      userId: account.userId,
      symbol: position.symbol,
      side: position.side,
      entryType: 'out',
      volume: position.volume,
      openPrice: position.openPrice,
      closePrice,
      stopLoss: position.stopLoss,
      takeProfit: position.takeProfit,
      swap: position.swap,
      commission: position.commission,
      profit: realizedProfit,
      comment: position.comment,
      openedAt: position.openedAt,
      closedAt: new Date().toISOString(),
    });
    await store.deletePosition(position.id);
    const newBalance = Number((account.balance + realizedProfit).toFixed(2));
    const updatedAccount =
      (await store.updateAccount(account.id, {
        balance: newBalance,
        equity: newBalance,
      })) ?? account;
    return { history, updatedAccount };
  }

  async cancelPendingOrder(account: TradingAccountRecord, order: OrderRecord): Promise<OrderRecord> {
    const { apiKey, accountId } = this.getAccountCreds(account);
    const baseUrl = this.getBaseUrl(account.serverName);
    if (order.externalOrderId) {
      const res = await fetch(
        `${baseUrl}/v3/accounts/${encodeURIComponent(accountId)}/orders/${encodeURIComponent(
          order.externalOrderId
        )}/cancel`,
        { method: 'PUT', headers: { Authorization: `Bearer ${apiKey}` } }
      );
      if (!res.ok && res.status !== 404) {
        const txt = await res.text();
        throw new Error(`OANDA cancel order failed: ${txt}`);
      }
    }
    const updated = await store.updateOrder(order.id, { status: 'cancelled' });
    if (!updated) throw new Error('Order not found');
    return updated;
  }

  async getHistoricalCandles(
    account: TradingAccountRecord,
    canonicalSymbol: string,
    timeframe: string,
    count: number
  ): Promise<{ candles: CandleBar[]; source: string } | null> {
    try {
      const { apiKey } = this.getAccountCreds(account);
      const baseUrl = this.getBaseUrl(account.serverName);
      const spec = marketData.getSpec(canonicalSymbol);
      if (!spec || spec.derivSymbol || spec.category === 'Stocks') return null;

      const instrument = toOandaInstrument(canonicalSymbol);
      const tf = timeframe.trim().toUpperCase();
      const { granularity, needsAggregation } = toOandaGranularity(tf);
      const digits = spec.digits;
      const targetSec = TIMEFRAME_SECONDS[tf] ?? 3600;
      const reqCount = needsAggregation ? Math.min(1000, count * 6) : Math.min(500, count);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3800);
      const res = await fetch(
        `${baseUrl}/v3/instruments/${encodeURIComponent(
          instrument
        )}/candles?price=M&granularity=${granularity}&count=${reqCount}`,
        {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${apiKey}` },
        }
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const json = (await res.json()) as {
        candles?: Array<{
          time: string;
          volume?: number;
          mid?: { o: string; h: string; l: string; c: string };
        }>;
      };
      if (!Array.isArray(json.candles) || json.candles.length === 0) return null;

      const rawBars: CandleBar[] = json.candles
        .filter((c) => c.mid)
        .map((c) => ({
          time: Math.floor(new Date(c.time).getTime() / 1000),
          open: Number(parseFloat(c.mid!.o).toFixed(digits)),
          high: Number(parseFloat(c.mid!.h).toFixed(digits)),
          low: Number(parseFloat(c.mid!.l).toFixed(digits)),
          close: Number(parseFloat(c.mid!.c).toFixed(digits)),
          volume: Math.max(1, Number(c.volume ?? 1)),
        }))
        .filter((b) => Number.isFinite(b.time) && b.open > 0 && b.close > 0);

      if (rawBars.length === 0) return null;

      const bars = (
        needsAggregation ? aggregateCandles(rawBars, targetSec, digits) : rawBars
      ).slice(-count);

      const merged = marketData.mergeQuoteIntoCandles(canonicalSymbol, tf, bars);
      return {
        candles: merged,
        source: `OANDA v20 (${instrument})`,
      };
    } catch {
      return null;
    }
  }

  async getBrokerQuotes(account: TradingAccountRecord, symbols: string[]): Promise<void> {
    try {
      const { apiKey, accountId } = this.getAccountCreds(account);
      const baseUrl = this.getBaseUrl(account.serverName);
      const pairs = symbols
        .map((s) => ({ canon: s, inst: toOandaInstrument(s) }))
        .filter((x) => {
          const spec = marketData.getSpec(x.canon);
          return spec && !spec.derivSymbol && spec.category !== 'Stocks';
        });
      if (pairs.length === 0) return;

      const instruments = Array.from(new Set(pairs.map((p) => p.inst))).join(',');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(
        `${baseUrl}/v3/accounts/${encodeURIComponent(accountId)}/pricing?instruments=${encodeURIComponent(
          instruments
        )}`,
        {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${apiKey}` },
        }
      );
      clearTimeout(timer);
      if (!res.ok) return;

      const json = (await res.json()) as {
        prices?: Array<{
          instrument: string;
          bids?: Array<{ price: string }>;
          asks?: Array<{ price: string }>;
        }>;
      };
      for (const p of json.prices ?? []) {
        const canon = fromOandaInstrument(p.instrument);
        const bid = p.bids?.[0]?.price ? parseFloat(p.bids[0].price) : NaN;
        const ask = p.asks?.[0]?.price ? parseFloat(p.asks[0].price) : NaN;
        if (Number.isFinite(bid) && bid > 0) {
          marketData.updateExternalQuote(
            canon,
            bid,
            Number.isFinite(ask) && ask > bid ? ask : null,
            `OANDA v20 (${p.instrument})`
          );
        }
      }
    } catch {
      // Fall back to public feeds if OANDA pricing unavailable
    }
  }
}
