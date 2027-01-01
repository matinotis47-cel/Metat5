import { Router } from 'express';
import { getBrokerAdapter } from '../brokers/registry.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { instrumentCatalog } from '../services/instrumentCatalog.ts';
import { marketData } from '../services/marketData.ts';
import { AccountOwnershipMismatchError, store } from '../services/store.ts';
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
    const existsGlobal = await store.getAccountById(accountIdParam);
    if (existsGlobal && existsGlobal.userId !== userId) {
      throw new AccountOwnershipMismatchError(
        'Requested account does not belong to the authenticated user.'
      );
    }
    return undefined;
  }
  return accounts.find((a) => a.isSelected && a.isActive) ?? accounts.find((a) => a.isActive);
}

marketRouter.get('/instruments', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const force = String(req.query.refresh || '').toLowerCase() === 'true';
  const catalog = await instrumentCatalog.getCatalog(force);
  res.json(catalog);
});

marketRouter.get('/specs', requireAuth, async (_req, res) => {
  const catalog = await instrumentCatalog.getCatalog();
  const baseSpecs = marketData.getAllSpecs();
  const enriched = baseSpecs.map((spec) => {
    const entry = catalog.entries.length > 0 ? instrumentCatalog.lookupEntry(spec.symbol, spec) : null;
    if (!entry) {
      return {
        ...spec,
        brokerCatalogStatus: catalog.status,
        brokerOffered: catalog.entries.length > 0 ? false : undefined,
        brokerTradable: catalog.entries.length > 0 ? false : undefined,
        brokerSymbol: undefined,
      };
    }
    return {
      ...spec,
      digits: entry.digits ?? spec.digits,
      contractSize: entry.contractSize ?? spec.contractSize,
      minVolume: entry.minVolume ?? spec.minVolume,
      maxVolume: entry.maxVolume ?? spec.maxVolume,
      volumeStep: entry.volumeStep ?? spec.volumeStep,
      pipSize: entry.pipSize ?? spec.pipSize,
      tickSize: entry.tickSize ?? spec.tickSize,
      brokerCatalogStatus: catalog.status,
      brokerOffered: entry.offered,
      brokerTradable: entry.tradable,
      brokerSymbol: entry.brokerSymbol,
    };
  });
  res.setHeader('Cache-Control', 'private, max-age=30');
  res.json({ specs: enriched, brokerCatalogStatus: catalog.status, brokerCatalogFetchedAt: catalog.fetchedAt });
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

  let account: TradingAccountRecord | undefined;
  try {
    account = req.auth?.sub ? await resolveUserBrokerAccount(req.auth.sub, accountIdParam) : undefined;
  } catch (err: any) {
    if (err instanceof AccountOwnershipMismatchError || err?.code === 'ACCOUNT_OWNERSHIP_MISMATCH') {
      res.status(403).json({
        error: err?.message || 'Account ownership mismatch.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
      return;
    }
    throw err;
  }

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

    let account: TradingAccountRecord | undefined;
    try {
      account = req.auth?.sub ? await resolveUserBrokerAccount(req.auth.sub, accountIdParam) : undefined;
    } catch (err: any) {
      if (err instanceof AccountOwnershipMismatchError || err?.code === 'ACCOUNT_OWNERSHIP_MISMATCH') {
        res.status(403).json({
          error: err?.message || 'Account ownership mismatch.',
          code: 'ACCOUNT_OWNERSHIP_MISMATCH',
        });
        return;
      }
      throw err;
    }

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
