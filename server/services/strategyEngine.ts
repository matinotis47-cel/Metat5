import type {
  BuiltInStrategyEngine,
  EaAssignmentRecord,
  EaStrategyRecord,
  TradingAccountRecord,
} from '../../db/schema.ts';
import { metaApiAdapter } from '../brokers/metaapiAdapter.ts';
import { getBrokerAdapter } from '../brokers/registry.ts';
import { wsHub } from '../ws/socketServer.ts';
import { eaRouter } from './eaRouter.ts';
import { marketData, type CandleBar } from './marketData.ts';
import { store } from './store.ts';
import { strategyEvaluator } from './strategyEvaluator.ts';

export interface StrategySignalResult {
  side: 'buy' | 'sell' | null;
  reason: string;
  barTime: number;
  closePrice: number;
  indicators: Record<string, number | null>;
}

export interface StrategyTickSummary {
  checkedAssignments: number;
  evaluatedAccounts: number;
  tradesExecuted: number;
  trailingUpdates: number;
  skippedReasons: Array<{ accountId: string; reason: string }>;
  errors: Array<{ accountId: string; error: string }>;
  durationMs: number;
  ranAt: string;
}

export function computeEmaSeries(values: number[], period: number): Array<number | null> {
  if (period <= 0 || values.length === 0) return values.map(() => null);
  const k = 2 / (period + 1);
  const out: Array<number | null> = new Array(values.length).fill(null);
  let prev: number | null = null;
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      continue;
    }
    if (i === period - 1) {
      let sum = 0;
      for (let j = 0; j < period; j++) sum += values[j];
      prev = sum / period;
      out[i] = prev;
    } else if (prev !== null) {
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

export function computeRsiSeries(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period || period <= 0) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;

    if (i <= period) {
      avgGain += gain;
      avgLoss += loss;
      if (i === period) {
        avgGain /= period;
        avgLoss /= period;
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);
      }
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);
    }
  }
  return out;
}

/**
 * Deterministic, non-repainting strategy signal evaluation across completed bars.
 */
