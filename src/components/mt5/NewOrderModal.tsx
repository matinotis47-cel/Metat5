import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Minus, Plus } from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import {
  calculateAccountLiveMetrics,
  calculateEstimatedMarginUsd,
  clampLotSize,
  getVolumePrecision,
} from '../../utils/mt5Math';

type ExecutionType = 'market' | 'buy_limit' | 'sell_limit' | 'buy_stop' | 'sell_stop';

export const NewOrderModal: React.FC = () => {
  const {
    newOrderSymbol,
    setNewOrderSymbol,
    specs,
    quotes,
    positions,
    activeAccount,
    user,
    apiFetch,
    refreshTradingState,
    refreshAccounts,
    setBrokerLoginOpen,
  } = useTerminal();

  const [symbol, setSymbol] = useState(newOrderSymbol || 'Volatility 75 Index');
  const [execType, setExecType] = useState<ExecutionType>('market');
  const [volume, setVolume] = useState<number>(user?.preferences?.defaultLotSize ?? 0.1);
  const [priceStr, setPriceStr] = useState<string>('');
  const [slStr, setSlStr] = useState<string>('');
  const [tpStr, setTpStr] = useState<string>('');
  const [deviation, setDeviation] = useState<number>(user?.preferences?.defaultDeviation ?? 10);

  useEffect(() => {
    if (newOrderSymbol) {
      setSymbol(newOrderSymbol);
      setSlStr('');
      setTpStr('');
    }
  }, [newOrderSymbol]);
  const [comment, setComment] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorDiagnostics, setErrorDiagnostics] = useState<{
    executionEngine?: string;
    liveApproved?: boolean;
    connectionStatus?: string;
    blockReasons?: string[];
  } | null>(null);

  const accountDiagnostics = useMemo(() => {
    if (!activeAccount || activeAccount.adapterType !== 'trade_deriv_cfd') return null;
    const notes: string[] = [];
    if (activeAccount.connectionStatus !== 'connected') {
      notes.push(`Account status is '${activeAccount.connectionStatus}'.`);
    }
    if (!activeAccount.metat5AccountRef) {
      notes.push('Missing metat5_account_ref binding.');
    }
    if (!activeAccount.cfdAccountId) {
      notes.push('Missing cfd_account_id binding.');
    }
    if ((activeAccount.executionEngine ?? 'NONE') === 'NONE') {
      notes.push("execution_engine is 'NONE' (no automated engine assigned).");
    }
    if (activeAccount.liveApproved === false) {
      notes.push('live_approved is false.');
    }
    return notes.length > 0 ? notes : null;
  }, [activeAccount]);

  const spec = specs[symbol];
  const quote = quotes[symbol];
  const digits = spec?.digits ?? 5;
  const lotPrecision = getVolumePrecision(spec?.volumeStep ?? 0.01);
  const lotStep = spec?.volumeStep ?? 0.01;
  const lotMin = spec?.minVolume ?? 0.01;
  const lotMax = spec?.maxVolume ?? 100;

  useEffect(() => {
    if (spec) {
      setVolume((prev) => clampLotSize(prev, spec));
    }
  }, [symbol, spec]);

  const stepLot = (delta: number) => {
    setVolume((prev) => clampLotSize(prev + delta, spec));
  };

  const adjustSl = (delta: number) => {
    const base = slStr ? parseFloat(slStr) : quote?.bid ?? 1;
    const step = (spec?.tickSize ?? 0.0001) * 10;
    setSlStr((base + delta * step).toFixed(digits));
  };

  const adjustTp = (delta: number) => {
    const base = tpStr ? parseFloat(tpStr) : quote?.ask ?? 1;
    const step = (spec?.tickSize ?? 0.0001) * 10;
    setTpStr((base + delta * step).toFixed(digits));
  };

  const liveFreeMargin = useMemo(() => {
    if (!activeAccount) return 0;
    return calculateAccountLiveMetrics({
      balance: activeAccount.balance,
      credit: activeAccount.credit,
      margin: activeAccount.margin,
      authoritativeEquity: activeAccount.equity,
      authoritativeFreeMargin: activeAccount.freeMargin,
      authoritativeMarginLevel: activeAccount.marginLevel,
      useAuthoritativeWhenFlat: Boolean(activeAccount.walletSyncedAt),
      positions,
      quotes,
      specs,
    }).freeMargin;
  }, [activeAccount, positions, quotes, specs]);

  const estimatedMargin = useMemo(() => {
    if (!spec || !quote || !activeAccount) return 0;
    return calculateEstimatedMarginUsd({
      volume,
      price: quote.ask,
      leverage: activeAccount.leverage,
      spec,
      quotes,
    });
  }, [spec, quote, volume, activeAccount, quotes]);

  const submitOrder = async (side: 'buy' | 'sell') => {
    if (!activeAccount) {
      setNewOrderSymbol(null);
      setBrokerLoginOpen(true);
      return;
    }
    setError(null);
    setErrorDiagnostics(null);
    setSubmitting(true);
    try {
      const requestedPrice =
        execType === 'market'
          ? side === 'buy'
            ? quote?.ask
            : quote?.bid
          : parseFloat(priceStr);

      if (execType !== 'market' && (!requestedPrice || Number.isNaN(requestedPrice))) {
        setError('Enter a valid execution price for the pending order.');
        setSubmitting(false);
        return;
      }

      const res = await apiFetch('/api/trading/orders', {
        method: 'POST',
        body: JSON.stringify({
          accountId: activeAccount.id,
          symbol,
          side,
          type: execType,
          volume,
          requestedPrice,
          stopLoss: slStr ? parseFloat(slStr) : null,
          takeProfit: tpStr ? parseFloat(tpStr) : null,
          deviation,
          comment,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Order rejected.');
        setErrorDiagnostics(data.diagnostics ?? null);
        return;
      }
      await Promise.all([refreshTradingState(), refreshAccounts()]);
      setNewOrderSymbol(null);
    } catch {
      setError('Failed to send order to server.');
    } finally {
      setSubmitting(false);
    }
  };

  const isBuyPending = execType === 'buy_limit' || execType === 'buy_stop';

  return (
    <div className="fixed inset-0 z-50 bg-white dark:bg-[#000000] flex flex-col">
      <header className="h-14 bg-white dark:bg-[#000000] border-b border-slate-200 dark:border-white/10 px-2 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setNewOrderSymbol(null)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 dark:text-white"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="text-base font-bold bg-transparent text-slate-900 dark:text-white focus:outline-none"
            >
              {Object.values(specs).map((s) => (
                <option key={s.symbol} value={s.symbol} className="bg-white dark:bg-[#1C2026]">
                  {s.symbol}
                </option>
              ))}
            </select>
            <div className="text-[11px] text-slate-500 dark:text-[#8E9299]">{spec?.description}</div>
          </div>
        </div>
        {activeAccount && (
          <div className="text-right pr-2 text-xs font-mono-num">
            <div className="text-slate-500 dark:text-[#8E9299]">Free Margin</div>
            <div className="font-semibold text-slate-900 dark:text-white">
              ${liveFreeMargin.toFixed(2)}
            </div>
          </div>
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-4 max-w-lg w-full mx-auto space-y-4">
        {/* Execution Type */}
        <div className="bg-white dark:bg-[#13161B] border border-slate-200 dark:border-white/10 rounded-xl p-3">
          <select
            value={execType}
            onChange={(e) => {
              const next = e.target.value as ExecutionType;
              setExecType(next);
              if (next !== 'market' && quote) {
                setPriceStr(
                  (next.startsWith('buy') ? quote.ask : quote.bid).toFixed(digits)
                );
              }
            }}
            className="w-full h-10 bg-transparent text-sm font-semibold text-center text-slate-900 dark:text-white focus:outline-none"
          >
            <option value="market" className="bg-white dark:bg-[#1C2026]">Instant Execution</option>
            <option value="buy_limit" className="bg-white dark:bg-[#1C2026]">Buy Limit</option>
            <option value="sell_limit" className="bg-white dark:bg-[#1C2026]">Sell Limit</option>
            <option value="buy_stop" className="bg-white dark:bg-[#1C2026]">Buy Stop</option>
            <option value="sell_stop" className="bg-white dark:bg-[#1C2026]">Sell Stop</option>
          </select>
        </div>

        {/* Lot Size Stepper (MT5 signature row, respects exact Deriv min/max/step) */}
        <div className="bg-white dark:bg-[#1A1F29] border border-slate-200 dark:border-slate-800 rounded-xl p-3">
          <div className="text-[11px] text-slate-500 text-center mb-1.5">
            Volume (Lots · min {lotMin}, step {lotStep})
          </div>
          <div className="flex items-center justify-between gap-1">
            {[-Number((lotStep * 50).toFixed(lotPrecision)), -Number((lotStep * 10).toFixed(lotPrecision)), -lotStep].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => stepLot(d)}
                className="h-10 px-2 rounded-lg text-xs font-mono-num font-semibold text-[#1E88E5] hover:bg-blue-50 dark:hover:bg-blue-950/30"
              >
                {d}
              </button>
            ))}
            <input
              type="number"
              step={lotStep}
              min={lotMin}
              max={lotMax}
              value={volume}
              onChange={(e) => setVolume(clampLotSize(Number(e.target.value) || lotMin, spec))}
              className="w-20 h-10 text-center text-base font-mono-num font-bold bg-slate-50 dark:bg-slate-900 rounded-lg text-slate-900 dark:text-white"
            />
            {[lotStep, Number((lotStep * 10).toFixed(lotPrecision)), Number((lotStep * 50).toFixed(lotPrecision))].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => stepLot(d)}
                className="h-10 px-2 rounded-lg text-xs font-mono-num font-semibold text-[#1E88E5] hover:bg-blue-50 dark:hover:bg-blue-950/30"
              >
                +{d}
              </button>
            ))}
          </div>
        </div>

        {/* Live Bid / Ask Split Banner */}
        {quote && (
          <div className="grid grid-cols-2 gap-4 py-2 text-center">
            <div>
              <div className="text-[11px] text-slate-500">BID</div>
              <div className="text-2xl font-mono-num font-bold text-[#E53935]">
                {quote.bid.toFixed(digits)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">ASK</div>
              <div className="text-2xl font-mono-num font-bold text-[#1E88E5]">
                {quote.ask.toFixed(digits)}
              </div>
            </div>
          </div>
        )}

        {/* Pending Price + SL / TP */}
        <div className="bg-white dark:bg-[#1A1F29] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3.5">
          {execType !== 'market' && (
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">Order Price</label>
              <input
                type="number"
                step={spec?.tickSize ?? 0.00001}
                value={priceStr}
                onChange={(e) => setPriceStr(e.target.value)}
                className="w-full h-11 px-3 font-mono-num text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#E53935] mb-1">Stop Loss</label>
              <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden bg-slate-50 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => adjustSl(-1)}
                  className="h-11 px-2.5 text-slate-600 dark:text-slate-300"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <input
                  type="number"
                  step={spec?.tickSize ?? 0.00001}
                  value={slStr}
                  onChange={(e) => setSlStr(e.target.value)}
                  placeholder="Not set"
                  className="w-full h-11 text-center text-xs font-mono-num bg-transparent text-slate-900 dark:text-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => adjustSl(1)}
                  className="h-11 px-2.5 text-slate-600 dark:text-slate-300"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-emerald-600 dark:text-emerald-400 mb-1">
                Take Profit
              </label>
              <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden bg-slate-50 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => adjustTp(-1)}
                  className="h-11 px-2.5 text-slate-600 dark:text-slate-300"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <input
                  type="number"
                  step={spec?.tickSize ?? 0.00001}
                  value={tpStr}
                  onChange={(e) => setTpStr(e.target.value)}
                  placeholder="Not set"
                  className="w-full h-11 text-center text-xs font-mono-num bg-transparent text-slate-900 dark:text-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => adjustTp(1)}
                  className="h-11 px-2.5 text-slate-600 dark:text-slate-300"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-slate-500 mb-1">Deviation (pts)</label>
              <input
                type="number"
                min={0}
                max={500}
                value={deviation}
                onChange={(e) => setDeviation(Number(e.target.value) || 0)}
                className="w-full h-10 px-3 font-mono-num bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Est. Margin</label>
              <div className="h-10 px-3 flex items-center font-mono-num font-semibold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white">
                ${estimatedMargin.toFixed(2)}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Comment</label>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Optional order comment"
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {accountDiagnostics && (
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 space-y-1">
            <div className="font-semibold">Account Execution Status</div>
            <div>{accountDiagnostics.join(' ')}</div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-1">
            <div>{error}</div>
            {errorDiagnostics && (
              <div className="text-[11px] opacity-90 font-mono-num">
                engine={errorDiagnostics.executionEngine ?? 'NONE'} · live_approved=
                {String(Boolean(errorDiagnostics.liveApproved))} · status=
                {errorDiagnostics.connectionStatus ?? 'unknown'}
                {errorDiagnostics.blockReasons && errorDiagnostics.blockReasons.length > 0
                  ? ` · reasons=${errorDiagnostics.blockReasons.join(', ')}`
                  : ''}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Action Buttons */}
      <div className="p-3 bg-white dark:bg-[#1A1F29] border-t border-slate-200 dark:border-slate-800 shrink-0 pb-safe">
        <div className="max-w-lg mx-auto">
          {execType === 'market' ? (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitOrder('sell')}
                className="h-12 bg-[#E53935] hover:bg-red-600 disabled:opacity-60 text-white rounded-xl font-bold text-sm"
              >
                SELL by Market
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitOrder('buy')}
                className="h-12 bg-[#1E88E5] hover:bg-blue-600 disabled:opacity-60 text-white rounded-xl font-bold text-sm"
              >
                BUY by Market
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => submitOrder(isBuyPending ? 'buy' : 'sell')}
              className="w-full h-12 bg-[#1E88E5] hover:bg-blue-600 disabled:opacity-60 text-white rounded-xl font-bold text-sm"
            >
              {submitting ? 'Placing Order...' : `Place ${execType.replace('_', ' ').toUpperCase()}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
