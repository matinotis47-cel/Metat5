import React, { useMemo, useState } from 'react';
import {
  Menu,
  Calendar,
  X,
  ArrowUpDown,
  RefreshCw,
  CandlestickChart,
  Inbox,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import type { HistoryDealClient } from '../../types/mt5';

type HistorySubTab = 'positions' | 'orders' | 'deals';
type PeriodKey = 'today' | 'week' | 'month' | '3months' | 'all';

export const HistoryScreen: React.FC = () => {
  const { history, orders, activeAccount, specs, setDrawerOpen } = useTerminal();
  const [subTab, setSubTab] = useState<HistorySubTab>('positions');
  const [period, setPeriod] = useState<PeriodKey>('all');
  const [symbolFilter, setSymbolFilter] = useState('ALL');
  const [sortAsc, setSortAsc] = useState(false);
  const [periodMenuOpen, setPeriodMenuOpen] = useState(false);
  const [symbolMenuOpen, setSymbolMenuOpen] = useState(false);
  const [selectedDeal, setSelectedDeal] = useState<HistoryDealClient | null>(null);

  const cutoffMs = useMemo(() => {
    const now = Date.now();
    if (period === 'today') return now - 86400000;
    if (period === 'week') return now - 7 * 86400000;
    if (period === 'month') return now - 30 * 86400000;
    if (period === '3months') return now - 90 * 86400000;
    return 0;
  }, [period]);

  const filteredDeals = useMemo(() => {
    const list = history.filter((h) => {
      if (new Date(h.closedAt).getTime() < cutoffMs) return false;
      if (symbolFilter !== 'ALL' && h.symbol !== symbolFilter) return false;
      return true;
    });
    return sortAsc ? [...list].reverse() : list;
  }, [history, cutoffMs, symbolFilter, sortAsc]);

  const filteredOrders = useMemo(() => {
    const list = orders.filter((o) => {
      if (new Date(o.createdAt).getTime() < cutoffMs) return false;
      if (symbolFilter !== 'ALL' && o.symbol !== symbolFilter) return false;
      return true;
    });
    return sortAsc ? [...list].reverse() : list;
  }, [orders, cutoffMs, symbolFilter, sortAsc]);

  const summary = useMemo(() => {
    const profit = filteredDeals.reduce((s, d) => s + d.profit, 0);
    const swap = filteredDeals.reduce((s, d) => s + d.swap, 0);
    const commission = filteredDeals.reduce((s, d) => s + d.commission, 0);
    return { profit, swap, commission };
  }, [filteredDeals]);

  const isEmpty =
    subTab === 'orders' ? filteredOrders.length === 0 : filteredDeals.length === 0;

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000]">
      {/* Exact Screenshot 222316 History Header */}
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
          <div className="px-2">
            <h1 className="text-[18px] font-medium text-slate-900 dark:text-white leading-tight">
              History
            </h1>
            <div className="text-[12px] text-slate-500 dark:text-[#8E9299] leading-tight">
              {symbolFilter === 'ALL' ? 'All symbols' : symbolFilter}
            </div>
          </div>
        </div>

        <div className="flex items-center">
          <button
            type="button"
            onClick={() => setSymbolFilter('ALL')}
            title="Reset filter"
            className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-700 dark:text-white"
          >
            <RefreshCw className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => setSortAsc((v) => !v)}
            title="Sort order"
            className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-700 dark:text-white"
          >
            <ArrowUpDown className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => {
              setSymbolMenuOpen(false);
              setPeriodMenuOpen((v) => !v);
            }}
            title="Period"
            className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-700 dark:text-white"
          >
            <Calendar className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => {
              setPeriodMenuOpen(false);
              setSymbolMenuOpen((v) => !v);
            }}
            title="Symbol filter"
            className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-700 dark:text-white"
          >
            <CandlestickChart className="w-[18px] h-[18px]" />
          </button>
        </div>
      </header>

      {/* MT5 POSITIONS | ORDERS | DEALS Tabs */}
      <div className="grid grid-cols-3 bg-white dark:bg-[#000000] border-b border-slate-200 dark:border-white/10 shrink-0">
        {(['positions', 'orders', 'deals'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setSubTab(t)}
            className={`h-10 text-[12px] font-semibold uppercase tracking-wide border-b-2 transition-colors ${
              subTab === t
                ? 'border-[#2196F3] text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-[#8E9299]'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Period Dropdown Sheet */}
      {periodMenuOpen && (
        <div className="mx-3 mt-2 bg-white dark:bg-[#232730] rounded-xl border border-slate-200 dark:border-white/10 divide-y divide-slate-100 dark:divide-white/5 text-sm">
          {[
            ['today', 'Today'],
            ['week', 'Last week'],
            ['month', 'Last month'],
            ['3months', 'Last 3 months'],
            ['all', 'All history'],
          ].map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              onClick={() => {
                setPeriod(val as PeriodKey);
                setPeriodMenuOpen(false);
              }}
              className={`w-full px-4 py-2.5 text-left ${
                period === val ? 'text-[#2196F3] font-semibold' : 'text-slate-800 dark:text-white'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      )}

      {/* Symbol Filter Sheet */}
      {symbolMenuOpen && (
        <div className="mx-3 mt-2 max-h-56 overflow-y-auto bg-white dark:bg-[#232730] rounded-xl border border-slate-200 dark:border-white/10 divide-y divide-slate-100 dark:divide-white/5 text-sm">
          <button
            type="button"
            onClick={() => {
              setSymbolFilter('ALL');
              setSymbolMenuOpen(false);
            }}
            className={`w-full px-4 py-2.5 text-left ${
              symbolFilter === 'ALL' ? 'text-[#2196F3] font-semibold' : 'text-slate-800 dark:text-white'
            }`}
          >
            All symbols
          </button>
          {Object.keys(specs).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setSymbolFilter(s);
                setSymbolMenuOpen(false);
              }}
              className={`w-full px-4 py-2.5 text-left ${
                symbolFilter === s ? 'text-[#2196F3] font-semibold' : 'text-slate-800 dark:text-white'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      <div className="flex-1 overflow-y-auto flex flex-col">
        {isEmpty ? (
          <div className="flex-1 flex flex-col items-center justify-center pb-14 text-center">
            <Inbox className="w-16 h-16 text-slate-300 dark:text-[#3A3E47] stroke-[1.5] mb-3" />
            <p className="text-[13px] text-slate-500 dark:text-[#8E9299]">Empty history</p>
          </div>
        ) : (
          <>
            <div className="px-3.5 py-2 space-y-1.5 text-[14px] border-b border-slate-100 dark:border-white/10">
              <div className="flex items-end">
                <span className="font-semibold text-slate-900 dark:text-white">Profit:</span>
                <span className="mt5-dotted-leader" />
                <span
                  className={`font-semibold tabular-nums ${
                    summary.profit >= 0 ? 'text-[#2196F3]' : 'text-[#EF5350]'
                  }`}
                >
                  {summary.profit.toFixed(2)}
                </span>
              </div>
              <div className="flex items-end">
                <span className="font-semibold text-slate-900 dark:text-white">Swap:</span>
                <span className="mt5-dotted-leader" />
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {summary.swap.toFixed(2)}
                </span>
              </div>
              <div className="flex items-end">
                <span className="font-semibold text-slate-900 dark:text-white">Commission:</span>
                <span className="mt5-dotted-leader" />
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {summary.commission.toFixed(2)}
                </span>
              </div>
              <div className="flex items-end">
                <span className="font-semibold text-slate-900 dark:text-white">Balance:</span>
                <span className="mt5-dotted-leader" />
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {activeAccount ? activeAccount.balance.toFixed(2) : '0.00'}
                </span>
              </div>
            </div>

            {subTab === 'orders' ? (
              <div className="divide-y divide-slate-100 dark:divide-white/10">
                {filteredOrders.map((o) => {
                  const digits = specs[o.symbol]?.digits ?? 5;
                  return (
                    <div key={o.id} className="px-3.5 py-2.5 flex items-center justify-between">
                      <div>
                        <div className="text-[14px] font-bold text-slate-900 dark:text-white">
                          {o.symbol},{' '}
                          <span className={o.side === 'buy' ? 'text-[#2196F3]' : 'text-[#EF5350]'}>
                            {o.type.replace('_', ' ')} {o.volume.toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono-num text-slate-500 dark:text-[#8E9299]">
                          #{o.ticketNumber} · {o.requestedPrice.toFixed(digits)} ·{' '}
                          {new Date(o.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold uppercase text-slate-400">
                        {o.status}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/10">
                {filteredDeals.map((d) => {
                  const digits = specs[d.symbol]?.digits ?? 5;
                  return (
                    <div
                      key={d.id}
                      onClick={() => setSelectedDeal(d)}
                      className="px-3.5 py-2.5 flex items-center justify-between cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5"
                    >
                      <div>
                        <div className="text-[14px] font-bold text-slate-900 dark:text-white">
                          {d.symbol},{' '}
                          <span className={d.side === 'buy' ? 'text-[#2196F3]' : 'text-[#EF5350]'}>
                            {d.side} {d.volume.toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono-num text-slate-500 dark:text-[#8E9299] mt-0.5">
                          {d.openPrice.toFixed(digits)} → {d.closePrice.toFixed(digits)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div
                          className={`text-[14px] font-bold tabular-nums ${
                            d.profit >= 0 ? 'text-[#2196F3]' : 'text-[#EF5350]'
                          }`}
                        >
                          {d.profit.toFixed(2)}
                        </div>
                        <div className="text-[10px] font-mono-num text-slate-400">
                          {new Date(d.closedAt).toLocaleDateString()}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Deal / Transaction Details Modal */}
      {selectedDeal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#232730] rounded-2xl border border-slate-200 dark:border-white/10 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Deal #{selectedDeal.dealTicket}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedDeal(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2 text-xs">
              {[
                ['Symbol', selectedDeal.symbol],
                ['Direction', `${selectedDeal.side.toUpperCase()} (${selectedDeal.volume} lots)`],
                ['Order Ticket', `#${selectedDeal.orderTicket}`],
                ['Position Ticket', `#${selectedDeal.positionTicket}`],
                ['Open Price', selectedDeal.openPrice],
                ['Close Price', selectedDeal.closePrice],
                ['Swap', selectedDeal.swap.toFixed(2)],
                ['Commission', selectedDeal.commission.toFixed(2)],
                ['Realized Profit', `${selectedDeal.profit.toFixed(2)}`],
                ['Opened', new Date(selectedDeal.openedAt).toLocaleString()],
                ['Closed', new Date(selectedDeal.closedAt).toLocaleString()],
              ].map(([k, v]) => (
                <div
                  key={String(k)}
                  className="flex justify-between py-1 border-b border-slate-100 dark:border-white/5"
                >
                  <span className="text-slate-500 dark:text-[#8E9299]">{k}</span>
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-white">{v}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
