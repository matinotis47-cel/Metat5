import React, { useMemo, useState } from 'react';
import {
  Menu,
  Plus,
  Pencil,
  Check,
  Trash2,
  X,
  CandlestickChart,
  ShoppingBag,
  Info,
  Layers,
  ArrowLeft,
  Search,
  Home,
  ChevronRight,
  CopyCheck,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import type { LiveQuoteClient, SymbolSpecClient } from '../../types/mt5';

function splitMt5Price(price: number, digits: number) {
  const formatted = price.toFixed(digits);
  if (digits >= 4) {
    const pipette = formatted.slice(-2);
    const pips = formatted.slice(-4, -2);
    const prefix = formatted.slice(0, -4);
    return { prefix, pips, pipette };
  }
  if (digits === 3) {
    const pipette = formatted.slice(-1);
    const pips = formatted.slice(-3, -1);
    const prefix = formatted.slice(0, -3);
    return { prefix, pips, pipette };
  }
  if (digits === 2) {
    const pips = formatted.slice(-2);
    const prefix = formatted.slice(0, -2);
    return { prefix, pips, pipette: '' };
  }
  // 1 digit (e.g. Step Index 7312.3)
  return { prefix: '', pips: formatted, pipette: '' };
}

const SYMBOL_BADGE_COLORS: Record<string, string> = {
  S: 'bg-[#8E4448]',
  B: 'bg-[#6D5E38]',
  C: 'bg-[#584373]',
  V: 'bg-[#376E6F]',
  E: 'bg-[#1976D2]',
  G: 'bg-[#2E7D32]',
  U: 'bg-[#1565C0]',
  A: 'bg-[#00838F]',
  X: 'bg-[#B45309]',
  BTC: 'bg-[#D97706]',
  ETH: 'bg-[#4F46E5]',
  SOL: 'bg-[#0D9488]',
};

function getSymbolBadgeColor(sym: string): string {
  if (sym.startsWith('BTC')) return SYMBOL_BADGE_COLORS.BTC;
  if (sym.startsWith('ETH')) return SYMBOL_BADGE_COLORS.ETH;
  if (sym.startsWith('SOL')) return SYMBOL_BADGE_COLORS.SOL;
  const ch = sym.charAt(0).toUpperCase();
  return SYMBOL_BADGE_COLORS[ch] ?? 'bg-[#37474F]';
}

const Mt5PriceDisplay: React.FC<{
  price: number;
  digits: number;
  direction: 'up' | 'down' | 'flat';
}> = ({ price, digits, direction }) => {
  const { prefix, pips, pipette } = splitMt5Price(price, digits);
  const colorClass =
    direction === 'up'
      ? 'text-[#2196F3]'
      : direction === 'down'
        ? 'text-[#EF5350]'
        : 'text-[#2196F3]';

  return (
    <span className={`font-sans font-medium leading-none inline-flex items-baseline tabular-nums ${colorClass}`}>
      {prefix && <span className="text-[14px]">{prefix}</span>}
      <span className="text-[19px] font-semibold tracking-tight">{pips}</span>
      {pipette && <span className="text-[11px] -translate-y-2 ml-[1px] font-semibold">{pipette}</span>}
    </span>
  );
};

export const QuotesScreen: React.FC = () => {
  const {
    user,
    specs,
    quotes,
    accounts,
    activeAccount,
    setDrawerOpen,
    setSelectedSymbol,
    setActiveTab,
    setNewOrderSymbol,
    updatePreferences,
    apiFetch,
    refreshTradingState,
    refreshAccounts,
    setBrokerLoginOpen,
    recordQuotesAdminTap,
  } = useTerminal();

  const [editMode, setEditMode] = useState(false);
  const [checkedForDelete, setCheckedForDelete] = useState<Record<string, boolean>>({});
  const [addSymbolOpen, setAddSymbolOpen] = useState(false);
  const [symbolSearch, setSymbolSearch] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [actionSymbol, setActionSymbol] = useState<string | null>(null);
  const [propertiesSymbol, setPropertiesSymbol] = useState<string | null>(null);
  const [domSymbol, setDomSymbol] = useState<string | null>(null);
  const [domLot, setDomLot] = useState(0.1);
  const [domBusy, setDomBusy] = useState(false);
  const [domError, setDomError] = useState<string | null>(null);

  const advancedMode = user?.preferences?.advancedQuotes ?? true;
  const showLogos = user?.preferences?.symbolLogos ?? true;
  const watchlist = user?.watchlistSymbols ?? Object.keys(specs);

  const allSpecs = useMemo(() => Object.values(specs), [specs]);

  const categories = useMemo(() => {
    const groups: Record<string, SymbolSpecClient[]> = {};
    for (const s of allSpecs) {
      if (watchlist.includes(s.symbol)) continue;
      if (!groups[s.category]) groups[s.category] = [];
      groups[s.category].push(s);
    }
    return groups;
  }, [allSpecs, watchlist]);

  const searchResults = useMemo(() => {
    const q = symbolSearch.trim().toLowerCase();
    if (!q) return [];
    return allSpecs.filter(
      (s) =>
        !watchlist.includes(s.symbol) &&
        (s.symbol.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
    );
  }, [allSpecs, watchlist, symbolSearch]);

  const handleAddSymbol = async (symbol: string) => {
    if (watchlist.includes(symbol)) return;
    const next = [...watchlist, symbol];
    await updatePreferences({}, next);
  };

  const handleDeleteSelected = async () => {
    const selectedKeys = Object.keys(checkedForDelete).filter((k) => checkedForDelete[k]);
    if (selectedKeys.length === 0) return;
    const next = watchlist.filter((s) => !checkedForDelete[s]);
    setCheckedForDelete({});
    await updatePreferences({}, next);
  };

  const handleMoveSymbol = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= watchlist.length) return;
    const next = [...watchlist];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    await updatePreferences({}, next);
  };

  const activeSpec: SymbolSpecClient | undefined = propertiesSymbol
    ? specs[propertiesSymbol]
    : domSymbol
      ? specs[domSymbol]
      : undefined;
  const activeDomQuote: LiveQuoteClient | undefined = domSymbol ? quotes[domSymbol] : undefined;

  const executeDomOrder = async (side: 'buy' | 'sell') => {
    if (!activeAccount || !domSymbol) {
      setBrokerLoginOpen(true);
      return;
    }
    setDomError(null);
    setDomBusy(true);
    try {
      const res = await apiFetch('/api/trading/orders', {
        method: 'POST',
        body: JSON.stringify({
          accountId: activeAccount.id,
          symbol: domSymbol,
          side,
          type: 'market',
          volume: domLot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDomError(data.error || 'Order rejected.');
        return;
      }
      await Promise.all([refreshTradingState(), refreshAccounts()]);
    } catch {
      setDomError('Network error while sending order.');
    } finally {
      setDomBusy(false);
    }
  };

  // Full-screen "Add symbol" view (exact screenshot 221725)
  if (addSymbolOpen) {
    return (
      <div className="flex flex-col h-full bg-white dark:bg-[#000000]">
        <header className="h-14 bg-white dark:bg-[#000000] px-2 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (selectedFolder) {
                setSelectedFolder(null);
              } else {
                setAddSymbolOpen(false);
                setSymbolSearch('');
              }
            }}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-800 dark:text-white"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[18px] font-medium text-slate-900 dark:text-white">
            {selectedFolder ? selectedFolder : 'Add symbol'}
          </h1>
        </header>

        <div className="px-3 pb-2 border-b border-slate-200 dark:border-white/10">
          <div className="flex items-center gap-3 px-2 h-11">
            <Search className="w-5 h-5 text-slate-400 shrink-0" />
            <input
              type="text"
              value={symbolSearch}
              onChange={(e) => setSymbolSearch(e.target.value)}
              placeholder="Find symbols"
              autoFocus
              className="flex-1 bg-transparent text-[15px] text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none"
            />
            {symbolSearch && (
              <button
                type="button"
                onClick={() => setSymbolSearch('')}
                className="text-slate-400 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="pt-1 pb-1 flex items-center gap-2 text-xs text-slate-400">
            <Home className="w-4 h-4" />
            {selectedFolder && (
              <>
                <ChevronRight className="w-3.5 h-3.5" />
                <span className="text-slate-200">{selectedFolder}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {symbolSearch.trim().length > 0 ? (
            searchResults.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center pb-20 text-center">
                <div className="text-[64px] font-light text-slate-400 dark:text-[#6E737D] leading-none mb-3">
                  $
                </div>
                <p className="text-xs text-slate-500 dark:text-[#8E9299]">Nothing found</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/5">
                {searchResults.map((s) => (
                  <button
                    key={s.symbol}
                    type="button"
                    onClick={() => void handleAddSymbol(s.symbol)}
                    className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-white/5"
                  >
                    <div>
                      <div className="text-[15px] font-semibold text-slate-900 dark:text-white">
                        {s.symbol}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-[#8E9299]">{s.description}</div>
                    </div>
                    <Plus className="w-5 h-5 text-[#2196F3]" />
                  </button>
                ))}
              </div>
            )
          ) : selectedFolder ? (
            <div className="divide-y divide-slate-100 dark:divide-white/5">
              {(categories[selectedFolder] ?? []).length === 0 ? (
                <div className="h-64 flex flex-col items-center justify-center text-center">
                  <div className="text-[64px] font-light text-slate-400 dark:text-[#6E737D] leading-none mb-3">
                    $
                  </div>
                  <p className="text-xs text-slate-500 dark:text-[#8E9299]">Nothing found</p>
                </div>
              ) : (
                (categories[selectedFolder] ?? []).map((s) => (
                  <button
                    key={s.symbol}
                    type="button"
                    onClick={() => void handleAddSymbol(s.symbol)}
                    className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-white/5"
                  >
                    <div>
                      <div className="text-[15px] font-semibold text-slate-900 dark:text-white">
                        {s.symbol}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-[#8E9299]">{s.description}</div>
                    </div>
                    <Plus className="w-5 h-5 text-[#2196F3]" />
                  </button>
                ))
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-white/5">
              {Object.keys(categories).length === 0 ? (
                <div className="h-80 flex flex-col items-center justify-center text-center">
                  <div className="text-[64px] font-light text-slate-400 dark:text-[#6E737D] leading-none mb-3">
                    $
                  </div>
                  <p className="text-xs text-slate-500 dark:text-[#8E9299]">Nothing found</p>
                </div>
              ) : (
                Object.entries(categories).map(([cat, items]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedFolder(cat)}
                    className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-white/5"
                  >
                    <div className="flex items-center gap-3">
                      <Layers className="w-5 h-5 text-[#2196F3]" />
                      <div>
                        <div className="text-[15px] font-medium text-slate-900 dark:text-white">{cat}</div>
                        <div className="text-xs text-slate-500 dark:text-[#8E9299]">
                          {items.length} available symbol{items.length !== 1 ? 's' : ''}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-500" />
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Exact MT5 Quotes Header (normal vs edit mode)
  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000]">
      <header className="h-14 bg-white dark:bg-[#000000] px-2 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-800 dark:text-white lg:hidden"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          {!editMode && (
            <h1
              onClick={recordQuotesAdminTap}
              className="text-[19px] font-medium text-slate-900 dark:text-white px-2 select-none cursor-default"
            >
              Quotes
            </h1>
          )}
        </div>

        {editMode ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleDeleteSelected()}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 dark:text-slate-300"
              aria-label="Delete selected symbols"
            >
              <Trash2 className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                const next: Record<string, boolean> = {};
                const allChecked = watchlist.every((s) => checkedForDelete[s]);
                if (!allChecked) {
                  watchlist.forEach((s) => {
                    next[s] = true;
                  });
                }
                setCheckedForDelete(next);
              }}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 dark:text-slate-300"
              aria-label="Select all"
            >
              <CopyCheck className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditMode(false);
                setCheckedForDelete({});
              }}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#2196F3]"
              aria-label="Done editing"
            >
              <Check className="w-5 h-5" />
            </button>
          </div>
        ) : (
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setAddSymbolOpen(true)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-800 dark:text-white"
              aria-label="Add symbol"
            >
              <Plus className="w-6 h-6 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={() => setEditMode(true)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-800 dark:text-white"
              aria-label="Edit watchlist"
            >
              <Pencil className="w-[18px] h-[18px]" />
            </button>
          </div>
        )}
      </header>

      {/* No trading accounts empty state (exact screenshot 221730) */}
      {accounts.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center pb-14">
          <button
            type="button"
            onClick={() => setBrokerLoginOpen(true)}
            className="w-12 h-12 rounded-full border-2 border-[#2196F3] flex items-center justify-center text-[#2196F3] mb-4"
            aria-label="Add trading account"
          >
            <Plus className="w-6 h-6" />
          </button>
          <p className="text-[14px] text-slate-600 dark:text-[#D1D5DB] mb-4">
            No trading accounts to show
          </p>
          <button
            type="button"
            onClick={() => setBrokerLoginOpen(true)}
            className="px-6 py-2.5 rounded-full bg-[#2196F3] hover:bg-[#1E88E5] text-white text-[14px] font-medium"
          >
            Add Trading Account
          </button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          {watchlist.map((sym, idx) => {
            const q = quotes[sym];
            const spec = specs[sym];
            if (!q || !spec) return null;
            const timeStr = new Date(q.timestamp).toLocaleTimeString([], {
              hour12: false,
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });
            const pointsDelta = Math.round((q.bid - q.open) / spec.tickSize);
            const pctStr = `${q.changePct.toFixed(2)}%`;
            const ptsStr = `${pointsDelta >= 0 ? '+' : ''}${pointsDelta}`;
            const isPositive = q.changePct >= 0;

            return (
              <div
                key={sym}
                onClick={() => {
                  if (editMode) {
                    setCheckedForDelete((prev) => ({ ...prev, [sym]: !prev[sym] }));
                  } else {
                    setActionSymbol(sym);
                  }
                }}
                className="px-3.5 py-2 flex items-center justify-between gap-2 active:bg-slate-100 dark:active:bg-white/5 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  {editMode && (
                    <input
                      type="checkbox"
                      checked={Boolean(checkedForDelete[sym])}
                      onChange={() =>
                        setCheckedForDelete((prev) => ({ ...prev, [sym]: !prev[sym] }))
                      }
                      onClick={(e) => e.stopPropagation()}
                      className="w-4 h-4 accent-[#2196F3] shrink-0"
                    />
                  )}
                  {showLogos && (
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 ${getSymbolBadgeColor(
                        sym
                      )}`}
                    >
                      {sym.charAt(0)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    {advancedMode && (
                      <div className="flex items-center gap-1.5 text-[11px] leading-tight">
                        <span className={isPositive ? 'text-[#2196F3]' : 'text-[#EF5350]'}>
                          {pctStr}
                        </span>
                        <span className="text-slate-400 dark:text-[#8E9299]">{ptsStr}</span>
                      </div>
                    )}
                    <div className="text-[15px] font-bold text-slate-900 dark:text-white leading-tight truncate">
                      {sym}
                    </div>
                    {advancedMode ? (
                      <div className="flex items-center gap-2 text-[11px] text-slate-400 dark:text-[#8E9299] leading-tight mt-0.5 tabular-nums">
                        <span>{timeStr}</span>
                        <span className="inline-flex items-center gap-1">
                          <span className="inline-block w-3 h-2 border-y border-x border-current rounded-[1px] opacity-75" />
                          <span>{q.spread}</span>
                        </span>
                        {q.marketClosed && (
                          <span className="text-[10px] font-medium text-amber-500">Market closed</span>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-[#8E9299] truncate">
                        <span className="truncate">{spec.description}</span>
                        {q.marketClosed && (
                          <span className="shrink-0 text-[10px] font-medium text-amber-500">Market closed</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {editMode ? (
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => void handleMoveSymbol(idx, -1)}
                      className="p-2 text-slate-400 hover:text-white"
                      aria-label="Move up"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleMoveSymbol(idx, 1)}
                      className="p-2 text-slate-400 hover:text-white"
                      aria-label="Move down"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = watchlist.filter((s) => s !== sym);
                        await updatePreferences({}, next);
                      }}
                      className="p-2 text-[#EF5350]"
                      aria-label={`Remove ${sym}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-start gap-3.5 shrink-0">
                    <div className="text-right min-w-[72px]">
                      <Mt5PriceDisplay price={q.bid} digits={spec.digits} direction={q.direction} />
                      {advancedMode && (
                        <div className="text-[11px] text-slate-400 dark:text-[#8E9299] tabular-nums mt-0.5">
                          L: {q.low.toFixed(spec.digits)}
                        </div>
                      )}
                    </div>
                    <div className="text-right min-w-[72px]">
                      <Mt5PriceDisplay price={q.ask} digits={spec.digits} direction={q.direction} />
                      {advancedMode && (
                        <div className="text-[11px] text-slate-400 dark:text-[#8E9299] tabular-nums mt-0.5">
                          H: {q.high.toFixed(spec.digits)}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Tap Symbol Bottom Action Sheet (MT5 Authentic Dark Menu) */}
      {actionSymbol && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setActionSymbol(null)}
        >
          <div
            className="w-full sm:max-w-sm bg-white dark:bg-[#1C2026] rounded-t-2xl sm:rounded-2xl overflow-hidden border-t sm:border border-slate-200 dark:border-white/10"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
              <div>
                <div className="text-[15px] font-bold text-slate-900 dark:text-white">{actionSymbol}</div>
                <div className="text-xs text-slate-500 dark:text-[#8E9299]">
                  {specs[actionSymbol]?.description}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActionSymbol(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="py-1">
              <button
                type="button"
                onClick={() => {
                  const sym = actionSymbol;
                  setActionSymbol(null);
                  setSelectedSymbol(sym);
                  setNewOrderSymbol(sym);
                }}
                className="w-full px-4 py-3.5 flex items-center gap-3 text-[15px] text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-white/5"
              >
                <ShoppingBag className="w-5 h-5 text-[#2196F3]" />
                <span>New order</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const sym = actionSymbol;
                  setActionSymbol(null);
                  setSelectedSymbol(sym);
                  setActiveTab('chart');
                }}
                className="w-full px-4 py-3.5 flex items-center gap-3 text-[15px] text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-white/5"
              >
                <CandlestickChart className="w-5 h-5 text-[#2196F3]" />
                <span>Chart</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const sym = actionSymbol;
                  setActionSymbol(null);
                  setPropertiesSymbol(sym);
                }}
                className="w-full px-4 py-3.5 flex items-center gap-3 text-[15px] text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-white/5"
              >
                <Info className="w-5 h-5 text-slate-400" />
                <span>Properties</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const sym = actionSymbol;
                  setActionSymbol(null);
                  setDomSymbol(sym);
                }}
                className="w-full px-4 py-3.5 flex items-center gap-3 text-[15px] text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-white/5"
              >
                <Layers className="w-5 h-5 text-slate-400" />
                <span>Depth of Market</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActionSymbol(null);
                  void updatePreferences({ advancedQuotes: !advancedMode });
                }}
                className="w-full px-4 py-3.5 flex items-center gap-3 text-[15px] text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-white/5"
              >
                <span className="w-5 h-5 flex items-center justify-center text-xs font-bold text-slate-400">
                  Aa
                </span>
                <span>{advancedMode ? 'Simple view mode' : 'Advanced view mode'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Symbol Properties Modal */}
      {propertiesSymbol && activeSpec && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#1C2026] rounded-2xl border border-slate-200 dark:border-white/10 overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-bold text-slate-900 dark:text-white">{activeSpec.symbol}</h2>
                <p className="text-xs text-slate-500 dark:text-[#8E9299]">{activeSpec.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setPropertiesSymbol(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-2 text-xs">
              {[
                ['Category', activeSpec.category],
                ['Digits', activeSpec.digits],
                ['Contract Size', activeSpec.contractSize.toLocaleString()],
                ['Tick Size', activeSpec.tickSize],
                ['Spread Mode', `Floating (${quotes[activeSpec.symbol]?.spread ?? activeSpec.spreadPoints} pts)`],
                ['Minimal Volume', activeSpec.minVolume],
                ['Maximal Volume', activeSpec.maxVolume],
                ['Volume Step', activeSpec.volumeStep],
                ['Swap Long', activeSpec.swapLong],
                ['Swap Short', activeSpec.swapShort],
                ['Feed Source', quotes[activeSpec.symbol]?.feedSource ?? 'Live Feed'],
              ].map(([label, val]) => (
                <div
                  key={String(label)}
                  className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-white/5"
                >
                  <span className="text-slate-500 dark:text-[#8E9299]">{label}</span>
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-white">{val}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Depth of Market (DOM) Modal */}
      {domSymbol && activeSpec && activeDomQuote && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#1C2026] rounded-2xl border border-slate-200 dark:border-white/10 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Depth of Market · {domSymbol}
              </h2>
              <button
                type="button"
                onClick={() => setDomSymbol(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 space-y-2">
              <div className="space-y-1">
                {[3, 2, 1].map((lvl) => {
                  const askPrice = activeDomQuote.ask + lvl * activeSpec.tickSize * 2;
                  return (
                    <div
                      key={`ask-${lvl}`}
                      className="grid grid-cols-3 text-xs font-mono-num py-1 px-2 rounded bg-blue-50/70 dark:bg-blue-950/30"
                    >
                      <span className="text-slate-400">—</span>
                      <span className="text-center font-semibold text-[#2196F3]">
                        {askPrice.toFixed(activeSpec.digits)}
                      </span>
                      <span className="text-right text-slate-600 dark:text-slate-300">
                        {(lvl * 2.5).toFixed(2)}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="text-center text-[11px] font-mono-num text-slate-400 py-0.5">
                Spread: {activeDomQuote.spread} pts
              </div>
              <div className="space-y-1">
                {[1, 2, 3].map((lvl) => {
                  const bidPrice = activeDomQuote.bid - lvl * activeSpec.tickSize * 2;
                  return (
                    <div
                      key={`bid-${lvl}`}
                      className="grid grid-cols-3 text-xs font-mono-num py-1 px-2 rounded bg-red-50/70 dark:bg-red-950/30"
                    >
                      <span className="text-slate-600 dark:text-slate-300">
                        {(lvl * 2.5).toFixed(2)}
                      </span>
                      <span className="text-center font-semibold text-[#EF5350]">
                        {bidPrice.toFixed(activeSpec.digits)}
                      </span>
                      <span className="text-right text-slate-400">—</span>
                    </div>
                  );
                })}
              </div>
              <div className="pt-2 flex items-center gap-2">
                <button
                  type="button"
                  disabled={domBusy}
                  onClick={() => executeDomOrder('sell')}
                  className="flex-1 h-11 bg-[#EF5350] text-white text-xs font-bold rounded-lg"
                >
                  SELL {activeDomQuote.bid.toFixed(activeSpec.digits)}
                </button>
                <input
                  type="number"
                  step={activeSpec.volumeStep}
                  min={activeSpec.minVolume}
                  max={activeSpec.maxVolume}
                  value={domLot}
                  onChange={(e) => setDomLot(Math.max(activeSpec.minVolume, Number(e.target.value) || activeSpec.minVolume))}
                  className="w-20 h-11 text-center font-mono-num text-sm border border-slate-200 dark:border-white/15 rounded-lg bg-slate-50 dark:bg-black text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={domBusy}
                  onClick={() => executeDomOrder('buy')}
                  className="flex-1 h-11 bg-[#2196F3] text-white text-xs font-bold rounded-lg"
                >
                  BUY {activeDomQuote.ask.toFixed(activeSpec.digits)}
                </button>
              </div>
              {domError && (
                <div className="px-3 py-2 rounded-lg bg-red-950/60 border border-red-900 text-xs text-red-300">
                  {domError}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
