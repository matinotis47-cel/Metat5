import { Router } from 'express';
import { getBrokerAdapter } from '../brokers/registry.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { marketData } from '../services/marketData.ts';
import { store } from '../services/store.ts';
import type { TradingAccountRecord } from '../../db/schema.ts';

export const marketRouter = Router();

async function resolveUserBrokerAccount(
  userId: string,
  accountIdParam?: string
): Promise<TradingAccountRecord | undefined> {
  const accounts = await store.listAccountsByUser(userId);
  if (accountIdParam) {
    const match = accounts.find((a) => a.id === accountIdParam && a.isActive);
    if (match) return match;
  }
  return accounts.find((a) => a.isSelected && a.isActive) ?? accounts.find((a) => a.isActive);
}

marketRouter.get('/specs', requireAuth, (_req, res) => {
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.json({ specs: marketData.getAllSpecs() });
});

marketRouter.get('/deriv-status', requireAuth, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(marketData.getDerivStatus());
});

marketRouter.get('/active-symbols', requireAuth, (_req, res) => {
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.json({ symbols: marketData.getDerivActiveSymbols() });
});

marketRouter.get('/quotes', requireAuth, async (req: AuthenticatedRequest, res) => {
  const symbolsParam = typeof req.query.symbols === 'string' ? req.query.symbols : '';
  const symbols = symbolsParam
    ? symbolsParam
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;
  const accountIdParam = typeof req.query.accountId === 'string' ? req.query.accountId : undefined;

  const account = req.auth?.sub ? await resolveUserBrokerAccount(req.auth.sub, accountIdParam) : undefined;
  const targetSymbols =
    symbols && symbols.length > 0
      ? symbols
      : marketData.getAllSpecs().map((s) => s.symbol);

  const tasks: Promise<unknown>[] = [marketData.ensureFreshQuotes()];
  if (
    account &&
    account.connectionStatus === 'connected' &&
    (account.adapterType === 'metaapi' ||
      account.adapterType === 'oanda' ||
      account.adapterType === 'alpaca')
  ) {
    const adapter = getBrokerAdapter(account.adapterType) as {
      getBrokerQuotes?: (acc: TradingAccountRecord, syms: string[]) => Promise<void>;
    };
    if (typeof adapter.getBrokerQuotes === 'function') {
      tasks.push(
        Promise.race([
          adapter.getBrokerQuotes(account, targetSymbols),
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ])
      );
    }
  }

  await Promise.allSettled(tasks);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ quotes: marketData.getQuotes(symbols) });
});

marketRouter.get('/candles', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : 'EURUSD';
    const timeframe = (typeof req.query.timeframe === 'string' ? req.query.timeframe : 'H1').toUpperCase();
    const count = Math.min(300, Math.max(20, Number(req.query.count) || 150));
    const accountIdParam = typeof req.query.accountId === 'string' ? req.query.accountId : undefined;

    const spec = marketData.getSpec(symbol);
    if (!spec) {
      res.status(400).json({ error: `Unsupported symbol: ${symbol}` });
      return;
    }

    const account = req.auth?.sub ? await resolveUserBrokerAccount(req.auth.sub, accountIdParam) : undefined;
    if (
      account &&
      account.connectionStatus === 'connected' &&
      (account.adapterType === 'metaapi' ||
        account.adapterType === 'oanda' ||
        account.adapterType === 'alpaca')
    ) {
      const adapter = getBrokerAdapter(account.adapterType) as {
        getHistoricalCandles?: (
          acc: TradingAccountRecord,
          canon: string,
          tf: string,
          cnt: number
        ) => Promise<{ candles: any[]; source: string } | null>;
      };
      if (typeof adapter.getHistoricalCandles === 'function') {
        const brokerResult = await adapter.getHistoricalCandles(account, spec.symbol, timeframe, count);
        if (brokerResult && brokerResult.candles.length > 0) {
          res.setHeader('Cache-Control', 'private, max-age=3');
          res.json({
            symbol: spec.symbol,
            timeframe,
            candles: brokerResult.candles,
            source: brokerResult.source,
            brokerMatched: true,
          });
          return;
        }
      }
    }

    const result = await marketData.getCandles(spec.symbol, timeframe, count);
    res.setHeader('Cache-Control', 'private, max-age=3');
    res.json({
      symbol: spec.symbol,
      timeframe,
      ...result,
      marketClosed: marketData.isDerivMarketClosed(spec.symbol),
      brokerMatched: false,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to load candles' });
  }
});