export function evaluateStrategySignal(params: {
  baseEngine: BuiltInStrategyEngine;
  bars: CandleBar[];
  parameters?: Record<string, unknown>;
  useLatestBar?: boolean;
}): StrategySignalResult {
  const { baseEngine, bars, parameters = {}, useLatestBar = false } = params;
  if (baseEngine === 'NONE' || bars.length < 25) {
    const last = bars[bars.length - 1];
    return {
      side: null,
      reason:
        baseEngine === 'NONE'
          ? 'Strategy engine set to NONE (monitoring-only).'
          : `Insufficient historical bars (${bars.length}/25 minimum).`,
      barTime: last?.time ?? 0,
      closePrice: last?.close ?? 0,
      indicators: {},
    };
  }

  // Evaluate the most recently completed candle so live intra-bar fluctuations do not repaint signals
  const idx = useLatestBar || bars.length < 27 ? bars.length - 1 : bars.length - 2;
  const prevIdx = idx - 1;
  const bar = bars[idx];
  const prevBar = bars[prevIdx];
  const closes = bars.map((b) => b.close);

  if (baseEngine === 'TREND') {
    const fastPeriod = Math.max(2, Number(parameters.fastEmaPeriod ?? parameters.emaFast ?? 9));
    const slowPeriod = Math.max(
      fastPeriod + 2,
      Number(parameters.slowEmaPeriod ?? parameters.emaSlow ?? 21)
    );
    const fast = computeEmaSeries(closes, fastPeriod);
    const slow = computeEmaSeries(closes, slowPeriod);
    const fCurr = fast[idx];
    const sCurr = slow[idx];
    const fPrev = fast[prevIdx];
    const sPrev = slow[prevIdx];

    if (fCurr === null || sCurr === null || fPrev === null || sPrev === null) {
      return {
        side: null,
        reason: 'Warming up Trend EMA series.',
        barTime: bar.time,
        closePrice: bar.close,
        indicators: { fastEma: fCurr, slowEma: sCurr },
      };
    }

    const bullishCross = fCurr > sCurr && fPrev <= sPrev;
    const bearishCross = fCurr < sCurr && fPrev >= sPrev;
    const bullishPullback = fCurr > sCurr && bar.close > fCurr && prevBar.close <= fPrev;
    const bearishPullback = fCurr < sCurr && bar.close < fCurr && prevBar.close >= fPrev;

    if (bullishCross || bullishPullback) {
      return {
        side: 'buy',
        reason: bullishCross
          ? `TREND BUY: EMA(${fastPeriod}) crossed above EMA(${slowPeriod}).`
          : `TREND BUY: Uptrend continuation reclaim above EMA(${fastPeriod}).`,
        barTime: bar.time,
        closePrice: bar.close,
        indicators: { fastEma: Number(fCurr.toFixed(6)), slowEma: Number(sCurr.toFixed(6)) },
      };
    }
    if (bearishCross || bearishPullback) {
      return {
        side: 'sell',
        reason: bearishCross
          ? `TREND SELL: EMA(${fastPeriod}) crossed below EMA(${slowPeriod}).`
          : `TREND SELL: Downtrend continuation break below EMA(${fastPeriod}).`,
        barTime: bar.time,
        closePrice: bar.close,
        indicators: { fastEma: Number(fCurr.toFixed(6)), slowEma: Number(sCurr.toFixed(6)) },
      };
    }

    return {
      side: null,
      reason: `TREND neutral (${fCurr >= sCurr ? 'bullish' : 'bearish'} bias, awaiting entry trigger).`,
      barTime: bar.time,
      closePrice: bar.close,
      indicators: { fastEma: Number(fCurr.toFixed(6)), slowEma: Number(sCurr.toFixed(6)) },
    };
  }

  if (baseEngine === 'BREAKOUT') {
    const lookback = Math.max(5, Math.min(60, Number(parameters.breakoutLookback ?? parameters.lookback ?? 20)));
    if (idx < lookback + 1) {
      return {
        side: null,
        reason: `Insufficient bars for ${lookback}-bar breakout channel.`,
        barTime: bar.time,
        closePrice: bar.close,
        indicators: {},
      };
    }
    const windowBars = bars.slice(idx - lookback, idx);
    const channelHigh = Math.max(...windowBars.map((b) => b.high));
    const channelLow = Math.min(...windowBars.map((b) => b.low));

    if (bar.close > channelHigh && prevBar.close <= channelHigh) {
      return {
        side: 'buy',
        reason: `BREAKOUT BUY: Close ${bar.close} broke ${lookback}-bar high ${channelHigh}.`,
        barTime: bar.time,
        closePrice: bar.close,
        indicators: { channelHigh, channelLow },
      };
    }
    if (bar.close < channelLow && prevBar.close >= channelLow) {
      return {
        side: 'sell',
        reason: `BREAKOUT SELL: Close ${bar.close} broke ${lookback}-bar low ${channelLow}.`,
        barTime: bar.time,
        closePrice: bar.close,
        indicators: { channelHigh, channelLow },
      };
    }

    return {
      side: null,
      reason: `BREAKOUT inside ${lookback}-bar range [${channelLow}, ${channelHigh}].`,
      barTime: bar.time,
      closePrice: bar.close,
      indicators: { channelHigh, channelLow },
    };
  }

  if (baseEngine === 'MEAN_REVERSION') {
    const rsiPeriod = Math.max(5, Number(parameters.rsiPeriod ?? 14));
    const oversold = Number(parameters.rsiOversold ?? 30);
    const overbought = Number(parameters.rsiOverbought ?? 70);
    const rsi = computeRsiSeries(closes, rsiPeriod);
    const currRsi = rsi[idx];
    const prevRsi = rsi[prevIdx];

    if (currRsi === null || prevRsi === null) {
      return {
        side: null,
        reason: 'Warming up Mean Reversion RSI.',
        barTime: bar.time,
        closePrice: bar.close,
        indicators: { rsi: currRsi },
      };
    }

    if (prevRsi <= oversold && currRsi > prevRsi) {
      return {
        side: 'buy',
        reason: `MEAN_REVERSION BUY: RSI(${rsiPeriod}) rebounded from ${prevRsi.toFixed(1)} to ${currRsi.toFixed(1)}.`,
        barTime: bar.time,
        closePrice: bar.close,
        indicators: { rsi: Number(currRsi.toFixed(2)) },
      };
    }
    if (prevRsi >= overbought && currRsi < prevRsi) {
      return {
        side: 'sell',
        reason: `MEAN_REVERSION SELL: RSI(${rsiPeriod}) rejected from ${prevRsi.toFixed(1)} to ${currRsi.toFixed(1)}.`,
        barTime: bar.time,
        closePrice: bar.close,
        indicators: { rsi: Number(currRsi.toFixed(2)) },
      };
    }

    return {
      side: null,
      reason: `MEAN_REVERSION neutral (RSI=${currRsi.toFixed(1)}, thresholds ${oversold}/${overbought}).`,
      barTime: bar.time,
      closePrice: bar.close,
      indicators: { rsi: Number(currRsi.toFixed(2)) },
    };
  }

  // MOMENTUM
  const emaPeriod = Math.max(5, Number(parameters.emaPeriod ?? 20));
  const rsiPeriod = Math.max(5, Number(parameters.rsiPeriod ?? 14));
  const rsiBuyMin = Number(parameters.momentumBuyRsi ?? 55);
  const rsiSellMax = Number(parameters.momentumSellRsi ?? 45);
  const ema = computeEmaSeries(closes, emaPeriod);
  const rsi = computeRsiSeries(closes, rsiPeriod);
  const currEma = ema[idx];
  const currRsi = rsi[idx];
  const prevRsi = rsi[prevIdx];

  if (currEma === null || currRsi === null || prevRsi === null) {
    return {
      side: null,
      reason: 'Warming up Momentum indicators.',
      barTime: bar.time,
      closePrice: bar.close,
      indicators: { ema: currEma, rsi: currRsi },
    };
  }

  if (bar.close > currEma && currRsi >= rsiBuyMin && prevRsi < rsiBuyMin) {
    return {
      side: 'buy',
      reason: `MOMENTUM BUY: Close > EMA(${emaPeriod}) and RSI(${rsiPeriod}) crossed >= ${rsiBuyMin}.`,
      barTime: bar.time,
      closePrice: bar.close,
      indicators: { ema: Number(currEma.toFixed(6)), rsi: Number(currRsi.toFixed(2)) },
    };
  }
  if (bar.close < currEma && currRsi <= rsiSellMax && prevRsi > rsiSellMax) {
    return {
      side: 'sell',
      reason: `MOMENTUM SELL: Close < EMA(${emaPeriod}) and RSI(${rsiPeriod}) crossed <= ${rsiSellMax}.`,
      barTime: bar.time,
      closePrice: bar.close,
      indicators: { ema: Number(currEma.toFixed(6)), rsi: Number(currRsi.toFixed(2)) },
    };
  }

  return {
    side: null,
    reason: `MOMENTUM neutral (RSI=${currRsi.toFixed(1)}, EMA=${currEma.toFixed(5)}).`,
    barTime: bar.time,
    closePrice: bar.close,
    indicators: { ema: Number(currEma.toFixed(6)), rsi: Number(currRsi.toFixed(2)) },
  };
}

