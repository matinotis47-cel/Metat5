import type {
  BuiltInStrategyEngine,
  EaAssignmentRecord,
  EaStrategyRecord,
  PerUserStrategyMetric,
  RegimePerformanceMetrics,
  StrategyAlertRecord,
  StrategyClassification,
  StrategyEvaluationRecord,
  StrategyScreeningChecks,
  TradingAccountRecord,
  TradingHistoryRecord,
  UserRecord,
} from '../../db/schema.ts';
import { wsHub } from '../ws/socketServer.ts';
import { marketData, type CandleBar } from './marketData.ts';
import { store } from './store.ts';
import { computeEmaSeries, evaluateStrategySignal } from './strategyEngine.ts';

export const MANDATORY_MIN_BACKTEST_TRADES = 200;
export const MANDATORY_MIN_PROFIT_FACTOR = 1.3;
export const MANDATORY_MAX_DRAWDOWN_PCT = 15.0;
export const MANDATORY_DEMO_HOURS = 48; // Exactly 48 consecutive hours (2 days) forward demo
export const MANDATORY_MIN_DEMO_DAYS = 2; // 48 hours = 2 days
export const MANDATORY_MIN_DEMO_TRADES = 10;

export const STRATEGY_DISCLAIMER =
  'Historical backtests, out-of-sample simulations, and forward demo results do not guarantee future performance or profits.';

export interface SimulatedTrade {
  symbol: string;
  side: 'buy' | 'sell';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  lotSize: number;
  grossProfitUsd: number;
  costUsd: number;
  netProfitUsd: number;
  regime: 'trending' | 'ranging' | 'volatile';
  exitReason: 'tp' | 'sl' | 'signal' | 'end';
}

export interface TradeSetSummary {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  grossProfit: number;
  grossLoss: number;
  netProfit: number;
  profitFactor: number;
  expectancy: number;
  maxDrawdownPct: number;
  avgTradesPerWeek: number;
  consistencyScore: number;
}

export interface StrategyRankingEntry {
  rank: number;
  strategy: EaStrategyRecord;
  evaluation: StrategyEvaluationRecord | null;
  classification: StrategyClassification;
  liveApproved: boolean;
  canAssignToReal: boolean;
  compositeScore: number;
  unacknowledgedAlerts: number;
}

const DEFAULT_EVAL_SYMBOLS = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'];

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function round4(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(4));
}

function calculateUsdDelta(
  symbol: string,
  priceDelta: number,
  exitPrice: number,
  lotSize: number,
  contractSize: number
): number {
  const sym = symbol.toUpperCase();
  const units = contractSize * lotSize;
  if (sym.endsWith('USD') || sym === 'XAUUSD' || sym === 'XAGUSD' || sym.startsWith('US') === false && contractSize <= 10) {
    return priceDelta * units;
  }
  if (sym.startsWith('USD') && exitPrice > 0) {
    return (priceDelta * units) / exitPrice;
  }
  if (sym.endsWith('JPY') && exitPrice > 0) {
    // Approximate JPY -> USD conversion for cross-JPY pairs using typical 150 rate if quote is JPY
    return (priceDelta * units) / 150;
  }
  return priceDelta * units;
}

