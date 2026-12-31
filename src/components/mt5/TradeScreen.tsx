import React, { useMemo, useState } from 'react';
import {
  Menu,
  X,
  ArrowUpDown,
  TrendingUp,
  CreditCard,
  FilePlus2,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import type { PositionClient } from '../../types/mt5';

export const TradeScreen: React.FC = () => {
  const {
    activeAccount,
    syncDiagnostics,
    syncStale,
    positions,
    orders,
    quotes,
    specs,
    setDrawerOpen,
    setNewOrderSymbol,
    setSelectedSymbol,
    setActiveTab,
    setBrokerLoginOpen,
    setAccountManagerOpen,
    apiFetch,
    refreshTradingState,
    refreshAccounts,
    selectedSymbol,
  } = useTerminal();

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [actionPos, setActionPos] = useState<PositionClient | null>(null);
  const [modifyPos, setModifyPos] = useState<PositionClient | null>(null);
  const [slInput, setSlInput] = useState('');
  const [tpInput, setTpInput] = useState('');
  const [sortMode, setSortMode] = useState<'time' | 'symbol' | 'profit'>('time');
  const [sortOpen, setSortOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const livePositions = useMemo(() => {
    const mapped = positions.map((p) => {
      const q = quotes[p.symbol];
      const spec = specs[p.symbol];
      if (!q || !spec) return p;
      const current = p.side === 'buy' ? q.bid : q.ask;
      const diff = p.side === 'buy' ? current - p.openPrice : p.openPrice - current;
      let profitUsd = diff * p.volume * spec.contractSize;
      if (spec.quoteCurrency === 'JPY') {
        profitUsd /= quotes['USDJPY']?.bid || 150;
      } else if (spec.quoteCurrency === 'GBP') {
        profitUsd *= quotes['GBPUSD']?.bid || 1.27;
      } else if (spec.quoteCurrency === 'EUR') {
        profitUsd *= quotes['EURUSD']?.bid || 1.08;
      } else if (spec.quoteCurrency === 'CHF') {
        profitUsd /= quotes['USDCHF']?.bid || 0.88;
      } else if (spec.quoteCurrency === 'CAD') {
        profitUsd /= quotes['USDCAD']?.bid || 1.38;
      }
      return { ...p, currentPrice: current, profit: Number(profitUsd.toFixed(2)) };
    });

    if (sortMode === 'symbol') {
      return [...mapped].sort((a, b) => a.symbol.localeCompare(b.symbol));
    }
    if (sortMode === 'profit') {
      return [...mapped].sort((a, b) => b.profit - a.profit);
    }
    return mapped;
  }, [positions, quotes, specs, sortMode]);

  const totalFloating = useMemo(
    () => livePositions.reduce((s, p) => s + p.profit + p.swap + p.commission, 0),
    [livePositions]
  );

  const useAuthoritativeMetrics = Boolean(
    activeAccount && livePositions.length === 0 && activeAccount.walletSyncedAt
  );
  const liveEquity = activeAccount
    ? useAuthoritativeMetrics
      ? activeAccount.equity
      : activeAccount.balance + activeAccount.credit + totalFloating
    : 0;
  const liveFreeMargin = activeAccount
    ? useAuthoritativeMetrics
      ? activeAccount.freeMargin
      : liveEquity - activeAccount.margin
    : 0;
  const liveMarginLevel = activeAccount
    ? useAuthoritativeMetrics
      ? activeAccount.marginLevel
      : activeAccount.margin > 0
        ? (liveEquity / activeAccount.margin) * 100
        : 0
    : 0;

  const pendingOrders = useMemo(() => orders.filter((o) => o.status === 'pending'), [orders]);

  const openModifyModal = (pos: PositionClient) => {
    const digits = specs[pos.symbol]?.digits ?? 5;
    setModifyPos(pos);
    setSlInput(pos.stopLoss !== null ? pos.stopLoss.toFixed(digits) : '');
    setTpInput(pos.takeProfit !== null ? pos.takeProfit.toFixed(digits) : '');
    setError(null);
  };

  const handleModifySave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modifyPos) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/trading/positions/${modifyPos.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          stopLoss: slInput.trim() ? parseFloat(slInput) : null,
          takeProfit: tpInput.trim() ? parseFloat(tpInput) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Modify failed');
        return;
      }
      await refreshTradingState();
      setModifyPos(null);
    } finally {
      setBusy(false);
    }
  };

  const handleClosePosition = async (pos: PositionClient) => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/trading/positions/${pos.id}/close`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Close position failed');
        return;
      }
      await Promise.all([refreshTradingState(), refreshAccounts()]);
      setActionPos(null);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/trading/orders/${orderId}`, { method: 'DELETE' });
      if (res.ok) {
        await refreshTradingState();
      }
    } finally {
      setBusy(false);
    }
  };

  const summaryRows: Array<[string, string]> = activeAccount
    ? [
        ['Balance:', activeAccount.balance.toFixed(2)],
        ['Equity:', liveEquity.toFixed(2)],
        ...(activeAccount.margin > 0
          ? ([
              ['Margin:', activeAccount.margin.toFixed(2)],
              ['Free margin:', liveFreeMargin.toFixed(2)],
              ['Margin level (%):', liveMarginLevel.toFixed(2)],
            ] as Array<[string, string]>)
          : ([['Free margin:', liveFreeMargin.toFixed(2)]] as Array<[string, string]>)),
      ]
    : [];

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000]">
      {/* MT5 Trade Top Header (exact screenshot 222057) */}
      <header className="h-14 bg-white dark:bg-[#000000] px-2 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-800 dark:text-white lg:hidden"
            aria-label="Menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div>
            {livePositions.length > 0 ? (
              <>
                <div className="text-[12px] text-slate-500 dark:text-[#8E9299] leading-tight px-2">
                  Trade
                </div>
                <div
                  className={`text-[16px] font-bold leading-tight px-2 tabular-nums ${
                    totalFloating >= 0 ? 'text-[#2196F3]' : 'text-[#EF5350]'
                  }`}
                >
                  {totalFloating >= 0 ? '' : '-'}
                  {Math.abs(totalFloating).toFixed(2)} {activeAccount?.currency ?? 'USD'}
                </div>
              </>
            ) : (
              <h1 className="text-[19px] font-medium text-slate-900 dark:text-white px-2">
                Trade
              </h1>
            )}
          </div>
        </div>

        <div className="flex items-center">
          <button
            type="button"
            onClick={() => setAccountManagerOpen(true)}
            className="min-h-[44px] min-w-[42px] flex items-center justify-center text-slate-700 dark:text-white"
            aria-label="Accounts"
          >
            <CreditCard className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setSortOpen((v) => !v)}
            className="min-h-[44px] min-w-[42px] flex items-center justify-center text-slate-700 dark:text-white"
            aria-label="Sort positions"
          >
            <ArrowUpDown className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setNewOrderSymbol(selectedSymbol || Object.keys(specs)[0] || 'Step Index')}
            className="min-h-[44px] min-w-[42px] flex items-center justify-center text-slate-700 dark:text-white"
            aria-label="New Order"
          >
            <FilePlus2 className="w-5 h-5" />
          </button>
        </div>
      </header>

      {sortOpen && (
        <div className="mx-3 mb-2 bg-white dark:bg-[#1C2026] border border-slate-200 dark:border-white/10 rounded-xl p-2 flex items-center gap-2 text-xs">
          <span className="text-slate-400 px-2">Sort by:</span>
          {(['time', 'symbol', 'profit'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setSortMode(m);
                setSortOpen(false);
              }}
              className={`px-3 py-1 rounded-lg capitalize font-medium ${
                sortMode === m ? 'bg-[#2196F3] text-white' : 'text-slate-300'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {!activeAccount ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center pb-16">
            <TrendingUp className="w-10 h-10 text-slate-400 dark:text-[#6E737D] mb-3" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              No Trading Account Connected
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#8E9299] mt-1 max-w-xs">
              Connect a broker account to view balances and execute trades.
            </p>
            <button
              type="button"
              onClick={() => setBrokerLoginOpen(true)}
              className="mt-4 px-5 py-2.5 bg-[#2196F3] text-white text-xs font-semibold rounded-full"
            >
              Add Trading Account
            </button>
          </div>
        ) : (
          <>
            {/* Dotted-leader Balance / Equity / Free margin block (exact screenshot 222057) */}
            <div className="px-3.5 py-2 space-y-1.5 text-[14px] border-b border-slate-100 dark:border-white/10">
              {summaryRows.map(([label, val]) => (
                <div key={label} className="flex items-end">
                  <span className="font-semibold text-slate-900 dark:text-white">{label}</span>
                  <span className="mt5-dotted-leader" />
                  <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                    {val}
                  </span>
                </div>
              ))}
            </div>

            {activeAccount.adapterType === 'trade_deriv_cfd' &&
              (syncStale ||
                activeAccount.connectionStatus === 'error' ||
                activeAccount.connectionStatus === 'connecting') && (
                <div className="mx-3.5 mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
                  <span>
                    {activeAccount.connectionStatus === 'connecting'
                      ? 'Syncing with DERIV SVG LLC...'
                      : 'Syncing / Stale — showing last synced broker balance'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void refreshTradingState()}
                    className="shrink-0 font-semibold text-[#2196F3]"
                  >
                    Retry
                  </button>
                </div>
              )}

            {activeAccount.adapterType === 'trade_deriv_cfd' &&
              activeAccount.balance <= 0 &&
              (syncDiagnostics?.isPlaceholderAccountNumber ||
                !activeAccount.metat5AccountRef ||
                (syncDiagnostics?.fundedAccountId && syncDiagnostics.fundedAccountId !== activeAccount.id)) && (
                <div className="mx-3.5 mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium truncate">
                      {syncDiagnostics?.fundedAccountId && syncDiagnostics.fundedAccountId !== activeAccount.id
                        ? 'Funded CFD account available'
                        : 'Account balance not bound to funded CFD ref'}
                    </div>
                    <div className="font-mono-num text-[10px] opacity-80 truncate">
                      ref: {activeAccount.metat5AccountRef ?? 'unbound'} · source:{' '}
                      {syncDiagnostics?.balanceSource ?? activeAccount.balanceSource ?? 'local_unsynced_zero'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAccountManagerOpen(true)}
                    className="shrink-0 px-2.5 py-1 rounded-lg bg-[#2196F3] text-white text-[10px] font-semibold"
                  >
                    Accounts
                  </button>
                </div>
              )}

            {/* Open Positions */}
            {livePositions.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-white/10 border-b border-slate-100 dark:border-white/10">
                <div className="px-3.5 py-1.5 bg-slate-50 dark:bg-[#13161B] text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#8E9299]">
                  Positions
                </div>
                {livePositions.map((pos) => {
                  const digits = specs[pos.symbol]?.digits ?? 5;
                  const expanded = expandedId === pos.id;
                  return (
                    <div key={pos.id} className="px-3.5 py-2.5">
                      <div
                        onClick={() => setExpandedId(expanded ? null : pos.id)}
                        className="flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[14px] font-bold text-slate-900 dark:text-white">
                              {pos.symbol},
                            </span>
                            <span
                              className={`text-[13px] font-semibold ${
                                pos.side === 'buy' ? 'text-[#2196F3]' : 'text-[#EF5350]'
                              }`}
                            >
                              {pos.side} {pos.volume.toFixed(2)}
                            </span>
                          </div>
                          <div className="text-[12px] text-slate-500 dark:text-[#8E9299] tabular-nums mt-0.5">
                            {pos.openPrice.toFixed(digits)} → {pos.currentPrice.toFixed(digits)}
                          </div>
                        </div>

                        <div className="text-right">
                          <div
                            className={`text-[14px] font-bold tabular-nums ${
                              pos.profit >= 0 ? 'text-[#2196F3]' : 'text-[#EF5350]'
                            }`}
                          >
                            {pos.profit.toFixed(2)}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActionPos(pos);
                            }}
                            className="text-[11px] text-[#2196F3] font-medium mt-0.5"
                          >
                            Manage
                          </button>
                        </div>
                      </div>

                      {expanded && (
                        <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-white/10 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
                          <div className="flex justify-between">
                            <span className="text-slate-400">Ticket:</span>
                            <span className="tabular-nums text-slate-700 dark:text-slate-300">
                              #{pos.ticketNumber}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">Time:</span>
                            <span className="tabular-nums text-slate-700 dark:text-slate-300">
                              {new Date(pos.openedAt).toLocaleTimeString()}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">S / L:</span>
                            <span className="tabular-nums text-slate-700 dark:text-slate-300">
                              {pos.stopLoss !== null ? pos.stopLoss.toFixed(digits) : '—'}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">T / P:</span>
                            <span className="tabular-nums text-slate-700 dark:text-slate-300">
                              {pos.takeProfit !== null ? pos.takeProfit.toFixed(digits) : '—'}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">Swap:</span>
                            <span className="tabular-nums text-slate-700 dark:text-slate-300">
                              {pos.swap.toFixed(2)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">Commission:</span>
                            <span className="tabular-nums text-slate-700 dark:text-slate-300">
                              {pos.commission.toFixed(2)}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pending Orders */}
            {pendingOrders.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-white/10">
                <div className="px-3.5 py-1.5 bg-slate-50 dark:bg-[#13161B] text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#8E9299]">
                  Orders
                </div>
                {pendingOrders.map((ord) => {
                  const digits = specs[ord.symbol]?.digits ?? 5;
                  return (
                    <div key={ord.id} className="px-3.5 py-2.5 flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[14px] font-bold text-slate-900 dark:text-white">
                            {ord.symbol},
                          </span>
                          <span
                            className={`text-[13px] font-semibold ${
                              ord.side === 'buy' ? 'text-[#2196F3]' : 'text-[#EF5350]'
                            }`}
                          >
                            {ord.type.replace('_', ' ')} {ord.volume.toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[12px] text-slate-500 dark:text-[#8E9299] tabular-nums mt-0.5">
                          at {ord.requestedPrice.toFixed(digits)} · #{ord.ticketNumber}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCancelOrder(ord.id)}
                        className="px-3 py-1.5 text-xs font-semibold text-[#EF5350] border border-[#EF5350]/40 rounded-lg"
                      >
                        Cancel
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Position Action Sheet */}
      {actionPos && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setActionPos(null)}
        >
          <div
            className="w-full sm:max-w-sm bg-white dark:bg-[#1C2026] rounded-t-2xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-white/10 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  #{actionPos.ticketNumber} · {actionPos.symbol}
                </div>
                <div className="text-xs font-mono-num text-slate-500">
                  {actionPos.side.toUpperCase()} {actionPos.volume} · Profit:{' '}
                  <span className={actionPos.profit >= 0 ? 'text-[#2196F3]' : 'text-[#EF5350]'}>
                    {actionPos.profit.toFixed(2)}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActionPos(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-white/5">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleClosePosition(actionPos)}
                className="w-full px-4 py-3.5 text-left text-sm font-semibold text-[#EF5350] hover:bg-white/5"
              >
                Close position ({actionPos.profit >= 0 ? '+' : ''}
                {actionPos.profit.toFixed(2)})
              </button>
              <button
                type="button"
                onClick={() => {
                  const p = actionPos;
                  setActionPos(null);
                  openModifyModal(p);
                }}
                className="w-full px-4 py-3.5 text-left text-sm font-medium text-slate-900 dark:text-white hover:bg-white/5"
              >
                Modify position
              </button>
              <button
                type="button"
                onClick={() => {
                  const sym = actionPos.symbol;
                  setActionPos(null);
                  setSelectedSymbol(sym);
                  setActiveTab('chart');
                }}
                className="w-full px-4 py-3.5 text-left text-sm font-medium text-slate-900 dark:text-white hover:bg-white/5"
              >
                Chart
              </button>
              <button
                type="button"
                onClick={() => {
                  const sym = actionPos.symbol;
                  setActionPos(null);
                  setNewOrderSymbol(sym);
                }}
                className="w-full px-4 py-3.5 text-left text-sm font-medium text-slate-900 dark:text-white hover:bg-white/5"
              >
                New order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modify Position SL/TP Modal */}
      {modifyPos && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleModifySave}
            className="w-full max-w-sm bg-white dark:bg-[#232730] rounded-2xl border border-slate-200 dark:border-white/10 p-4 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Modify #{modifyPos.ticketNumber}
              </h3>
              <button
                type="button"
                onClick={() => setModifyPos(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#EF5350] mb-1">Stop Loss</label>
                <input
                  type="number"
                  step="any"
                  value={slInput}
                  onChange={(e) => setSlInput(e.target.value)}
                  placeholder="Not set"
                  className="w-full h-11 px-3 font-mono-num text-sm bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/15 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#26A69A] mb-1">Take Profit</label>
                <input
                  type="number"
                  step="any"
                  value={tpInput}
                  onChange={(e) => setTpInput(e.target.value)}
                  placeholder="Not set"
                  className="w-full h-11 px-3 font-mono-num text-sm bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/15 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {error && <p className="text-xs text-[#EF5350]">{error}</p>}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 bg-[#2196F3] text-white text-sm font-semibold rounded-full"
            >
              {busy ? 'Modifying...' : 'Modify'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
