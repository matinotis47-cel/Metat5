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
  type ClosePositionParams,
  type ConnectBrokerParams,
  type IBrokerAdapter,
  type ModifyPositionParams,
  type PlaceOrderParams,
} from './adapter.ts';

const ALPACA_CRYPTO_MAP: Record<string, string> = {
  BTCUSD: 'BTC/USD',
  ETHUSD: 'ETH/USD',
  SOLUSD: 'SOL/USD',
  XRPUSD: 'XRP/USD',
  LTCUSD: 'LTC/USD',
  DOGEUSD: 'DOGE/USD',
  AVAXUSD: 'AVAX/USD',
};

const ALPACA_CRYPTO_REVERSE: Record<string, string> = {
  'BTC/USD': 'BTCUSD',
  'ETH/USD': 'ETHUSD',
  'SOL/USD': 'SOLUSD',
  'XRP/USD': 'XRPUSD',
  'LTC/USD': 'LTCUSD',
  'DOGE/USD': 'DOGEUSD',
  'AVAX/USD': 'AVAXUSD',
};

export function toAlpacaSymbol(symbol: string): string {
  const s = symbol.toUpperCase().trim();
  return ALPACA_CRYPTO_MAP[s] ?? s;
}

export function fromAlpacaSymbol(symbol: string): string {
  const s = symbol.toUpperCase().trim();
  return ALPACA_CRYPTO_REVERSE[s] ?? s.replace('/', '');
}

/**
 * Alpaca Markets API v2 Adapter (Live & Paper)
 */
export class AlpacaBrokerAdapter implements IBrokerAdapter {
  public readonly type = 'alpaca' as const;

  private getBaseUrl(serverName: string): string {
    return serverName.toLowerCase().includes('live')
      ? 'https://api.alpaca.markets'
      : 'https://paper-api.alpaca.markets';
  }

  private getCreds(account: TradingAccountRecord): { apiKey: string; apiSecret: string } {
    if (!account.encryptedCredentials) {
      throw new Error('Alpaca API credentials are not stored on this account.');
    }
    const creds = decryptCredentials<{ apiKey?: string; apiSecret?: string }>(account.encryptedCredentials);
    if (!creds.apiKey || !creds.apiSecret) {
      throw new Error('Alpaca API Key and Secret are required.');
    }
    return { apiKey: creds.apiKey, apiSecret: creds.apiSecret };
  }