function computeTrueRangeAtr(bars: CandleBar[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length <= period) return out;
  const trs: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close)
    );
    trs.push(tr);
  }
  let sum = 0;
  for (let i = 0; i < period; i++) sum += trs[i];
  let atr = sum / period;
  out[period - 1] = atr;
  for (let i = period; i < bars.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

function classifyRegimeSeries(bars: CandleBar[]): Array<'trending' | 'ranging' | 'volatile'> {
  const closes = bars.map((b) => b.close);
  const ema20 = computeEmaSeries(closes, 20);
  const ema50 = computeEmaSeries(closes, 50);
  const atr14 = computeTrueRangeAtr(bars, 14);
  const atr50 = computeTrueRangeAtr(bars, 50);

  return bars.map((_b, idx) => {
    const a14 = atr14[idx];
    const a50 = atr50[idx];
    const e20 = ema20[idx];
    const e50 = ema50[idx];
    if (a14 && a50 && a14 > a50 * 1.38) {
      return 'volatile';
    }
    if (e20 !== null && e50 !== null && a14 && a14 > 0 && Math.abs(e20 - e50) / a14 >= 0.75) {
      return 'trending';
    }
    return 'ranging';
  });
}

export function summarizeTradeReturns(
  profits: number[],
  timestampsSec: number[],
  initialCapital = 10_000
): TradeSetSummary {
  if (profits.length === 0) {
    return {
      trades: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      grossProfit: 0,
      grossLoss: 0,
      netProfit: 0,
      profitFactor: 0,
      expectancy: 0,
      maxDrawdownPct: 0,
      avgTradesPerWeek: 0,
      consistencyScore: 0,
    };
  }

  let wins = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDdPct = 0;
  const equityCurve: number[] = [initialCapital];

  for (const pnl of profits) {
    if (pnl > 0) {
      wins += 1;
      grossProfit += pnl;
    } else if (pnl < 0) {
      losses += 1;
      grossLoss += Math.abs(pnl);
    }
    equity += pnl;
    equityCurve.push(equity);
    if (equity > peakEquity) peakEquity = equity;
    if (peakEquity > 0) {
      const ddPct = ((peakEquity - equity) / peakEquity) * 100;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
    }
  }

  const netProfit = grossProfit - grossLoss;
  const profitFactor =
    grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 5.0 : 0;
  const expectancy = netProfit / profits.length;
  const winRate = (wins / profits.length) * 100;

  let avgTradesPerWeek = 0;
  if (timestampsSec.length >= 2) {
    const minT = Math.min(...timestampsSec);
    const maxT = Math.max(...timestampsSec);
    const weeks = Math.max(1 / 7, (maxT - minT) / (7 * 86400));
    avgTradesPerWeek = profits.length / weeks;
  }

  // Consistency score: split trades into up to 4 chronological quartiles + equity curve slope R^2
  const buckets = Math.min(4, profits.length);
  const bucketSize = Math.floor(profits.length / buckets);
  let profitableBuckets = 0;
  if (bucketSize > 0) {
    for (let b = 0; b < buckets; b++) {
      const start = b * bucketSize;
      const end = b === buckets - 1 ? profits.length : start + bucketSize;
      const sum = profits.slice(start, end).reduce((acc, v) => acc + v, 0);
      if (sum > 0) profitableBuckets += 1;
    }
  }
  const bucketConsistency = buckets > 0 ? (profitableBuckets / buckets) * 100 : 0;

  // R^2 linearity of equity curve (rewards steady returns, penalizes erratic spikes)
  let r2 = 0;
  if (equityCurve.length >= 4 && netProfit > 0) {
    const n = equityCurve.length;
    const meanX = (n - 1) / 2;
    const meanY = equityCurve.reduce((a, b) => a + b, 0) / n;
    let ssTot = 0;
    let ssXy = 0;
    let ssXx = 0;
    for (let i = 0; i < n; i++) {
      ssXy += (i - meanX) * (equityCurve[i] - meanY);
      ssXx += (i - meanX) * (i - meanX);
      ssTot += (equityCurve[i] - meanY) * (equityCurve[i] - meanY);
    }
    const slope = ssXx > 0 ? ssXy / ssXx : 0;
    if (slope > 0 && ssTot > 0) {
      let ssRes = 0;
      const intercept = meanY - slope * meanX;
      for (let i = 0; i < n; i++) {
        const pred = intercept + slope * i;
        ssRes += (equityCurve[i] - pred) * (equityCurve[i] - pred);
      }
      r2 = Math.max(0, Math.min(1, 1 - ssRes / ssTot)) * 100;
    }
  }

  const consistencyScore = round2(bucketConsistency * 0.6 + r2 * 0.4);

  return {
    trades: profits.length,
    wins,
    losses,
    winRate: round2(winRate),
    grossProfit: round2(grossProfit),
    grossLoss: round2(grossLoss),
    netProfit: round2(netProfit),
    profitFactor: round4(Math.min(99, profitFactor)),
    expectancy: round4(expectancy),
    maxDrawdownPct: round2(Math.min(100, maxDdPct)),
    avgTradesPerWeek: round2(avgTradesPerWeek),
    consistencyScore,
  };
}

/**
 * Simulates realistic execution over a single symbol's OHLC candle series with spread, commission & slippage.
 * Zero lookahead: signals are computed strictly on completed bars [0..i] and executed on bar i+1 open.
 */
export function simulateStrategyOnCandles(params: {
  symbol: string;
  baseEngine: BuiltInStrategyEngine;
  bars: CandleBar[];
  strategyParameters?: Record<string, unknown>;
  riskDefaults?: Record<string, unknown>;
  spreadPoints?: number;
  commissionPerLotUsd?: number;
  slippagePoints?: number;
  startIndex?: number;
  endIndex?: number;
}): SimulatedTrade[] {
  const {
    symbol,
    baseEngine,
    bars,
    strategyParameters = {},
    riskDefaults = {},
    commissionPerLotUsd = 7.0,
    slippagePoints = 3.0,
  } = params;

  if (baseEngine === 'NONE' || bars.length < 30) return [];

  const spec = marketData.getSpec(symbol) ?? {
    tickSize: symbol.includes('JPY') ? 0.001 : symbol.includes('XAU') ? 0.01 : 0.00001,
    contractSize: symbol.includes('XAU') ? 100 : symbol.includes('BTC') || symbol.includes('ETH') ? 1 : 100_000,
    spreadPoints: 15,
    minVolume: 0.01,
    maxVolume: 50,
  };

  const merged = { ...strategyParameters, ...riskDefaults };
  const lotSize = Math.max(
    spec.minVolume,
    Math.min(spec.maxVolume, Number(merged.fixedLotSize ?? merged.lotSize ?? 0.05))
  );
  const slPoints = Math.max(20, Number(merged.stopLossPoints ?? 150));
  const tpPoints = Math.max(30, Number(merged.takeProfitPoints ?? 300));
  const trailingPoints = Math.max(0, Number(merged.trailingStopPoints ?? 0));
  const effectiveSpreadPts = params.spreadPoints ?? spec.spreadPoints ?? 15;

  const slDist = slPoints * spec.tickSize;
  const tpDist = tpPoints * spec.tickSize;
  const trailDist = trailingPoints * spec.tickSize;
  const spreadPriceCost = effectiveSpreadPts * spec.tickSize;
  const slippagePriceCost = slippagePoints * 2 * spec.tickSize; // entry + exit slippage
  const roundTripCommission = commissionPerLotUsd * lotSize;

  const regimes = classifyRegimeSeries(bars);
  const firstEvalIdx = Math.max(26, params.startIndex ?? 26);
  const lastEvalIdx = Math.min(bars.length - 2, params.endIndex ?? bars.length - 2);
  if (firstEvalIdx >= lastEvalIdx) return [];

  const trades: SimulatedTrade[] = [];
  let openTrade: {
    side: 'buy' | 'sell';
    entryTime: number;
    entryPrice: number;
    sl: number;
    tp: number;
    regime: 'trending' | 'ranging' | 'volatile';
  } | null = null;

  for (let i = firstEvalIdx; i <= lastEvalIdx; i++) {
    const execBar = bars[i + 1];

    // 1. Check SL/TP intrabar on execBar for active trade (conservative: SL checked before TP)
    if (openTrade) {
      let exitPrice: number | null = null;
      let exitReason: 'tp' | 'sl' | 'signal' | 'end' = 'sl';

      if (openTrade.side === 'buy') {
        if (execBar.low <= openTrade.sl) {
          exitPrice = openTrade.sl;
          exitReason = 'sl';
        } else if (execBar.high >= openTrade.tp) {
          exitPrice = openTrade.tp;
          exitReason = 'tp';
        } else if (trailDist > 0 && execBar.close - openTrade.entryPrice > trailDist) {
          const candidateSl = execBar.close - trailDist;
          if (candidateSl > openTrade.sl) openTrade.sl = candidateSl;
        }
      } else {
        if (execBar.high >= openTrade.sl) {
          exitPrice = openTrade.sl;
          exitReason = 'sl';
        } else if (execBar.low <= openTrade.tp) {
          exitPrice = openTrade.tp;
          exitReason = 'tp';
        } else if (trailDist > 0 && openTrade.entryPrice - execBar.close > trailDist) {
          const candidateSl = execBar.close + trailDist;
          if (candidateSl < openTrade.sl) openTrade.sl = candidateSl;
        }
      }

      if (exitPrice !== null) {
        const rawDelta =
          openTrade.side === 'buy'
            ? exitPrice - openTrade.entryPrice
            : openTrade.entryPrice - exitPrice;
        const grossProfitUsd = calculateUsdDelta(
          symbol,
          rawDelta,
          exitPrice,
          lotSize,
          spec.contractSize
        );
        const frictionUsd = Math.abs(
          calculateUsdDelta(
            symbol,
            spreadPriceCost + slippagePriceCost,
            exitPrice,
            lotSize,
            spec.contractSize
          )
        );
        const costUsd = frictionUsd + roundTripCommission;
        trades.push({
          symbol,
          side: openTrade.side,
          entryTime: openTrade.entryTime,
          exitTime: execBar.time,
          entryPrice: openTrade.entryPrice,
          exitPrice,
          lotSize,
          grossProfitUsd: round2(grossProfitUsd),
          costUsd: round2(costUsd),
          netProfitUsd: round2(grossProfitUsd - costUsd),
          regime: openTrade.regime,
          exitReason,
        });
        openTrade = null;
      }
    }

    // 2. Evaluate signal strictly on completed bars[0..i]
    const sig = evaluateStrategySignal({
      baseEngine,
      bars: bars.slice(0, i + 1),
      parameters: merged,
      useLatestBar: true,
    });

    if (sig.side) {
      if (openTrade && openTrade.side !== sig.side) {
        // Opposite signal exit at next bar open
        const exitPrice = execBar.open;
        const rawDelta =
          openTrade.side === 'buy'
            ? exitPrice - openTrade.entryPrice
            : openTrade.entryPrice - exitPrice;
        const grossProfitUsd = calculateUsdDelta(
          symbol,
          rawDelta,
          exitPrice,
          lotSize,
          spec.contractSize
        );
        const frictionUsd = Math.abs(
          calculateUsdDelta(
            symbol,
            spreadPriceCost + slippagePriceCost,
            exitPrice,
            lotSize,
            spec.contractSize
          )
        );
        const costUsd = frictionUsd + roundTripCommission;
        trades.push({
          symbol,
          side: openTrade.side,
          entryTime: openTrade.entryTime,
          exitTime: execBar.time,
          entryPrice: openTrade.entryPrice,
          exitPrice,
          lotSize,
          grossProfitUsd: round2(grossProfitUsd),
          costUsd: round2(costUsd),
          netProfitUsd: round2(grossProfitUsd - costUsd),
          regime: openTrade.regime,
          exitReason: 'signal',
        });
        openTrade = null;
      }

      if (!openTrade) {
        const entryPrice = execBar.open;
        openTrade = {
          side: sig.side,
          entryTime: execBar.time,
          entryPrice,
          sl: sig.side === 'buy' ? entryPrice - slDist : entryPrice + slDist,
          tp: sig.side === 'buy' ? entryPrice + tpDist : entryPrice - tpDist,
          regime: regimes[i] ?? 'ranging',
        };
      }
    }
  }

  // Close residual trade at end of window so no open position hangs uncounted
  if (openTrade) {
    const finalBar = bars[lastEvalIdx + 1] ?? bars[bars.length - 1];
    const exitPrice = finalBar.close;
    const rawDelta =
      openTrade.side === 'buy'
        ? exitPrice - openTrade.entryPrice
        : openTrade.entryPrice - exitPrice;
    const grossProfitUsd = calculateUsdDelta(
      symbol,
      rawDelta,
      exitPrice,
      lotSize,
      spec.contractSize
    );
    const frictionUsd = Math.abs(
      calculateUsdDelta(
        symbol,
        spreadPriceCost + slippagePriceCost,
        exitPrice,
        lotSize,
        spec.contractSize
      )
    );
    const costUsd = frictionUsd + roundTripCommission;
    trades.push({
      symbol,
      side: openTrade.side,
      entryTime: openTrade.entryTime,
      exitTime: finalBar.time,
      entryPrice: openTrade.entryPrice,
      exitPrice,
      lotSize,
      grossProfitUsd: round2(grossProfitUsd),
      costUsd: round2(costUsd),
      netProfitUsd: round2(grossProfitUsd - costUsd),
      regime: openTrade.regime,
      exitReason: 'end',
    });
  }

  return trades;
}

function summarizeRegimeBreakdown(trades: SimulatedTrade[]): StrategyEvaluationRecord['regimeBreakdown'] {
  const buildRegime = (regime: 'trending' | 'ranging' | 'volatile'): RegimePerformanceMetrics => {
    const subset = trades.filter((t) => t.regime === regime);
    const s = summarizeTradeReturns(
      subset.map((t) => t.netProfitUsd),
      subset.map((t) => t.exitTime)
    );
    return {
      regime,
      trades: s.trades,
      winRate: s.winRate,
      profitFactor: s.profitFactor,
      netProfit: s.netProfit,
      expectancy: s.expectancy,
    };
  };
  return {
    trending: buildRegime('trending'),
    ranging: buildRegime('ranging'),
    volatile: buildRegime('volatile'),
  };
}

function extractStrategyCodeFromTrade(
  comment: string | undefined,
  accountId: string,
  accountStrategyMap: Map<string, string>
): string | null {
  const c = (comment || '').trim();
  const autoMatch = c.match(/AUTO:([A-Z0-9_]+)/i);
  if (autoMatch?.[1]) {
    return autoMatch[1].toUpperCase();
  }
  // Never attribute manual terminal orders (no AUTO: or XMT tag) to a strategy
  if (/^XMT/i.test(c)) {
    return accountStrategyMap.get(accountId) ?? null;
  }
  return null;
}

export function aggregateVerifiedAccountTrades(params: {
  strategyCode: string;
  accounts: TradingAccountRecord[];
  users: UserRecord[];
  assignments: EaAssignmentRecord[];
  history: TradingHistoryRecord[];
  demoTimerResetAt?: string | null;
  marketDataValid?: boolean;
  nowMs?: number;
}): {
  demo: TradeSetSummary & {
    startAt: string | null;
    daysCompleted: number;
    hoursCompleted: number;
    requiredHours: number;
    remainingHours: number;
    timerValid: boolean;
    timerInvalidated: boolean;
    resetReason: string | null;
    executionSources: string[];
  };
  live: TradeSetSummary;
  perUserMetrics: PerUserStrategyMetric[];
  deterioration: {
    breached: boolean;
    severity: 'warn' | 'critical';
    alertType: 'drawdown_breach' | 'negative_expectancy' | 'deterioration' | null;
    reasons: string[];
  };
} {
  const { strategyCode, accounts, users, assignments, history } = params;
  const nowMs = params.nowMs ?? Date.now();
  const targetCode = strategyCode.toUpperCase();
  const resetCutoffMs = params.demoTimerResetAt ? new Date(params.demoTimerResetAt).getTime() : NaN;
  const hasValidResetCutoff = Number.isFinite(resetCutoffMs);

  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const userMap = new Map(users.map((u) => [u.id, u]));
  const assignStrategyByAccount = new Map<string, string>();
  const executionSources = new Set<string>();
  const invalidationReasons: string[] = [];

  let earliestDemoAssignmentMs: number | null = null;
  let hadAnyDemoEvidence = false;

  for (const a of assignments) {
    assignStrategyByAccount.set(a.brokerAccountId, a.selectedStrategy.toUpperCase());
    const acc = accMap.get(a.brokerAccountId);
    if (acc?.actualAccountType === 'demo' && a.selectedStrategy.toUpperCase() === targetCode) {
      hadAnyDemoEvidence = true;
      if (a.activationStatus === 'active') {
        if (acc.connectionStatus === 'error') {
          invalidationReasons.push(
            `Demo broker connection error on account ${acc.accountNumber}; 48-hour demo testing timer reset.`
          );
        }
        if (acc.adapterType === 'metaapi' && !acc.externalAccountRef) {
          invalidationReasons.push(
            `Incomplete MetaApi account link on demo account ${acc.accountNumber}; 48-hour demo testing timer reset.`
          );
        }
      }
      if (acc.adapterType === 'metaapi') {
        executionSources.add('MetaApi Cloud');
      } else if (a.executionEngine === 'WINDOWS_VPS') {
        executionSources.add('MT4/MT5 Terminal Execution');
      } else {
        executionSources.add('Verified Demo Broker Feed');
      }

      if (a.activatedAt) {
        const activatedMs = new Date(a.activatedAt).getTime();
        if (Number.isFinite(activatedMs)) {
          const effectiveStartMs = hasValidResetCutoff
            ? Math.max(activatedMs, resetCutoffMs)
            : activatedMs;
          if (
            (!hasValidResetCutoff || a.activationStatus === 'active') &&
            effectiveStartMs <= nowMs &&
            (earliestDemoAssignmentMs === null || effectiveStartMs < earliestDemoAssignmentMs)
          ) {
            earliestDemoAssignmentMs = effectiveStartMs;
          }
        }
      }
    }
  }

  const matchingTrades = history
    .filter((h) => h.entryType === 'out')
    .filter((h) => {
      const code = extractStrategyCodeFromTrade(h.comment, h.accountId, assignStrategyByAccount);
      return code === targetCode;
    })
    .sort((a, b) => a.closedAt.localeCompare(b.closedAt));

  const demoProfits: number[] = [];
  const demoTimes: number[] = [];
  const liveProfits: number[] = [];
  const liveTimes: number[] = [];
  const perAccountBuckets = new Map<
    string,
    { account: TradingAccountRecord; trades: TradingHistoryRecord[] }
  >();

  let earliestDemoTradeMs: number | null = null;
  let corruptedDemoTrades = 0;

  for (const h of matchingTrades) {
    const acc = accMap.get(h.accountId);
    if (!acc) continue;
    const net = h.profit + h.swap + h.commission;
    const closedMs = new Date(h.closedAt).getTime();
    const openMs = new Date(h.openedAt || h.closedAt).getTime();
    const refMs = Number.isFinite(openMs) ? openMs : closedMs;
    const closedSec = Math.floor((Number.isFinite(closedMs) ? closedMs : nowMs) / 1000);

    if (acc.actualAccountType === 'demo') {
      // Ignore demo trades executed before a timer reset
      if (hasValidResetCutoff && Number.isFinite(closedMs) && closedMs < resetCutoffMs) {
        continue;
      }
      hadAnyDemoEvidence = true;

      const recordValid =
        acc.isActive &&
        Number.isFinite(h.dealTicket) &&
        h.dealTicket > 0 &&
        Number.isFinite(h.orderTicket) &&
        h.orderTicket > 0 &&
        Number.isFinite(h.openPrice) &&
        h.openPrice > 0 &&
        Number.isFinite(h.closePrice) &&
        h.closePrice > 0 &&
        Number.isFinite(h.volume) &&
        h.volume > 0 &&
        Number.isFinite(openMs) &&
        Number.isFinite(closedMs) &&
        closedMs >= openMs &&
        Number.isFinite(net);

      if (!recordValid) {
        corruptedDemoTrades += 1;
        continue;
      }

      if (acc.adapterType === 'metaapi') {
        executionSources.add('MetaApi Cloud');
      } else {
        executionSources.add('Verified Demo Broker Feed');
      }

      demoProfits.push(net);
      demoTimes.push(closedSec);
      if (Number.isFinite(refMs) && refMs <= nowMs && (earliestDemoTradeMs === null || refMs < earliestDemoTradeMs)) {
        earliestDemoTradeMs = refMs;
      }
    } else {
      liveProfits.push(net);
      liveTimes.push(closedSec);
    }

    const bucket = perAccountBuckets.get(acc.id);
    if (bucket) {
      bucket.trades.push(h);
    } else {
      perAccountBuckets.set(acc.id, { account: acc, trades: [h] });
    }
  }

  if (corruptedDemoTrades > 0) {
    invalidationReasons.push(
      `${corruptedDemoTrades} incomplete or corrupted demo execution record(s) detected; 48-hour demo testing timer reset.`
    );
  }
  if (params.marketDataValid === false && hadAnyDemoEvidence) {
    invalidationReasons.push(
      'Required market data feed is unavailable or incomplete; 48-hour demo testing timer reset.'
    );
  }

  const demoSummary = summarizeTradeReturns(demoProfits, demoTimes);
  const liveSummary = summarizeTradeReturns(liveProfits, liveTimes);

  const rawStartMs =
    earliestDemoTradeMs !== null && earliestDemoAssignmentMs !== null
      ? Math.min(earliestDemoTradeMs, earliestDemoAssignmentMs)
      : earliestDemoTradeMs ?? earliestDemoAssignmentMs;

  const timerInvalidated = invalidationReasons.length > 0;
  const demoStartMs = timerInvalidated ? null : rawStartMs;
  const demoHoursCompleted =
    demoStartMs !== null ? Math.max(0, round2((nowMs - demoStartMs) / 3_600_000)) : 0;
  const demoDaysCompleted =
    demoStartMs !== null ? Math.max(0, Math.floor(demoHoursCompleted / 24)) : 0;
  const demoRemainingHours = round2(Math.max(0, MANDATORY_DEMO_HOURS - demoHoursCompleted));
  const timerValid = !timerInvalidated && demoStartMs !== null;

  // Per-user isolated performance breakdown
  const perUserMetrics: PerUserStrategyMetric[] = [];
  for (const { account, trades } of perAccountBuckets.values()) {
    const profits = trades.map((t) => t.profit + t.swap + t.commission);
    const times = trades.map((t) => Math.floor(new Date(t.closedAt).getTime() / 1000));
    const s = summarizeTradeReturns(profits, times, Math.max(100, account.balance || 10_000));
    const owner = userMap.get(account.userId);
    perUserMetrics.push({
      userId: account.userId,
      userEmail: owner?.email ?? 'Unknown',
      brokerAccountId: account.id,
      accountNumber: account.accountNumber,
      actualAccountType: account.actualAccountType,
      trades: s.trades,
      winRate: s.winRate,
      netProfit: s.netProfit,
      profitFactor: s.profitFactor,
      expectancy: s.expectancy,
      maxDrawdownPct: s.maxDrawdownPct,
      firstTradeAt: trades[0]?.openedAt ?? trades[0]?.closedAt ?? null,
      lastTradeAt: trades[trades.length - 1]?.closedAt ?? null,
    });
  }

  // Continuous Deterioration Detection on forward demo / live trades
  const reasons: string[] = [];
  let severity: 'warn' | 'critical' = 'warn';
  let alertType: 'drawdown_breach' | 'negative_expectancy' | 'deterioration' | null = null;

  if (liveSummary.trades >= 1 && liveSummary.maxDrawdownPct >= MANDATORY_MAX_DRAWDOWN_PCT) {
    severity = 'critical';
    alertType = 'drawdown_breach';
    reasons.push(
      `Live trading max drawdown (${liveSummary.maxDrawdownPct}%) breached ${MANDATORY_MAX_DRAWDOWN_PCT}% limit.`
    );
  }
  if (demoSummary.trades >= 1 && demoSummary.maxDrawdownPct >= MANDATORY_MAX_DRAWDOWN_PCT) {
    severity = 'critical';
    alertType = alertType ?? 'drawdown_breach';
    reasons.push(
      `Forward demo max drawdown (${demoSummary.maxDrawdownPct}%) breached ${MANDATORY_MAX_DRAWDOWN_PCT}% limit.`
    );
  }

  // Rolling window deterioration check over last 15 verified live/demo trades
  const combinedRecent = [...liveProfits, ...demoProfits];
  const recentWindow = combinedRecent.slice(-15);
  if (recentWindow.length >= 10) {
    const rw = summarizeTradeReturns(recentWindow, []);
    if (rw.expectancy <= 0 || rw.profitFactor < 1.05) {
      severity = liveProfits.length >= 5 ? 'critical' : 'warn';
      alertType = alertType ?? 'negative_expectancy';
      reasons.push(
        `Rolling ${recentWindow.length}-trade performance deteriorated (PF=${rw.profitFactor}, Expectancy=$${rw.expectancy}).`
      );
    }
  }

  return {
    demo: {
      ...demoSummary,
      startAt: demoStartMs !== null ? new Date(demoStartMs).toISOString() : null,
      daysCompleted: demoDaysCompleted,
      hoursCompleted: demoHoursCompleted,
      requiredHours: MANDATORY_DEMO_HOURS,
      remainingHours: demoRemainingHours,
      timerValid,
      timerInvalidated,
      resetReason: timerInvalidated ? invalidationReasons.join(' ') : null,
      executionSources: Array.from(executionSources),
    },
    live: liveSummary,
    perUserMetrics,
    deterioration: {
      breached: reasons.length > 0,
      severity,
      alertType,
      reasons,
    },
  };
}

export function classifyAndScoreEvaluation(params: {
  strategy: EaStrategyRecord;
  inSample: TradeSetSummary;
  outOfSample: TradeSetSummary;
  demo: TradeSetSummary & {
    startAt: string | null;
    daysCompleted: number;
    hoursCompleted: number;
    requiredHours: number;
    remainingHours: number;
    timerValid: boolean;
    timerInvalidated: boolean;
    resetReason: string | null;
    executionSources: string[];
  };
  live: TradeSetSummary;
  regimeBreakdown: StrategyEvaluationRecord['regimeBreakdown'];
  deteriorationBreached: boolean;
  deteriorationReasons: string[];
}): {
  screeningChecks: StrategyScreeningChecks;
  classification: StrategyClassification;
  reasons: string[];
  compositeScore: number;
} {
  const { strategy, inSample, outOfSample, demo, live, regimeBreakdown, deteriorationBreached, deteriorationReasons } =
    params;

  const screeningChecks: StrategyScreeningChecks = {
    minTrades200: inSample.trades >= MANDATORY_MIN_BACKTEST_TRADES,
    profitFactorAbove130: inSample.profitFactor > MANDATORY_MIN_PROFIT_FACTOR,
    maxDrawdownBelow15:
      inSample.trades > 0 &&
      inSample.maxDrawdownPct < MANDATORY_MAX_DRAWDOWN_PCT &&
      (outOfSample.trades === 0 || outOfSample.maxDrawdownPct < MANDATORY_MAX_DRAWDOWN_PCT) &&
      (demo.trades === 0 || demo.maxDrawdownPct < MANDATORY_MAX_DRAWDOWN_PCT) &&
      (live.trades === 0 || live.maxDrawdownPct < MANDATORY_MAX_DRAWDOWN_PCT),
    positiveNetExpectancy: inSample.trades > 0 && inSample.expectancy > 0 && inSample.netProfit > 0,
    positiveOutOfSample:
      outOfSample.trades >= 10 && outOfSample.netProfit > 0 && outOfSample.expectancy > 0,
    forwardDemo48Hours:
      demo.timerValid &&
      !demo.timerInvalidated &&
      demo.hoursCompleted >= MANDATORY_DEMO_HOURS &&
      demo.trades >= MANDATORY_MIN_DEMO_TRADES &&
      demo.netProfit > 0 &&
      demo.expectancy > 0,
    winRateThresholdImposed: false,
  };

  const reasons: string[] = [];
  let classification: StrategyClassification;

  if (strategy.baseEngine === 'NONE') {
    classification = 'INSUFFICIENT_EVIDENCE';
    reasons.push('Monitoring-only strategy (NONE); automated trading disabled.');
  } else if (!strategy.isActive || strategy.classification === 'PAUSED' || deteriorationBreached) {
    classification = 'PAUSED';
    if (!strategy.isActive) {
      reasons.push('Strategy deactivated by administrator.');
    }
    if (deteriorationBreached) {
      reasons.push(...deteriorationReasons);
    } else if (strategy.classification === 'PAUSED') {
      reasons.push(strategy.validationStatusReason || 'Strategy paused pending administrator review.');
    }
  } else if (!screeningChecks.minTrades200) {
    classification = 'INSUFFICIENT_EVIDENCE';
    reasons.push(
      `Historical backtest has ${inSample.trades}/${MANDATORY_MIN_BACKTEST_TRADES} required completed trades.`
    );
    if (demo.timerInvalidated && demo.resetReason) {
      reasons.push(demo.resetReason);
    } else if (demo.hoursCompleted < MANDATORY_DEMO_HOURS) {
      reasons.push(
        `Forward demo testing at ${demo.hoursCompleted.toFixed(1)}h/${MANDATORY_DEMO_HOURS}h (${demo.remainingHours.toFixed(1)}h remaining, ${demo.trades} demo trades).`
      );
    }
  } else if (
    !screeningChecks.profitFactorAbove130 ||
    !screeningChecks.maxDrawdownBelow15 ||
    !screeningChecks.positiveNetExpectancy ||
    !screeningChecks.positiveOutOfSample
  ) {
    classification = 'REJECTED';
    if (!screeningChecks.profitFactorAbove130) {
      reasons.push(
        `Profit factor ${inSample.profitFactor.toFixed(2)} failed mandatory > ${MANDATORY_MIN_PROFIT_FACTOR.toFixed(2)} gate.`
      );
    }
    if (!screeningChecks.maxDrawdownBelow15) {
      reasons.push(
        `Max drawdown (IS ${inSample.maxDrawdownPct}%, OOS ${outOfSample.maxDrawdownPct}%, Demo ${demo.maxDrawdownPct}%) failed < ${MANDATORY_MAX_DRAWDOWN_PCT}% limit.`
      );
    }
    if (!screeningChecks.positiveNetExpectancy) {
      reasons.push(
        `Net expectancy after spread/commission/slippage ($${inSample.expectancy.toFixed(2)}) is not positive.`
      );
    }
    if (!screeningChecks.positiveOutOfSample) {
      reasons.push(
        `Out-of-sample test failed positive net performance (${outOfSample.trades} trades, net $${outOfSample.netProfit.toFixed(2)}).`
      );
    }
  } else if (!screeningChecks.forwardDemo48Hours) {
    classification = 'TESTING';
    reasons.push(
      `Historical backtest & OOS gates passed (${inSample.trades} IS trades, PF=${inSample.profitFactor.toFixed(2)}, OOS=$${outOfSample.netProfit.toFixed(2)}).`
    );
    if (demo.timerInvalidated && demo.resetReason) {
      reasons.push(demo.resetReason);
    }
    reasons.push(
      `Requires ${MANDATORY_DEMO_HOURS} consecutive hours (2 days) & >= ${MANDATORY_MIN_DEMO_TRADES} verified forward demo trades (currently ${demo.hoursCompleted.toFixed(1)}h/${MANDATORY_DEMO_HOURS}h, ${demo.remainingHours.toFixed(1)}h left, ${demo.trades} trades, net $${demo.netProfit.toFixed(2)}).`
    );
  } else {
    classification = 'ELIGIBLE';
    reasons.push(
      `Passed all validation gates: ${inSample.trades} backtest trades, PF=${inSample.profitFactor.toFixed(2)}, MaxDD=${inSample.maxDrawdownPct}%, OOS=$${outOfSample.netProfit.toFixed(2)}, Forward Demo=${demo.hoursCompleted.toFixed(1)}h/${MANDATORY_DEMO_HOURS}h (${demo.trades} trades, $${demo.netProfit.toFixed(2)}).`
    );
  }

  // Multi-factor Composite Ranking Score (0..100). Win rate alone NEVER determines rank!
  const pfScore = Math.min(18, Math.max(0, (inSample.profitFactor - 1.0) * 18));
  const netRatio = inSample.netProfit > 0 ? Math.min(12, (inSample.netProfit / 2500) * 12) : 0;
  const expScore = inSample.expectancy > 0 ? Math.min(10, (inSample.expectancy / 15) * 10) : 0;
  const oosScore =
    outOfSample.netProfit > 0
      ? Math.min(15, 6 + Math.min(9, (outOfSample.profitFactor - 1.0) * 9))
      : 0;
  const ddPenaltyBase = Math.max(inSample.maxDrawdownPct, outOfSample.maxDrawdownPct, demo.maxDrawdownPct);
  const ddScore = Math.max(0, Math.min(18, ((MANDATORY_MAX_DRAWDOWN_PCT - ddPenaltyBase) / MANDATORY_MAX_DRAWDOWN_PCT) * 18));
  const consistencyWeight = (inSample.consistencyScore / 100) * 10;
  const positiveRegimes = [
    regimeBreakdown.trending,
    regimeBreakdown.ranging,
    regimeBreakdown.volatile,
  ].filter((r) => r.trades >= 5 && r.netProfit > 0).length;
  const regimeScore = positiveRegimes * 3; // max 9 pts
  const demoValidationScore = screeningChecks.forwardDemo48Hours
    ? 8
    : demo.trades > 0 && demo.netProfit > 0
      ? 4
      : 0;

  let compositeScore = round2(
    Math.max(
      0,
      Math.min(
        100,
        pfScore + netRatio + expScore + oosScore + ddScore + consistencyWeight + regimeScore + demoValidationScore
      )
    )
  );
  if (classification === 'INSUFFICIENT_EVIDENCE' && inSample.trades === 0) {
    compositeScore = 0;
  } else if (classification === 'REJECTED' || classification === 'PAUSED') {
    compositeScore = round2(Math.min(compositeScore, 45));
  }

  return {
    screeningChecks,
    classification,
    reasons,
    compositeScore,
  };
}

/**
 * Pure deterministic evaluator when caller supplies candle datasets directly (used in tests & backtests).
 */
export function evaluateStrategyFromCandles(params: {
  strategy: EaStrategyRecord;
  candleSets: Array<{ symbol: string; candles: CandleBar[]; source: string }>;
  accounts: TradingAccountRecord[];
  users: UserRecord[];
  assignments: EaAssignmentRecord[];
  history: TradingHistoryRecord[];
  trigger?: StrategyEvaluationRecord['evaluationTrigger'];
  spreadPoints?: number;
  commissionPerLotUsd?: number;
  slippagePoints?: number;
  nowMs?: number;
}): {
  evaluation: Omit<StrategyEvaluationRecord, 'id'>;
  deterioration: ReturnType<typeof aggregateVerifiedAccountTrades>['deterioration'];
} {
  const {
    strategy,
    candleSets,
    accounts,
    users,
    assignments,
    history,
    trigger = 'manual',
    spreadPoints = 15,
    commissionPerLotUsd = 7.0,
    slippagePoints = 3.0,
    nowMs = Date.now(),
  } = params;

  const isTrades: SimulatedTrade[] = [];
  const oosTrades: SimulatedTrade[] = [];
  let totalBars = 0;
  const sources = new Set<string>();
  const symbolsTested: string[] = [];

  for (const ds of candleSets) {
    if (!ds.candles || ds.candles.length < 40) continue;
    symbolsTested.push(ds.symbol);
    totalBars += ds.candles.length;
    sources.add(ds.source);

    const splitIdx = Math.floor(ds.candles.length * 0.7);
    const inSampleBars = ds.candles.slice(0, splitIdx);
    const symSpread = spreadPoints ?? marketData.getSpec(ds.symbol)?.spreadPoints ?? 15;

    const symIsTrades = simulateStrategyOnCandles({
      symbol: ds.symbol,
      baseEngine: strategy.baseEngine,
      bars: inSampleBars,
      strategyParameters: strategy.parameters,
      riskDefaults: strategy.riskDefaults,
      spreadPoints: symSpread,
      commissionPerLotUsd,
      slippagePoints,
    });
    isTrades.push(...symIsTrades);

    // OOS uses full series for warmup but strictly executes signals starting at splitIdx
    const symOosTrades = simulateStrategyOnCandles({
      symbol: ds.symbol,
      baseEngine: strategy.baseEngine,
      bars: ds.candles,
      strategyParameters: strategy.parameters,
      riskDefaults: strategy.riskDefaults,
      spreadPoints: symSpread,
      commissionPerLotUsd,
      slippagePoints,
      startIndex: Math.max(26, splitIdx),
    });
    oosTrades.push(...symOosTrades);
  }

  isTrades.sort((a, b) => a.exitTime - b.exitTime);
  oosTrades.sort((a, b) => a.exitTime - b.exitTime);

  const inSampleSummary = summarizeTradeReturns(
    isTrades.map((t) => t.netProfitUsd),
    isTrades.map((t) => t.exitTime)
  );
  const oosSummary = summarizeTradeReturns(
    oosTrades.map((t) => t.netProfitUsd),
    oosTrades.map((t) => t.exitTime)
  );
  const regimeBreakdown = summarizeRegimeBreakdown([...isTrades, ...oosTrades]);

  const marketDataValid =
    strategy.baseEngine === 'NONE' ||
    (totalBars >= 40 && Array.from(sources).some((src) => src !== 'Market Feed Unavailable'));

  const liveDemoStats = aggregateVerifiedAccountTrades({
    strategyCode: strategy.code,
    accounts,
    users,
    assignments,
    history,
    demoTimerResetAt: strategy.demoTimerResetAt ?? null,
    marketDataValid,
    nowMs,
  });

  const decision = classifyAndScoreEvaluation({
    strategy,
    inSample: inSampleSummary,
    outOfSample: oosSummary,
    demo: liveDemoStats.demo,
    live: liveDemoStats.live,
    regimeBreakdown,
    deteriorationBreached: liveDemoStats.deterioration.breached,
    deteriorationReasons: liveDemoStats.deterioration.reasons,
  });

  const evaluation: Omit<StrategyEvaluationRecord, 'id'> = {
    strategyId: strategy.id,
    strategyCode: strategy.code,
    evaluationTrigger: trigger,
    symbolsTested,
    timeframe: strategy.timeframe || 'M5',
    dataSource: sources.size > 0 ? Array.from(sources).join(', ') : 'Market Feed Unavailable',
    barsAnalyzed: totalBars,
    spreadPoints,
    commissionPerLotUsd,
    slippagePoints,

    backtestTrades: inSampleSummary.trades,
    backtestWinRate: inSampleSummary.winRate,
    backtestProfitFactor: inSampleSummary.profitFactor,
    backtestNetProfit: inSampleSummary.netProfit,
    backtestExpectancy: inSampleSummary.expectancy,
    backtestMaxDrawdownPct: inSampleSummary.maxDrawdownPct,
    backtestAvgTradesPerWeek: inSampleSummary.avgTradesPerWeek,

    oosTrades: oosSummary.trades,
    oosWinRate: oosSummary.winRate,
    oosProfitFactor: oosSummary.profitFactor,
    oosNetProfit: oosSummary.netProfit,
    oosExpectancy: oosSummary.expectancy,
    oosMaxDrawdownPct: oosSummary.maxDrawdownPct,

    demoTrades: liveDemoStats.demo.trades,
    demoStartAt: liveDemoStats.demo.startAt,
    demoDaysCompleted: liveDemoStats.demo.daysCompleted,
    demoHoursCompleted: liveDemoStats.demo.hoursCompleted,
    demoRequiredHours: liveDemoStats.demo.requiredHours,
    demoRemainingHours: liveDemoStats.demo.remainingHours,
    demoTimerValid: liveDemoStats.demo.timerValid,
    demoTimerResetReason:
      liveDemoStats.demo.resetReason ?? strategy.demoTimerResetReason ?? null,
    demoExecutionSources: liveDemoStats.demo.executionSources,
    demoWinRate: liveDemoStats.demo.winRate,
    demoProfitFactor: liveDemoStats.demo.profitFactor,
    demoNetProfit: liveDemoStats.demo.netProfit,
    demoExpectancy: liveDemoStats.demo.expectancy,
    demoMaxDrawdownPct: liveDemoStats.demo.maxDrawdownPct,

    liveTrades: liveDemoStats.live.trades,
    liveWinRate: liveDemoStats.live.winRate,
    liveProfitFactor: liveDemoStats.live.profitFactor,
    liveNetProfit: liveDemoStats.live.netProfit,
    liveExpectancy: liveDemoStats.live.expectancy,
    liveMaxDrawdownPct: liveDemoStats.live.maxDrawdownPct,

    consistencyScore: inSampleSummary.consistencyScore,
    compositeScore: decision.compositeScore,
    regimeBreakdown,
    perUserMetrics: liveDemoStats.perUserMetrics,
    screeningChecks: decision.screeningChecks,
    classification: decision.classification,
    reasons: decision.reasons,
    disclaimer: STRATEGY_DISCLAIMER,
    evaluatedAt: new Date(nowMs).toISOString(),
  };

  return {
    evaluation,
    deterioration: liveDemoStats.deterioration,
  };
}

class StrategyEvaluatorService {
  private lastMonitorRunAt = 0;

  /**
   * Evaluates a single strategy (backtest + OOS + forward demo + per-user metrics + deterioration check)
   * and persists evaluation + classification + alerts atomically.
   */
  public async evaluateStrategy(
    idOrCode: string,
    options?: {
      trigger?: StrategyEvaluationRecord['evaluationTrigger'];
      candleSets?: Array<{ symbol: string; candles: CandleBar[]; source: string }>;
      nowMs?: number;
    }
  ): Promise<StrategyEvaluationRecord> {
    const strategy = await store.getEaStrategyByIdOrCode(idOrCode);
    if (!strategy) {
      throw new Error(`Strategy '${idOrCode}' not found.`);
    }

    const [accounts, users, assignments, history] = await Promise.all([
      store.listAllAccounts(),
      store.listUsers(),
      store.listEaAssignments(),
      store.listHistoryForStrategyMonitoring(2000),
    ]);

    let candleSets = options?.candleSets;
    if (!candleSets) {
      if (strategy.baseEngine === 'NONE') {
        candleSets = [];
      } else {
        const symbols = (strategy.allowedSymbols?.length
          ? strategy.allowedSymbols
          : DEFAULT_EVAL_SYMBOLS
        ).slice(0, 4);
        const tf = (strategy.timeframe || 'M5').toUpperCase();
        const fetched = await Promise.all(
          symbols.map(async (sym) => {
            try {
              const res = await marketData.getCandles(sym, tf, 1500);
              return { symbol: sym, candles: res.candles, source: res.source };
            } catch {
              return { symbol: sym, candles: [], source: 'Market Feed Unavailable' };
            }
          })
        );
        candleSets = fetched;
      }
    }

    const { evaluation, deterioration } = evaluateStrategyFromCandles({
      strategy,
      candleSets,
      accounts,
      users,
      assignments,
      history,
      trigger: options?.trigger ?? 'manual',
      nowMs: options?.nowMs,
    });

    const saved = await store.saveStrategyEvaluation(evaluation);

    // Revoke liveApproved automatically if strategy is no longer ELIGIBLE
    const shouldRevokeLive =
      Boolean(strategy.liveApproved) && saved.classification !== 'ELIGIBLE';

    const timerResetOccurred = Boolean(
      !saved.demoTimerValid && saved.demoTimerResetReason && saved.demoTimerResetReason !== strategy.demoTimerResetReason
    );
    const nowIso = new Date(options?.nowMs ?? Date.now()).toISOString();

    await store.updateEaStrategy(strategy.id, {
      classification: saved.classification,
      liveApproved: shouldRevokeLive ? false : Boolean(strategy.liveApproved),
      liveApprovedBy: shouldRevokeLive ? null : strategy.liveApprovedBy ?? null,
      liveApprovedAt: shouldRevokeLive ? null : strategy.liveApprovedAt ?? null,
      validationStatusReason: saved.reasons.join(' '),
      rankingScore: saved.compositeScore,
      latestEvaluationId: saved.id,
      demoTestStartedAt: timerResetOccurred ? null : saved.demoStartAt ?? strategy.demoTestStartedAt ?? null,
      demoTimerResetAt: timerResetOccurred ? nowIso : strategy.demoTimerResetAt ?? null,
      demoTimerResetReason: timerResetOccurred
        ? saved.demoTimerResetReason
        : saved.demoTimerValid
          ? null
          : strategy.demoTimerResetReason ?? null,
    });

    if (timerResetOccurred && saved.demoTimerResetReason) {
      await store.recordStrategyAlert({
        strategyId: strategy.id,
        strategyCode: strategy.code,
        severity: 'warn',
        alertType: 'demo_timer_reset',
        message: `${strategy.name} (${strategy.code}): ${saved.demoTimerResetReason}`,
        metricsSnapshot: {
          demoHoursCompleted: saved.demoHoursCompleted,
          demoTrades: saved.demoTrades,
        },
      });
    }

    if (deterioration.breached || shouldRevokeLive) {
      await this.handleDeteriorationPause(strategy, saved, deterioration, assignments, accounts, users);
    }

    return saved;
  }

  private async handleDeteriorationPause(
    strategy: EaStrategyRecord,
    evaluation: StrategyEvaluationRecord,
    deterioration: ReturnType<typeof aggregateVerifiedAccountTrades>['deterioration'],
    assignments: EaAssignmentRecord[],
    accounts: TradingAccountRecord[],
    users: UserRecord[]
  ): Promise<void> {
    const accMap = new Map(accounts.map((a) => [a.id, a]));
    const reasonText =
      deterioration.reasons.join(' ') ||
      `Strategy ${strategy.code} dropped to ${evaluation.classification} and live approval was revoked.`;

    const alert = await store.recordStrategyAlert({
      strategyId: strategy.id,
      strategyCode: strategy.code,
      severity: deterioration.severity,
      alertType: deterioration.breached ? 'auto_paused' : 'deterioration',
      message: `${strategy.name} (${strategy.code}): ${reasonText}`,
      metricsSnapshot: {
        classification: evaluation.classification,
        demoMaxDrawdownPct: evaluation.demoMaxDrawdownPct,
        demoNetProfit: evaluation.demoNetProfit,
        liveMaxDrawdownPct: evaluation.liveMaxDrawdownPct,
        liveNetProfit: evaluation.liveNetProfit,
        compositeScore: evaluation.compositeScore,
      },
    });

    // Halt automated live trading on any REAL accounts bound to this deteriorated strategy
    for (const a of assignments) {
      if (a.selectedStrategy.toUpperCase() !== strategy.code.toUpperCase()) continue;
      const acc = accMap.get(a.brokerAccountId);
      if (!acc) continue;
      if (acc.actualAccountType === 'real' && (a.tradingEnabled || a.liveApproved)) {
        await store.updateEaAssignment(a.id, {
          tradingEnabled: false,
          liveApproved: false,
          activationStatus: 'paused',
          runtimeState: 'PAUSED',
          pausedAt: new Date().toISOString(),
        });
        await store.recordEaExecutionLog({
          assignmentId: a.id,
          brokerAccountId: acc.id,
          userId: acc.userId,
          executionEngine: a.executionEngine,
          workerId: a.workerId,
          level: 'error',
          eventType: 'strategy_auto_paused_deterioration',
          message: `Auto-paused live automated trading for ${strategy.code}: ${reasonText}`,
          details: { alertId: alert.id, classification: evaluation.classification },
        });
        wsHub.sendToUser(acc.userId, { type: 'ea:update', accountId: acc.id });
      }
    }

    // Notify admins
    const admins = users.filter((u) => u.roleName === 'super_admin' && u.status === 'active');
    for (const admin of admins) {
      await store.createNotification({
        userId: admin.id,
        title: `Strategy Alert: ${strategy.code} Auto-Paused`,
        body: reasonText,
        category: 'security',
      });
    }
  }

  /**
   * Evaluates all active trading strategies sequentially with bounded concurrency/IO.
   */
  public async evaluateAllStrategies(
    trigger: StrategyEvaluationRecord['evaluationTrigger'] = 'manual'
  ): Promise<StrategyEvaluationRecord[]> {
    const strategies = await store.listEaStrategies();
    const results: StrategyEvaluationRecord[] = [];
    for (const s of strategies) {
      if (s.code === 'NONE') continue;
      const ev = await this.evaluateStrategy(s.id, { trigger });
      results.push(ev);
    }
    return results;
  }

  /**
   * Lightweight periodic deterioration monitor invoked during strategyEngine ticks / cron.
   * Throttled to once every 15 minutes unless forced, avoiding excessive DB/candle calls on Vercel.
   */
  public async runLightweightMonitorIfDue(force = false): Promise<{ ran: boolean; alertsTriggered: number }> {
    const now = Date.now();
    if (!force && now - this.lastMonitorRunAt < 15 * 60 * 1000) {
      return { ran: false, alertsTriggered: 0 };
    }
    this.lastMonitorRunAt = now;

    const [strategies, evaluations, accounts, users, assignments, history] = await Promise.all([
      store.listEaStrategies(),
      store.listLatestStrategyEvaluations(),
      store.listAllAccounts(),
      store.listUsers(),
      store.listEaAssignments(),
      store.listHistoryForStrategyMonitoring(2000),
    ]);

    const evalMap = new Map(evaluations.map((e) => [e.strategyId, e]));
    let alertsTriggered = 0;

    for (const s of strategies) {
      if (s.code === 'NONE') continue;
      const stats = aggregateVerifiedAccountTrades({
        strategyCode: s.code,
        accounts,
        users,
        assignments,
        history,
        demoTimerResetAt: s.demoTimerResetAt ?? null,
        nowMs: now,
      });
      const existingEval = evalMap.get(s.id);
      if (stats.demo.timerInvalidated && stats.demo.resetReason && stats.demo.resetReason !== s.demoTimerResetReason) {
        alertsTriggered += 1;
        await store.updateEaStrategy(s.id, {
          classification: s.classification === 'ELIGIBLE' ? 'TESTING' : s.classification,
          liveApproved: false,
          liveApprovedBy: null,
          liveApprovedAt: null,
          demoTestStartedAt: null,
          demoTimerResetAt: new Date(now).toISOString(),
          demoTimerResetReason: stats.demo.resetReason,
          validationStatusReason: stats.demo.resetReason,
        });
        await store.recordStrategyAlert({
          strategyId: s.id,
          strategyCode: s.code,
          severity: 'warn',
          alertType: 'demo_timer_reset',
          message: `${s.name} (${s.code}): ${stats.demo.resetReason}`,
          metricsSnapshot: {
            demoHoursCompleted: stats.demo.hoursCompleted,
            demoTrades: stats.demo.trades,
          },
        });
      }
      if (stats.deterioration.breached) {
        alertsTriggered += 1;
        await store.updateEaStrategy(s.id, {
          classification: 'PAUSED',
          liveApproved: false,
          liveApprovedBy: null,
          liveApprovedAt: null,
          validationStatusReason: stats.deterioration.reasons.join(' '),
        });
        if (existingEval) {
          await this.handleDeteriorationPause(s, existingEval, stats.deterioration, assignments, accounts, users);
        } else {
          await store.recordStrategyAlert({
            strategyId: s.id,
            strategyCode: s.code,
            severity: stats.deterioration.severity,
            alertType: stats.deterioration.alertType ?? 'deterioration',
            message: `${s.name} (${s.code}): ${stats.deterioration.reasons.join(' ')}`,
            metricsSnapshot: {
              demoMaxDrawdownPct: stats.demo.maxDrawdownPct,
              demoNetProfit: stats.demo.netProfit,
              liveMaxDrawdownPct: stats.live.maxDrawdownPct,
              liveNetProfit: stats.live.netProfit,
            },
          });
        }
      }
    }

    return { ran: true, alertsTriggered };
  }

  /**
   * Builds ranked dashboard view sorted by classification priority (ELIGIBLE -> TESTING -> INSUFFICIENT_EVIDENCE -> PAUSED -> REJECTED)
   * and multi-factor composite score (never by win rate alone).
   */
  public async getRankingsDashboard(): Promise<{
    rankings: StrategyRankingEntry[];
    alerts: StrategyAlertRecord[];
    disclaimer: string;
  }> {
    const [strategies, evaluations, alerts] = await Promise.all([
      store.listEaStrategies(),
      store.listLatestStrategyEvaluations(),
      store.listStrategyAlerts(50, true),
    ]);

    const evalMap = new Map(evaluations.map((e) => [e.strategyId, e]));
    const openAlertCount = new Map<string, number>();
    for (const a of alerts) {
      if (!a.acknowledged) {
        openAlertCount.set(a.strategyCode, (openAlertCount.get(a.strategyCode) ?? 0) + 1);
      }
    }

    const tierWeight: Record<StrategyClassification, number> = {
      ELIGIBLE: 5,
      TESTING: 4,
      INSUFFICIENT_EVIDENCE: 3,
      PAUSED: 2,
      REJECTED: 1,
    };

    const items = strategies
      .filter((s) => s.code !== 'NONE')
      .map((s) => {
        const ev = evalMap.get(s.id) ?? null;
        const classification: StrategyClassification =
          !s.isActive || s.classification === 'PAUSED'
            ? 'PAUSED'
            : (s.classification ?? ev?.classification ?? 'INSUFFICIENT_EVIDENCE');
        const compositeScore = ev?.compositeScore ?? s.rankingScore ?? 0;
        const liveApproved = Boolean(s.liveApproved && classification === 'ELIGIBLE' && s.isActive);
        return {
          rank: 0,
          strategy: s,
          evaluation: ev,
          classification,
          liveApproved,
          canAssignToReal: classification === 'ELIGIBLE' && liveApproved && s.isActive,
          compositeScore,
          unacknowledgedAlerts: openAlertCount.get(s.code) ?? 0,
        };
      })
      .sort((a, b) => {
        const tierDiff = tierWeight[b.classification] - tierWeight[a.classification];
        if (tierDiff !== 0) return tierDiff;
        if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
        return (b.evaluation?.backtestProfitFactor ?? 0) - (a.evaluation?.backtestProfitFactor ?? 0);
      })
      .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

    return {
      rankings: items,
      alerts,
      disclaimer: STRATEGY_DISCLAIMER,
    };
  }

  /**
   * Validates whether a strategy is allowed to trade on a specific account environment.
   * Real accounts STRICTLY require ELIGIBLE classification + explicit Admin strategy liveApproved.
   * Demo accounts permit TESTING / INSUFFICIENT_EVIDENCE / ELIGIBLE for forward validation,
   * while blocking PAUSED, REJECTED, or deactivated strategies.
   */
  public async validateStrategyEligibilityForAccount(
    strategyCode: string,
    account: TradingAccountRecord
  ): Promise<{ allowed: boolean; reason: string; strategy?: EaStrategyRecord }> {
    const strategy = await store.getEaStrategyByIdOrCode(strategyCode);
    if (!strategy) {
      return { allowed: false, reason: `Strategy '${strategyCode}' not found.` };
    }
    if (strategy.baseEngine === 'NONE') {
      return { allowed: true, reason: 'Monitoring-only (NONE)', strategy };
    }
    if (!strategy.isActive) {
      return {
        allowed: false,
        reason: `Strategy '${strategy.code}' is deactivated by administrator.`,
        strategy,
      };
    }

    const classification = strategy.classification ?? 'INSUFFICIENT_EVIDENCE';
    if (classification === 'PAUSED') {
      return {
        allowed: false,
        reason: `Strategy '${strategy.code}' is PAUSED (${strategy.validationStatusReason || 'risk/performance hold'}).`,
        strategy,
      };
    }
    if (classification === 'REJECTED') {
      return {
        allowed: false,
        reason: `Strategy '${strategy.code}' is REJECTED (${strategy.validationStatusReason || 'failed screening requirements'}).`,
        strategy,
      };
    }

    if (account.actualAccountType === 'real') {
      if (classification !== 'ELIGIBLE') {
        return {
          allowed: false,
          reason: `Strategy '${strategy.code}' is classified as '${classification}' and cannot be assigned or executed on a REAL account until it passes all historical, OOS, and 48-hour (2-day) forward demo gates.`,
          strategy,
        };
      }
      if (!strategy.liveApproved) {
        return {
          allowed: false,
          reason: `Strategy '${strategy.code}' is ELIGIBLE but requires explicit Administrator Live-Trading Approval in the Strategy Intelligence Centre before real-account assignment.`,
          strategy,
        };
      }
    }

    return { allowed: true, reason: 'Strategy permitted for account environment.', strategy };
  }
}

export const strategyEvaluator = new StrategyEvaluatorService();
