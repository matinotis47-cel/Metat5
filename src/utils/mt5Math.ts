import type { LiveQuoteClient, PositionClient, SymbolSpecClient } from '../types/mt5';

export function getVolumePrecision(step = 0.01): number {
  if (!Number.isFinite(step) || step <= 0) return 2;
  const s = step.toString();
  if (s.includes('e-')) {
    const exp = parseInt(s.split('e-')[1], 10);
    return Number.isFinite(exp) ? Math.min(6, Math.max(0, exp)) : 2;
  }
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : Math.min(6, s.length - dot - 1);
}

export function clampLotSize(
  rawVolume: number,
  spec?: Pick<SymbolSpecClient, 'minVolume' | 'maxVolume' | 'volumeStep'>
): number {
  const min = spec?.minVolume && spec.minVolume > 0 ? spec.minVolume : 0.01;
  const max = spec?.maxVolume && spec.maxVolume >= min ? spec.maxVolume : 100;
  const step = spec?.volumeStep && spec.volumeStep > 0 ? spec.volumeStep : 0.01;
  const precision = getVolumePrecision(step);
  const safeRaw = Number.isFinite(rawVolume) ? rawVolume : min;
  const clamped = Math.max(min, Math.min(max, safeRaw));
  const steps = Math.round((clamped - min) / step);
  const snapped = min + steps * step;
  return Number(Math.max(min, Math.min(max, snapped)).toFixed(precision));
}

export function calculateFloatingProfitUsd(params: {
  side: 'buy' | 'sell';
  volume: number;
  openPrice: number;
  currentPrice: number;
  spec?: Pick<SymbolSpecClient, 'contractSize' | 'quoteCurrency'>;
  quotes?: Record<string, Pick<LiveQuoteClient, 'bid' | 'ask'>>;
}): number {
  const { side, volume, openPrice, currentPrice, spec, quotes } = params;
  if (!spec || !Number.isFinite(currentPrice) || !Number.isFinite(openPrice)) return 0;

  const priceDiff = side === 'buy' ? currentPrice - openPrice : openPrice - currentPrice;
  const rawProfitInQuote = priceDiff * volume * spec.contractSize;
  const quoteCurrency = spec.quoteCurrency?.toUpperCase() || 'USD';

  if (quoteCurrency === 'USD') {
    return Number(rawProfitInQuote.toFixed(2));
  }
  if (quoteCurrency === 'JPY') {
    const usdjpy = quotes?.['USDJPY']?.bid || 150;
    return Number((rawProfitInQuote / usdjpy).toFixed(2));
  }
  if (quoteCurrency === 'GBP') {
    const gbpusd = quotes?.['GBPUSD']?.bid || 1.27;
    return Number((rawProfitInQuote * gbpusd).toFixed(2));
  }
  if (quoteCurrency === 'CHF') {
    const usdchf = quotes?.['USDCHF']?.bid || 0.88;
    return Number((rawProfitInQuote / usdchf).toFixed(2));
  }
  if (quoteCurrency === 'EUR') {
    const eurusd = quotes?.['EURUSD']?.bid || 1.08;
    return Number((rawProfitInQuote * eurusd).toFixed(2));
  }
  if (quoteCurrency === 'CAD') {
    const usdcad = quotes?.['USDCAD']?.bid || 1.38;
    return Number((rawProfitInQuote / usdcad).toFixed(2));
  }
  if (quoteCurrency === 'AUD') {
    const audusd = quotes?.['AUDUSD']?.bid || 0.65;
    return Number((rawProfitInQuote * audusd).toFixed(2));
  }
  if (quoteCurrency === 'NZD') {
    const nzdusd = quotes?.['NZDUSD']?.bid || 0.6;
    return Number((rawProfitInQuote * nzdusd).toFixed(2));
  }

  return Number(rawProfitInQuote.toFixed(2));
}

export function calculateEstimatedMarginUsd(params: {
  volume: number;
  price: number;
  leverage: number;
  spec?: Pick<SymbolSpecClient, 'contractSize' | 'baseCurrency'>;
  quotes?: Record<string, Pick<LiveQuoteClient, 'bid' | 'ask'>>;
}): number {
  const { volume, price, leverage, spec, quotes } = params;
  if (!spec || !Number.isFinite(volume) || !Number.isFinite(price)) return 0;
  const safeLeverage = Math.max(1, leverage);
  const base = spec.baseCurrency?.toUpperCase() || 'USD';

  let notionalUsd = volume * spec.contractSize * price;
  if (base === 'EUR') {
    notionalUsd = volume * spec.contractSize * (quotes?.['EURUSD']?.bid || 1.08);
  } else if (base === 'GBP') {
    notionalUsd = volume * spec.contractSize * (quotes?.['GBPUSD']?.bid || 1.27);
  } else if (base === 'AUD') {
    notionalUsd = volume * spec.contractSize * (quotes?.['AUDUSD']?.bid || 0.65);
  } else if (base === 'NZD') {
    notionalUsd = volume * spec.contractSize * (quotes?.['NZDUSD']?.bid || 0.6);
  } else if (base === 'USD') {
    notionalUsd = volume * spec.contractSize;
  }

  return Number((notionalUsd / safeLeverage).toFixed(2));
}

export function calculateAccountLiveMetrics(params: {
  balance: number;
  credit: number;
  margin: number;
  authoritativeEquity?: number;
  authoritativeFreeMargin?: number;
  authoritativeMarginLevel?: number;
  useAuthoritativeWhenFlat?: boolean;
  positions: PositionClient[];
  quotes: Record<string, Pick<LiveQuoteClient, 'bid' | 'ask'>>;
  specs: Record<string, SymbolSpecClient>;
}): {
  livePositions: PositionClient[];
  totalFloating: number;
  equity: number;
  freeMargin: number;
  marginLevel: number;
} {
  const {
    balance,
    credit,
    margin,
    authoritativeEquity,
    authoritativeFreeMargin,
    authoritativeMarginLevel,
    useAuthoritativeWhenFlat,
    positions,
    quotes,
    specs,
  } = params;

  const livePositions = positions.map((p) => {
    const q = quotes[p.symbol];
    const spec = specs[p.symbol];
    if (!q || !spec) return p;
    const currentPrice = p.side === 'buy' ? q.bid : q.ask;
    if (!Number.isFinite(currentPrice) || currentPrice <= 0) return p;
    const profit = calculateFloatingProfitUsd({
      side: p.side,
      volume: p.volume,
      openPrice: p.openPrice,
      currentPrice,
      spec,
      quotes,
    });
    return { ...p, currentPrice, profit };
  });

  const totalFloating = Number(
    livePositions.reduce((sum, p) => sum + p.profit + p.swap + p.commission, 0).toFixed(2)
  );

  const flatAuthoritative = Boolean(useAuthoritativeWhenFlat && livePositions.length === 0);
  const equity =
    flatAuthoritative && authoritativeEquity !== undefined
      ? Number(authoritativeEquity.toFixed(2))
      : Number((balance + credit + totalFloating).toFixed(2));
  const freeMargin =
    flatAuthoritative && authoritativeFreeMargin !== undefined
      ? Number(authoritativeFreeMargin.toFixed(2))
      : Number((equity - margin).toFixed(2));
  const marginLevel =
    flatAuthoritative && authoritativeMarginLevel !== undefined
      ? Number(authoritativeMarginLevel.toFixed(2))
      : margin > 0
        ? Number(((equity / margin) * 100).toFixed(2))
        : 0;

  return { livePositions, totalFloating, equity, freeMargin, marginLevel };
}