  async connectAccount(params: ConnectBrokerParams) {
    if (!params.apiKey || !params.apiSecret) {
      throw new Error('Alpaca API Key and API Secret are required.');
    }
    const baseUrl = this.getBaseUrl(params.serverName);
    const res = await fetch(`${baseUrl}/v2/account`, {
      headers: {
        'APCA-API-KEY-ID': params.apiKey,
        'APCA-API-SECRET-KEY': params.apiSecret,
      },
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Alpaca authentication failed (${res.status}): ${txt}`);
    }
    const acc = (await res.json()) as any;
    const cash = parseFloat(acc.cash ?? '0');
    const equity = parseFloat(acc.equity ?? acc.cash ?? '0');
    const buyingPower = parseFloat(acc.buying_power ?? '0');
    const accountNumber = String(acc.account_number || acc.id);
    return {
      balance: Number(cash.toFixed(2)),
      equity: Number(equity.toFixed(2)),
      margin: Number(Math.max(0, equity - buyingPower).toFixed(2)),
      freeMargin: Number(buyingPower.toFixed(2)),
      leverage: Number(acc.multiplier ?? 4),
      currency: String(acc.currency ?? 'USD'),
      externalAccountRef: String(acc.id),
      accountNumber,
      connectionStatus: 'connected' as const,
      message: `Connected to ${params.serverName} via Alpaca v2 (#${accountNumber})`,
    };
  }

  async syncAccountSnapshot(account: TradingAccountRecord) {
    const { apiKey, apiSecret } = this.getCreds(account);
    const baseUrl = this.getBaseUrl(account.serverName);
    const headers = {
      'APCA-API-KEY-ID': apiKey,
      'APCA-API-SECRET-KEY': apiSecret,
    };

    const [accRes, posRes, ordRes] = await Promise.all([
      fetch(`${baseUrl}/v2/account`, { headers }),
      fetch(`${baseUrl}/v2/positions`, { headers }),
      fetch(`${baseUrl}/v2/orders?status=open`, { headers }),
    ]);

    if (!accRes.ok) {
      throw new Error(`Alpaca sync failed (${accRes.status}): ${await accRes.text()}`);
    }

    const acc = (await accRes.json()) as any;
    const brokerPositions = posRes.ok ? ((await posRes.json()) as any[]) : [];
    const brokerOrders = ordRes.ok ? ((await ordRes.json()) as any[]) : [];

    const existingPositions = await store.listPositionsByAccount(account.id);
    const seenSymbols = new Set<string>();

    for (const bp of brokerPositions) {
      const rawSym = String(bp.symbol);
      const symbol = fromAlpacaSymbol(rawSym);
      seenSymbols.add(rawSym);
      seenSymbols.add(symbol);
      const side = String(bp.side).toLowerCase() === 'short' ? 'sell' : 'buy';
      const volume = Math.abs(parseFloat(bp.qty ?? '0'));
      const openPrice = parseFloat(bp.avg_entry_price ?? '0');
      const currentPrice = parseFloat(bp.current_price ?? bp.avg_entry_price ?? '0');
      const profit = parseFloat(bp.unrealized_pl ?? '0');

      const existing = existingPositions.find(
        (p) => p.externalPositionId === rawSym || p.symbol === symbol
      );
      if (existing) {
        await store.updatePosition(existing.id, {
          currentPrice,
          profit: Number(profit.toFixed(2)),
        });
      } else {
        const order = await store.createOrder({
          ticketNumber: generateTicketNumber(),
          accountId: account.id,
          userId: account.userId,
          symbol,
          side,
          type: 'market',
          volume,
          requestedPrice: openPrice,
          stopLoss: null,
          takeProfit: null,
          deviation: 10,
          comment: 'Alpaca Sync',
          status: 'filled',
          externalOrderId: bp.asset_id ?? rawSym,
          filledPrice: openPrice,
          filledAt: new Date().toISOString(),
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
          stopLoss: null,
          takeProfit: null,
          swap: 0,
          commission: 0,
          profit: Number(profit.toFixed(2)),
          comment: 'Alpaca Sync',
          externalPositionId: rawSym,
        });
      }
    }

    for (const lp of existingPositions) {
      if (
        lp.externalPositionId &&
        !seenSymbols.has(lp.externalPositionId) &&
        !seenSymbols.has(lp.symbol)
      ) {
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

    const cash = Number(parseFloat(acc.cash ?? String(account.balance)).toFixed(2));
    const equity = Number(parseFloat(acc.equity ?? String(cash)).toFixed(2));
    const buyingPower = Number(parseFloat(acc.buying_power ?? String(equity)).toFixed(2));
    const margin = Number(Math.max(0, equity - buyingPower).toFixed(2));
    const freeMargin = Number(buyingPower.toFixed(2));
    const marginLevel = margin > 0 ? Number(((equity / margin) * 100).toFixed(2)) : 0;

    await store.updateAccount(account.id, {
      balance: cash,
      equity,
      margin,
      freeMargin,
      marginLevel,
      connectionStatus: 'connected',
    });

    return {
      syncedAt: new Date().toISOString(),
      balance: cash,
      equity,
      margin,
      freeMargin,
      positionsCount: brokerPositions.length,
      ordersCount: brokerOrders.length,
      connectionStatus: 'connected' as const,
      metaapiCloudType: null,
    };
  }

  async placeOrder(params: PlaceOrderParams) {
    const { account, symbol, side, type, volume } = params;
    const { apiKey, apiSecret } = this.getCreds(account);
    const baseUrl = this.getBaseUrl(account.serverName);
    const alpacaSym = toAlpacaSymbol(symbol);
    const isCrypto = alpacaSym.includes('/');
    const timeInForce = isCrypto ? 'gtc' : !Number.isInteger(volume) ? 'day' : 'gtc';

    const alpacaOrder: Record<string, unknown> = {
      symbol: alpacaSym,
      qty: String(volume),
      side,
      type: type === 'market' ? 'market' : type.includes('limit') ? 'limit' : 'stop',
      time_in_force: timeInForce,
    };
    if (type !== 'market' && params.requestedPrice) {
      if (type.includes('limit')) alpacaOrder.limit_price = String(params.requestedPrice);
      else alpacaOrder.stop_price = String(params.requestedPrice);
    }

    const res = await fetch(`${baseUrl}/v2/orders`, {
      method: 'POST',
      headers: {
        'APCA-API-KEY-ID': apiKey,
        'APCA-API-SECRET-KEY': apiSecret,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(alpacaOrder),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Alpaca order rejected: ${txt}`);
    }
    const created = (await res.json()) as any;
    const quote = marketData.getQuote(symbol);
    const fillPrice =
      created.filled_avg_price
        ? parseFloat(created.filled_avg_price)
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
      externalOrderId: created.id,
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
        externalPositionId: alpacaSym,
      });
    }
    return { order, position, updatedAccount: account };
  }

  async modifyPosition(params: ModifyPositionParams): Promise<PositionRecord> {
    const updated = await store.updatePosition(params.position.id, {
      stopLoss: params.stopLoss,
      takeProfit: params.takeProfit,
    });
    if (!updated) throw new Error('Position not found');
    return updated;
  }

  async closePosition(params: ClosePositionParams): Promise<{
    history: TradingHistoryRecord;
    updatedAccount: TradingAccountRecord;
  }> {
    const { account, position } = params;
    const { apiKey, apiSecret } = this.getCreds(account);
    const baseUrl = this.getBaseUrl(account.serverName);

    const res = await fetch(
      `${baseUrl}/v2/positions/${encodeURIComponent(toAlpacaSymbol(position.symbol))}`,
      {
        method: 'DELETE',
        headers: {
          'APCA-API-KEY-ID': apiKey,
          'APCA-API-SECRET-KEY': apiSecret,
        },
      }
    );
    if (!res.ok && res.status !== 404) {
      const txt = await res.text();
      throw new Error(`Alpaca position close failed: ${txt}`);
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
      swap: 0,
      commission: 0,
      profit: realizedProfit,
      comment: position.comment,
      openedAt: position.openedAt,
      closedAt: new Date().toISOString(),
    });
    await store.deletePosition(position.id);
    const newBalance = Number((account.balance + realizedProfit).toFixed(2));
    const updatedAccount =
      (await store.updateAccount(account.id, { balance: newBalance, equity: newBalance })) ?? account;
    return { history, updatedAccount };
  }

  async cancelPendingOrder(account: TradingAccountRecord, order: OrderRecord): Promise<OrderRecord> {
    const { apiKey, apiSecret } = this.getCreds(account);
    const baseUrl = this.getBaseUrl(account.serverName);
    if (order.externalOrderId) {
      const res = await fetch(`${baseUrl}/v2/orders/${encodeURIComponent(order.externalOrderId)}`, {
        method: 'DELETE',
        headers: {
          'APCA-API-KEY-ID': apiKey,
          'APCA-API-SECRET-KEY': apiSecret,
        },
      });
      if (!res.ok && res.status !== 404 && res.status !== 422) {
        const txt = await res.text();
        throw new Error(`Alpaca order cancellation failed: ${txt}`);
      }
    }
    const updated = await store.updateOrder(order.id, { status: 'cancelled' });
    if (!updated) throw new Error('Order not found');
    return updated;
  }

  private toAlpacaTimeframe(tf: string): { alpacaTf: string; needsAggregation: boolean } {
    switch (tf.trim().toUpperCase()) {
      case 'M1':
        return { alpacaTf: '1Min', needsAggregation: false };
      case 'M2':
        return { alpacaTf: '2Min', needsAggregation: false };
      case 'M3':
        return { alpacaTf: '3Min', needsAggregation: false };
      case 'M4':
        return { alpacaTf: '4Min', needsAggregation: false };
      case 'M5':
        return { alpacaTf: '5Min', needsAggregation: false };
      case 'M6':
        return { alpacaTf: '6Min', needsAggregation: false };
      case 'M10':
        return { alpacaTf: '10Min', needsAggregation: false };
      case 'M12':
        return { alpacaTf: '12Min', needsAggregation: false };
      case 'M15':
        return { alpacaTf: '15Min', needsAggregation: false };
      case 'M20':
        return { alpacaTf: '20Min', needsAggregation: false };
      case 'M30':
        return { alpacaTf: '30Min', needsAggregation: false };
      case 'H1':
        return { alpacaTf: '1Hour', needsAggregation: false };
      case 'H2':
        return { alpacaTf: '2Hour', needsAggregation: false };
      case 'H3':
        return { alpacaTf: '3Hour', needsAggregation: false };
      case 'H4':
        return { alpacaTf: '4Hour', needsAggregation: false };
      case 'H6':
        return { alpacaTf: '6Hour', needsAggregation: false };
      case 'H8':
        return { alpacaTf: '8Hour', needsAggregation: false };
      case 'H12':
        return { alpacaTf: '12Hour', needsAggregation: false };
      case 'D1':
        return { alpacaTf: '1Day', needsAggregation: false };
      case 'W1':
        return { alpacaTf: '1Week', needsAggregation: false };
      case 'MN':
      case 'MN1':
        return { alpacaTf: '1Month', needsAggregation: false };
      default:
        return { alpacaTf: '1Hour', needsAggregation: true };
    }
  }

  async getHistoricalCandles(
    account: TradingAccountRecord,
    canonicalSymbol: string,
    timeframe: string,
    count: number
  ): Promise<{ candles: CandleBar[]; source: string } | null> {
    try {
      const spec = marketData.getSpec(canonicalSymbol);
      if (!spec || (spec.category !== 'Stocks' && spec.category !== 'Crypto')) return null;

      const { apiKey, apiSecret } = this.getCreds(account);
      const headers = {
        'APCA-API-KEY-ID': apiKey,
        'APCA-API-SECRET-KEY': apiSecret,
      };
      const alpacaSym = toAlpacaSymbol(canonicalSymbol);
      const isCrypto = alpacaSym.includes('/');
      const tf = timeframe.trim().toUpperCase();
      const { alpacaTf, needsAggregation } = this.toAlpacaTimeframe(tf);
      const targetSec = TIMEFRAME_SECONDS[tf] ?? 3600;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3800);

      let rawBars: CandleBar[] = [];
      if (isCrypto) {
        const res = await fetch(
          `https://data.alpaca.markets/v1beta3/crypto/us/bars?symbols=${encodeURIComponent(
            alpacaSym
          )}&timeframe=${alpacaTf}&limit=${Math.min(1000, count)}`,
          { signal: controller.signal, headers }
        );
        clearTimeout(timer);
        if (!res.ok) return null;
        const json = (await res.json()) as { bars?: Record<string, any[]> };
        const arr = json.bars?.[alpacaSym] ?? [];
        rawBars = arr.map((b) => ({
          time: Math.floor(new Date(b.t).getTime() / 1000),
          open: Number(Number(b.o).toFixed(spec.digits)),
          high: Number(Number(b.h).toFixed(spec.digits)),
          low: Number(Number(b.l).toFixed(spec.digits)),
          close: Number(Number(b.c).toFixed(spec.digits)),
          volume: Math.max(1, Math.round(Number(b.v ?? 1))),
        }));
      } else {
        const tryFetch = async (feed: 'sip' | 'iex') =>
          fetch(
            `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(
              alpacaSym
            )}/bars?timeframe=${alpacaTf}&limit=${Math.min(1000, count)}&feed=${feed}`,
            { signal: controller.signal, headers }
          );
        let res = await tryFetch('iex');
        if (!res.ok && res.status === 403) {
          res = await tryFetch('sip');
        }
        clearTimeout(timer);
        if (!res.ok) return null;
        const json = (await res.json()) as { bars?: any[] };
        const arr = json.bars ?? [];
        rawBars = arr.map((b) => ({
          time: Math.floor(new Date(b.t).getTime() / 1000),
          open: Number(Number(b.o).toFixed(spec.digits)),
          high: Number(Number(b.h).toFixed(spec.digits)),
          low: Number(Number(b.l).toFixed(spec.digits)),
          close: Number(Number(b.c).toFixed(spec.digits)),
          volume: Math.max(1, Math.round(Number(b.v ?? 1))),
        }));
      }

      if (rawBars.length === 0) return null;
      const bars = (
        needsAggregation ? aggregateCandles(rawBars, targetSec, spec.digits) : rawBars
      ).slice(-count);
      const merged = marketData.mergeQuoteIntoCandles(canonicalSymbol, tf, bars);
      return {
        candles: merged,
        source: `Alpaca Data v2 (${alpacaSym})`,
      };
    } catch {
      return null;
    }
  }

  async getBrokerQuotes(account: TradingAccountRecord, symbols: string[]): Promise<void> {
    try {
      const { apiKey, apiSecret } = this.getCreds(account);
      const headers = {
        'APCA-API-KEY-ID': apiKey,
        'APCA-API-SECRET-KEY': apiSecret,
      };
      const stocks = symbols.filter((s) => marketData.getSpec(s)?.category === 'Stocks');
      const cryptos = symbols
        .filter((s) => marketData.getSpec(s)?.category === 'Crypto')
        .map((s) => toAlpacaSymbol(s));

      const tasks: Promise<void>[] = [];
      if (stocks.length > 0) {
        tasks.push(
          (async () => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 2500);
            const res = await fetch(
              `https://data.alpaca.markets/v2/stocks/quotes/latest?symbols=${encodeURIComponent(
                stocks.join(',')
              )}&feed=iex`,
              { signal: controller.signal, headers }
            );
            clearTimeout(timer);
            if (!res.ok) return;
            const json = (await res.json()) as { quotes?: Record<string, any> };
            for (const [sym, q] of Object.entries(json.quotes ?? {})) {
              const bid = Number(q?.bp ?? q?.ap);
              const ask = Number(q?.ap);
              if (Number.isFinite(bid) && bid > 0) {
                marketData.updateExternalQuote(
                  sym,
                  bid,
                  Number.isFinite(ask) && ask > bid ? ask : null,
                  `Alpaca Data v2 (${sym})`
                );
              }
            }
          })()
        );
      }

      if (cryptos.length > 0) {
        tasks.push(
          (async () => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 2500);
            const res = await fetch(
              `https://data.alpaca.markets/v1beta3/crypto/us/latest/quotes?symbols=${encodeURIComponent(
                cryptos.join(',')
              )}`,
              { signal: controller.signal, headers }
            );
            clearTimeout(timer);
            if (!res.ok) return;
            const json = (await res.json()) as { quotes?: Record<string, any> };
            for (const [aSym, q] of Object.entries(json.quotes ?? {})) {
              const canon = fromAlpacaSymbol(aSym);
              const bid = Number(q?.bp ?? q?.ap);
              const ask = Number(q?.ap);
              if (Number.isFinite(bid) && bid > 0) {
                marketData.updateExternalQuote(
                  canon,
                  bid,
                  Number.isFinite(ask) && ask > bid ? ask : null,
                  `Alpaca Crypto v1beta3 (${aSym})`
                );
              }
            }
          })()
        );
      }

      await Promise.allSettled(tasks);
    } catch {
      // Non-fatal fallback
    }
  }
}