class BackendStrategyEngine {
  private isTickRunning = false;
  private accountLocks = new Set<string>();
  private intervalTimer: NodeJS.Timeout | null = null;
  private lastSummary: StrategyTickSummary | null = null;

  public start(intervalMs = 15_000): void {
    if (this.intervalTimer) return;
    this.intervalTimer = setInterval(() => {
      void this.runTick();
    }, intervalMs);
  }

  public stop(): void {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  public getLastSummary(): StrategyTickSummary | null {
    return this.lastSummary;
  }

  public async runTick(options?: { useLatestBar?: boolean }): Promise<StrategyTickSummary> {
    if (this.isTickRunning) {
      return (
        this.lastSummary ?? {
          checkedAssignments: 0,
          evaluatedAccounts: 0,
          tradesExecuted: 0,
          trailingUpdates: 0,
          skippedReasons: [{ accountId: 'engine', reason: 'Tick already in progress.' }],
          errors: [],
          durationMs: 0,
          ranAt: new Date().toISOString(),
        }
      );
    }

    this.isTickRunning = true;
    const startedAt = Date.now();
    const skippedReasons: Array<{ accountId: string; reason: string }> = [];
    const errors: Array<{ accountId: string; error: string }> = [];
    let evaluatedAccounts = 0;
    let tradesExecuted = 0;
    let trailingUpdates = 0;

    try {
      await marketData.ensureFreshQuotes();
      const activeAssignments = await store.listActiveBackendAssignments();
      for (const assignment of activeAssignments) {
        if (this.accountLocks.has(assignment.brokerAccountId)) {
          skippedReasons.push({
            accountId: assignment.brokerAccountId,
            reason: 'Execution lock active for account.',
          });
          continue;
        }
        this.accountLocks.add(assignment.brokerAccountId);
        try {
          const outcome = await this.processAssignment(assignment, options?.useLatestBar ?? false);
          evaluatedAccounts += 1;
          if (outcome.traded) tradesExecuted += 1;
          trailingUpdates += outcome.trailingUpdates;
          if (outcome.skipReason) {
            skippedReasons.push({ accountId: assignment.brokerAccountId, reason: outcome.skipReason });
          }
        } catch (err: any) {
          errors.push({
            accountId: assignment.brokerAccountId,
            error: err?.message || 'Strategy execution error',
          });
        } finally {
          this.accountLocks.delete(assignment.brokerAccountId);
        }
      }

      await strategyEvaluator.runLightweightMonitorIfDue().catch((err) => {
        console.warn('[StrategyEvaluator] Periodic monitor check warning:', err?.message || err);
      });

      const summary: StrategyTickSummary = {
        checkedAssignments: activeAssignments.length,
        evaluatedAccounts,
        tradesExecuted,
        trailingUpdates,
        skippedReasons,
        errors,
        durationMs: Date.now() - startedAt,
        ranAt: new Date().toISOString(),
      };
      this.lastSummary = summary;
      return summary;
    } finally {
      this.isTickRunning = false;
    }
  }

  private async processAssignment(
    assignment: EaAssignmentRecord,
    useLatestBar: boolean
  ): Promise<{ traded: boolean; trailingUpdates: number; skipReason?: string }> {
    const account = await store.getAccountById(assignment.brokerAccountId);
    if (!account) {
      return { traded: false, trailingUpdates: 0, skipReason: 'Account not found.' };
    }
    if (account.userId !== assignment.userId) {
      return { traded: false, trailingUpdates: 0, skipReason: 'Account isolation check failed.' };
    }
    if (!account.isActive || account.connectionStatus !== 'connected') {
      return {
        traded: false,
        trailingUpdates: 0,
        skipReason: `Account not connected (${account.connectionStatus}).`,
      };
    }
    if (
      assignment.executionEngine !== 'BACKEND_METAAPI' ||
      assignment.activationStatus !== 'active' ||
      !assignment.adminApproved ||
      !assignment.tradingEnabled
    ) {
      return { traded: false, trailingUpdates: 0, skipReason: 'Automated trading permission disabled.' };
    }
    if (account.actualAccountType === 'real' && !assignment.liveApproved) {
      return { traded: false, trailingUpdates: 0, skipReason: 'Real account missing liveApproved flag.' };
    }

    const strategy: EaStrategyRecord | undefined = await store.getEaStrategyByIdOrCode(
      assignment.selectedStrategy
    );
    if (!strategy || !strategy.isActive || strategy.baseEngine === 'NONE') {
      return {
        traded: false,
        trailingUpdates: 0,
        skipReason: `Strategy '${assignment.selectedStrategy}' is inactive or NONE.`,
      };
    }

    const strategyElig = await strategyEvaluator.validateStrategyEligibilityForAccount(
      strategy.code,
      account
    );
    if (!strategyElig.allowed) {
      return {
        traded: false,
        trailingUpdates: 0,
        skipReason: strategyElig.reason,
      };
    }

    const symbol = (marketData.resolveSymbol(assignment.symbol) || assignment.symbol).toUpperCase();
    if (
      strategy.allowedSymbols.length > 0 &&
      !strategy.allowedSymbols.some((s) => s.toUpperCase() === symbol)
    ) {
      return {
        traded: false,
        trailingUpdates: 0,
        skipReason: `Symbol '${symbol}' not permitted by strategy '${strategy.code}'.`,
      };
    }

    const spec = marketData.getSpec(symbol);
    if (!spec) {
      return { traded: false, trailingUpdates: 0, skipReason: `Unsupported symbol ${symbol}.` };
    }

    const config = await store.getEaConfigurationByAssignment(assignment.id);
    const mergedParams: Record<string, unknown> = {
      ...(strategy.parameters ?? {}),
      ...(strategy.riskDefaults ?? {}),
      ...(config?.parameters ?? {}),
    };

    const timeframe = (assignment.timeframe || strategy.timeframe || 'M5').toUpperCase();
    const volumeRaw = Number(mergedParams.lotSize ?? mergedParams.defaultLotSize ?? spec.minVolume);
    const volume = Number(
      Math.max(spec.minVolume, Math.min(spec.maxVolume, volumeRaw)).toFixed(2)
    );
    const stopLossPoints = Math.max(0, Number(mergedParams.stopLossPoints ?? 250));
    const takeProfitPoints = Math.max(0, Number(mergedParams.takeProfitPoints ?? 500));
    const trailingStopPoints = Math.max(0, Number(mergedParams.trailingStopPoints ?? 0));
    const maxPositionsPerSymbol = Math.max(1, Number(mergedParams.maxPositionsPerSymbol ?? 1));

    // Fetch live candles via connected MetaApi terminal first when configured, else marketData
    let bars: CandleBar[] = [];
    if (
      account.adapterType === 'metaapi' &&
      account.externalAccountRef &&
      metaApiAdapter.isConfigured()
    ) {
      const metaCandles = await metaApiAdapter.getHistoricalCandles(account, symbol, timeframe, 120);
      if (metaCandles && metaCandles.candles.length > 0) {
        bars = metaCandles.candles;
      }
    }
    if (bars.length === 0) {
      const mdRes = await marketData.getCandles(symbol, timeframe, 120);
      bars = mdRes.candles;
    }

    if (bars.length < 25) {
      await store.updateEaAssignment(assignment.id, {
        lastAnalysisAt: new Date().toISOString(),
        lastSignalSummary: `Awaiting >= 25 ${timeframe} candles on ${symbol} (${bars.length} available).`,
      });
      return { traded: false, trailingUpdates: 0, skipReason: 'Insufficient candle history.' };
    }

    const adapter = getBrokerAdapter(account.adapterType);
    const quote = marketData.getQuote(symbol);
    const trailingUpdates =
      trailingStopPoints > 0 && quote
        ? await this.applyTrailingStops(account, symbol, strategy.code, trailingStopPoints, spec.digits, spec.tickSize, quote.bid, quote.ask)
        : 0;

    const signal = evaluateStrategySignal({
      baseEngine: strategy.baseEngine,
      bars,
      parameters: mergedParams,
      useLatestBar,
    });

    const nowIso = new Date().toISOString();
    await store.updateEaAssignment(assignment.id, {
      lastAnalysisAt: nowIso,
      lastSignalSummary: signal.reason,
    });

    if (!signal.side) {
      return { traded: false, trailingUpdates };
    }

    const signalKey = `${strategy.code}:${symbol}:${timeframe}:${signal.side}:${signal.barTime}`;
    if (assignment.lastSignalKey === signalKey || assignment.lastBarTime === signal.barTime) {
      return {
        traded: false,
        trailingUpdates,
        skipReason: `Duplicate signal prevented for bar ${signal.barTime}.`,
      };
    }

    // Check per-symbol open position limit & account risk gates
    const openPositions = await store.listPositionsByAccount(account.id);
    const symbolPositions = openPositions.filter((p) => p.symbol === symbol);
    if (symbolPositions.length >= maxPositionsPerSymbol) {
      return {
        traded: false,
        trailingUpdates,
        skipReason: `Max open positions (${maxPositionsPerSymbol}) reached on ${symbol}.`,
      };
    }

    const riskEval = await eaRouter.evaluateAccountRisk(account.id, volume, quote?.spread);
    if (!riskEval.allowed) {
      await store.recordEaExecutionLog({
        assignmentId: assignment.id,
        brokerAccountId: account.id,
        userId: account.userId,
        executionEngine: 'BACKEND_METAAPI',
        workerId: null,
        level: 'warn',
        eventType: 'strategy_risk_blocked',
        message: `Signal ${signal.side.toUpperCase()} ${symbol} blocked by risk guard: ${riskEval.reasons.join(' ')}`,
        details: { signalKey, reasons: riskEval.reasons },
      });
      return { traded: false, trailingUpdates, skipReason: riskEval.reasons.join(' ') };
    }

    const entryRef =
      signal.side === 'buy' ? quote?.ask ?? signal.closePrice : quote?.bid ?? signal.closePrice;
    const stopLoss =
      stopLossPoints > 0
        ? Number(
            (signal.side === 'buy'
              ? entryRef - stopLossPoints * spec.tickSize
              : entryRef + stopLossPoints * spec.tickSize
            ).toFixed(spec.digits)
          )
        : null;
    const takeProfit =
      takeProfitPoints > 0
        ? Number(
            (signal.side === 'buy'
              ? entryRef + takeProfitPoints * spec.tickSize
              : entryRef - takeProfitPoints * spec.tickSize
            ).toFixed(spec.digits)
          )
        : null;

    const claimed = await store.claimStrategySignal(assignment.id, signal.barTime, signalKey);
    if (!claimed) {
      return {
        traded: false,
        trailingUpdates,
        skipReason: `Duplicate signal prevented (atomic lock) for bar ${signal.barTime}.`,
      };
    }

    let orderResult: Awaited<ReturnType<typeof adapter.placeOrder>>;
    try {
      orderResult = await adapter.placeOrder({
        account,
        symbol,
        side: signal.side,
        type: 'market',
        volume,
        stopLoss,
        takeProfit,
        deviation: 15,
        comment: `AUTO:${strategy.code}`,
      });
    } catch (orderErr) {
      await store.releaseStrategySignal(assignment.id, signalKey);
      throw orderErr;
    }

    await store.updateEaAssignment(assignment.id, {
      lastBarTime: signal.barTime,
      lastSignalKey: signalKey,
      lastTradeAt: nowIso,
      lastSignalSummary: signal.reason,
      runtimeState: 'TRADING',
    });

    const inst = await store.getEaInstanceByAccountId(account.id);
    if (inst) {
      await store.upsertEaInstance({
        ...inst,
        runtimeState: 'TRADING',
        terminalConnected: true,
        mqlTradeAllowed: true,
        terminalTradeAllowed: true,
        statusMessage: `Backend Engine executed ${signal.side.toUpperCase()} ${volume} ${symbol} (${strategy.code}).`,
        lastHeartbeatAt: nowIso,
      });
    }

    await store.recordEaTradeEvent({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      instanceId: assignment.instanceId ?? null,
      transType: 1,
      orderTicket: orderResult.order.ticketNumber,
      dealTicket: orderResult.order.ticketNumber,
      symbol,
      side: signal.side,
      volume,
      price: orderResult.order.filledPrice ?? entryRef,
      retcode: 10009,
      profit: 0,
      message: `AUTO:${strategy.code} | ${signal.reason} (SL=${stopLoss ?? 'none'}, TP=${takeProfit ?? 'none'})`,
    });

    await store.recordEaExecutionLog({
      assignmentId: assignment.id,
      brokerAccountId: account.id,
      userId: account.userId,
      executionEngine: 'BACKEND_METAAPI',
      workerId: null,
      level: 'info',
      eventType: 'strategy_trade_executed',
      message: `${signal.reason} -> Executed #${orderResult.order.ticketNumber} ${signal.side.toUpperCase()} ${volume} ${symbol} @ ${orderResult.order.filledPrice ?? entryRef}`,
      details: {
        strategyCode: strategy.code,
        signalKey,
        ticketNumber: orderResult.order.ticketNumber,
        stopLoss,
        takeProfit,
        indicators: signal.indicators,
      },
    });

    await store.createJournalLog({
      userId: account.userId,
      accountId: account.id,
      source: 'BackendStrategyEngine',
      level: 'info',
      message: `Auto-trade [${strategy.code}]: ${signal.side.toUpperCase()} ${volume} ${symbol} #${orderResult.order.ticketNumber} @ ${orderResult.order.filledPrice ?? entryRef}`,
    });

    await store.createNotification({
      userId: account.userId,
      title: `Automated Trade Executed (${strategy.name})`,
      body: `#${orderResult.order.ticketNumber} ${signal.side.toUpperCase()} ${volume} ${symbol} @ ${orderResult.order.filledPrice ?? entryRef}`,
      category: 'trade',
    });

    wsHub.sendToUser(account.userId, { type: 'trade:update', accountId: account.id });
    wsHub.sendToUser(account.userId, { type: 'ea:update', accountId: account.id });

    return { traded: true, trailingUpdates };
  }

  private async applyTrailingStops(
    account: TradingAccountRecord,
    symbol: string,
    strategyCode: string,
    trailingPoints: number,
    digits: number,
    tickSize: number,
    bid: number,
    ask: number
  ): Promise<number> {
    const positions = await store.listPositionsByAccount(account.id);
    const adapter = getBrokerAdapter(account.adapterType);
    const dist = trailingPoints * tickSize;
    let updates = 0;

    for (const pos of positions) {
      if (pos.symbol !== symbol) continue;
      if (!pos.comment.includes(`AUTO:${strategyCode}`)) continue;

      if (pos.side === 'buy') {
        const targetSl = Number((bid - dist).toFixed(digits));
        if (bid - pos.openPrice > dist && (pos.stopLoss === null || targetSl > pos.stopLoss + tickSize)) {
          await adapter.modifyPosition({
            account,
            position: pos,
            stopLoss: targetSl,
            takeProfit: pos.takeProfit,
          });
          updates += 1;
        }
      } else {
        const targetSl = Number((ask + dist).toFixed(digits));
        if (pos.openPrice - ask > dist && (pos.stopLoss === null || targetSl < pos.stopLoss - tickSize)) {
          await adapter.modifyPosition({
            account,
            position: pos,
            stopLoss: targetSl,
            takeProfit: pos.takeProfit,
          });
          updates += 1;
        }
      }
    }
    return updates;
  }
}

export const strategyEngine = new BackendStrategyEngine();
