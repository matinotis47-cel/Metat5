import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Menu,
  SquarePen,
  Trash2,
  Newspaper,
  Search,
  MailCheck,
  Calendar as CalendarIcon,
  RefreshCw,
  Filter,
  Star,
  ChevronRight,
  ArrowLeft,
  Bell,
  TrendingUp,
  Settings,
  Users,
  Check,
  X,
  Send,
  BookOpen,
  ShieldCheck,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import type { NotificationClient } from '../../types/mt5';
import { getBrokerBadge } from './NavigationDrawer';

const MT5Badge: React.FC<{ size?: 'sm' | 'lg' }> = ({ size = 'sm' }) => {
  const dims = size === 'lg' ? 'w-16 h-16' : 'w-9 h-9';
  return (
    <div className={`${dims} flex items-center justify-center shrink-0`}>
      <svg viewBox="0 0 64 64" className="w-full h-full">
        <circle cx="32" cy="18" r="10" fill="#43A047" />
        <path d="M19 31c0-6 26-6 26 0" fill="#2E7D32" />
        <circle cx="20" cy="40" r="10" fill="#FDD835" />
        <circle cx="44" cy="40" r="10" fill="#1E88E5" />
        <circle cx="32" cy="33" r="9.5" fill="#1565C0" stroke="#fff" strokeWidth="1.5" />
        <text
          x="32"
          y="37.5"
          textAnchor="middle"
          fill="#F5B727"
          fontSize="13"
          fontWeight="800"
          fontFamily="sans-serif"
        >
          5
        </text>
      </svg>
    </div>
  );
};

// ---------------- MAILBOX SCREEN (Screenshot 222045) ----------------
export const MailboxScreen: React.FC = () => {
  const { notifications, activeAccount, setDrawerOpen, apiFetch, refreshTradingState } =
    useTerminal();
  const [selectedMail, setSelectedMail] = useState<NotificationClient | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState('Broker Support Desk');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [hiddenIds, setHiddenIds] = useState<Record<string, boolean>>({});

  const visibleMails = notifications.filter((n) => !hiddenIds[n.id]);

  const formatMailTime = (iso: string) => {
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    }
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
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
          <h1 className="text-[19px] font-medium px-2">Mailbox</h1>
        </div>
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => setComposeOpen(true)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
            aria-label="Compose"
          >
            <SquarePen className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (visibleMails.length === 0) return;
              const next: Record<string, boolean> = {};
              for (const m of notifications) next[m.id] = true;
              setHiddenIds(next);
            }}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
            aria-label="Clear Mailbox"
          >
            <Trash2 className="w-5 h-5" />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-white/10">
        {visibleMails.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-[#8E9299] text-sm">
            No mailbox messages
          </div>
        ) : (
          visibleMails.map((mail) => {
            const isBrokerMail =
              mail.category === 'account' ||
              mail.category === 'trade' ||
              mail.title.toLowerCase().includes('account');
            const sender =
              mail.category === 'system'
                ? 'Trading Platform'
                : activeAccount?.brokerName || 'Deriv (SVG) LLC';
            const badge = getBrokerBadge(sender);

            return (
              <div
                key={mail.id}
                onClick={async () => {
                  setSelectedMail(mail);
                  if (!mail.isRead) {
                    await apiFetch(`/api/trading/notifications/${mail.id}/read`, { method: 'POST' });
                    await refreshTradingState();
                  }
                }}
                className="px-4 py-3 flex items-center gap-3.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03]"
              >
                {isBrokerMail ? (
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${badge.bg} ${badge.text}`}
                  >
                    {badge.label}
                  </div>
                ) : (
                  <MT5Badge size="sm" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold text-slate-900 dark:text-white truncate">
                      {sender}
                    </span>
                    <span className="text-[12px] text-[#8E9299] shrink-0">
                      {formatMailTime(mail.createdAt)}
                    </span>
                  </div>
                  <div className="text-[13px] font-medium text-slate-700 dark:text-[#E5E7EB] truncate mt-0.5">
                    {mail.title}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Mail Reader Modal */}
      {selectedMail && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setSelectedMail(null)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#1E222A] rounded-2xl p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {selectedMail.title}
                </h2>
                <p className="text-xs text-[#8E9299] mt-0.5">
                  {new Date(selectedMail.createdAt).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMail(null)}
                className="p-1 text-[#8E9299] hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-slate-700 dark:text-[#D1D5DB] leading-relaxed whitespace-pre-line">
              {selectedMail.body}
            </p>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setSelectedMail(null)}
                className="px-4 py-1.5 text-sm font-medium text-[#2196F3]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compose Mail Modal */}
      {composeOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setComposeOpen(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setComposeOpen(false);
              setComposeSubject('');
              setComposeBody('');
            }}
            className="w-full max-w-md bg-white dark:bg-[#1E222A] rounded-2xl p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-slate-900 dark:text-white">New Message</h2>
            <input
              type="text"
              value={composeTo}
              onChange={(e) => setComposeTo(e.target.value)}
              className="w-full h-10 px-3 bg-slate-100 dark:bg-[#13161B] rounded-lg text-sm text-slate-900 dark:text-white"
              placeholder="Recipient"
            />
            <input
              type="text"
              required
              value={composeSubject}
              onChange={(e) => setComposeSubject(e.target.value)}
              className="w-full h-10 px-3 bg-slate-100 dark:bg-[#13161B] rounded-lg text-sm text-slate-900 dark:text-white"
              placeholder="Subject"
            />
            <textarea
              required
              rows={4}
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              className="w-full p-3 bg-slate-100 dark:bg-[#13161B] rounded-lg text-sm text-slate-900 dark:text-white"
              placeholder="Message to broker..."
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="px-4 py-2 text-sm text-[#8E9299]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-[#2196F3] text-white text-sm font-medium rounded-lg"
              >
                Send
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

// ---------------- NEWS SCREEN (Screenshot 222102) ----------------
export const NewsScreen: React.FC = () => {
  const { setDrawerOpen, user } = useTerminal();
  const newsEnabled = user?.preferences?.enableNews ?? true;

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
      <header className="h-14 bg-white dark:bg-[#000000] px-2 flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-800 dark:text-white lg:hidden"
          aria-label="Menu"
        >
          <Menu className="w-5 h-5" />
        </button>
        <h1 className="text-[19px] font-medium px-2">News</h1>
      </header>

      <div className="flex-1 flex flex-col items-center justify-center px-6 pb-10 text-center">
        <div className="w-20 h-20 rounded-2xl flex items-center justify-center text-slate-300 dark:text-[#3A3E47] mb-2">
          <Newspaper className="w-16 h-16 stroke-[1.5]" />
        </div>
        <p className="text-[13px] text-[#8E9299]">
          {newsEnabled ? 'No news' : 'News feed is disabled in Settings'}
        </p>
      </div>
    </div>
  );
};

// ---------------- JOURNAL SCREEN (Screenshot 222113) ----------------
export const JournalScreen: React.FC = () => {
  const { journalLogs, activeAccount, setDrawerOpen, refreshTradingState } = useTerminal();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const terminalBootRows = useMemo(() => {
    const now = new Date();
    const fmt = (offsetMs: number) => {
      const d = new Date(now.getTime() - offsetMs);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      const ss = String(d.getSeconds()).padStart(2, '0');
      const ms = String(d.getMilliseconds()).padStart(3, '0');
      return `${hh}:${mm}:${ss}.${ms}`;
    };
    const rows = [
      { id: 'boot-1', time: fmt(9000), source: 'Time', message: 'Synchronized with server: "pool.ntp.org", delta: -1' },
      { id: 'boot-2', time: fmt(8500), source: 'Terminal', message: 'Native library initialization started' },
      { id: 'boot-3', time: fmt(8300), source: 'Terminal', message: 'Native library version 500 Build 6327 Rev. 19847' },
      { id: 'boot-4', time: fmt(8100), source: 'Terminal', message: 'Native library initialized' },
    ];
    if (activeAccount) {
      rows.push({
        id: 'boot-5',
        time: fmt(6500),
        source: 'Accounts',
        message: `account exist: ${activeAccount.accountNumber}, server: ${activeAccount.serverName}`,
      });
      rows.push({
        id: 'boot-6',
        time: fmt(5200),
        source: 'Network',
        message: `'${activeAccount.accountNumber}': terminal synchronized with ${activeAccount.brokerName}: trading enabled`,
      });
      rows.push({
        id: 'boot-7',
        time: fmt(4900),
        source: 'Network',
        message: 'Data Synchronized',
      });
    }
    return rows;
  }, [activeAccount]);

  const combinedRows = useMemo(() => {
    const dynamic = journalLogs.map((l) => {
      const d = new Date(l.createdAt);
      const ms = String(d.getMilliseconds()).padStart(3, '0');
      return {
        id: l.id,
        time: `${d.toLocaleTimeString([], { hour12: false })}.${ms}`,
        source: l.source,
        message: l.message,
      };
    });
    const all = [...dynamic, ...terminalBootRows];
    if (!query.trim()) return all;
    const q = query.toLowerCase();
    return all.filter(
      (r) =>
        r.source.toLowerCase().includes(q) ||
        r.message.toLowerCase().includes(q) ||
        r.time.includes(q)
    );
  }, [journalLogs, terminalBootRows, query]);

  const exportLogs = () => {
    const text = combinedRows.map((r) => `${r.time} ${r.source}\t${r.message}`).join('\n');
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mt5-journal-${new Date().toISOString().slice(0, 10)}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
      <header className="h-14 bg-white dark:bg-[#000000] px-2 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1 flex-1 min-w-0">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-800 dark:text-white lg:hidden"
            aria-label="Menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          {searchOpen ? (
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter journal..."
              autoFocus
              className="flex-1 bg-transparent text-sm focus:outline-none px-2"
            />
          ) : (
            <div className="px-2">
              <div className="text-[17px] font-medium leading-tight">Journal</div>
              <div className="text-[12px] text-[#8E9299] leading-tight">Today</div>
            </div>
          )}
        </div>
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setQuery('');
            }}
            className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
          >
            {searchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={exportLogs}
            className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
            title="Export log"
          >
            <MailCheck className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
          >
            <CalendarIcon className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={async () => {
              setRefreshing(true);
              await refreshTradingState();
              setRefreshing(false);
            }}
            className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
          >
            <RefreshCw className={`w-5 h-5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2.5 text-[12px] leading-snug">
        {combinedRows.map((row) => (
          <div key={row.id} className="text-slate-700 dark:text-[#E5E7EB] break-words">
            <span className="font-mono-num text-slate-500 dark:text-[#9CA3AF] mr-1.5">
              {row.time}
            </span>
            <span className="font-medium text-slate-900 dark:text-white mr-1.5">{row.source}</span>
            <span>{row.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

// ---------------- ECONOMIC CALENDAR / TRADAYS (Screenshots 222138, 222145) ----------------
interface CalendarEventItem {
  id: string;
  time: string;
  currency: string;
  country: string;
  title: string;
  importance: 'Holidays' | 'Low' | 'Medium' | 'High';
  actual: string;
  forecast: string;
  previous: string;
}

const CALENDAR_EVENTS: CalendarEventItem[] = [
  {
    id: 'ev-1',
    time: '08:30',
    currency: 'USD',
    country: 'United States',
    title: 'Initial Jobless Claims',
    importance: 'Medium',
    actual: '216K',
    forecast: '220K',
    previous: '219K',
  },
  {
    id: 'ev-2',
    time: '10:00',
    currency: 'EUR',
    country: 'Euro Area',
    title: 'ECB Interest Rate Decision',
    importance: 'High',
    actual: '3.15%',
    forecast: '3.15%',
    previous: '3.40%',
  },
  {
    id: 'ev-3',
    time: '13:30',
    currency: 'USD',
    country: 'United States',
    title: 'Nonfarm Payrolls (NFP)',
    importance: 'High',
    actual: '214K',
    forecast: '195K',
    previous: '188K',
  },
  {
    id: 'ev-4',
    time: '15:00',
    currency: 'GBP',
    country: 'United Kingdom',
    title: 'BOE Monetary Policy Summary',
    importance: 'Medium',
    actual: '-',
    forecast: '-',
    previous: '-',
  },
  {
    id: 'ev-5',
    time: '23:50',
    currency: 'JPY',
    country: 'Japan',
    title: 'GDP Quarterly Price Index y/y',
    importance: 'Low',
    actual: '2.4%',
    forecast: '2.3%',
    previous: '2.1%',
  },
];

export const CalendarScreen: React.FC = () => {
  const { setActiveTab } = useTerminal();
  const [tradaysDrawer, setTradaysDrawer] = useState(false);
  const [selectedDayOffset, setSelectedDayOffset] = useState(0);
  const [subTab, setSubTab] = useState<'calendar' | 'alerts' | 'settings'>('calendar');
  const [importance, setImportance] = useState<Record<string, boolean>>({
    Holidays: true,
    Low: true,
    Medium: true,
    High: true,
  });

  const days = useMemo(() => {
    const base = new Date();
    return [-3, -2, -1, 0, 1, 2, 3].map((off) => {
      const d = new Date(base);
      d.setDate(base.getDate() + off);
      return { off, num: d.getDate() };
    });
  }, []);

  const filteredEvents = CALENDAR_EVENTS.filter((e) => importance[e.importance]);

  const impColor = (imp: CalendarEventItem['importance']) => {
    if (imp === 'High') return 'bg-[#E53935]';
    if (imp === 'Medium') return 'bg-[#F59E0B]';
    if (imp === 'Low') return 'bg-[#6B7280]';
    return 'bg-[#64748B]';
  };

  return (
    <div className="flex flex-col h-full bg-[#0D1117] text-white relative">
      {/* Tradays Top Header */}
      <header className="h-14 bg-[#11161E] px-2 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTradaysDrawer(true)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-white"
            aria-label="Tradays Menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <h1 className="text-[18px] font-medium px-2">Tradays</h1>
        </div>
        <button
          type="button"
          onClick={() => setTradaysDrawer(true)}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#9CA3AF]"
          aria-label="Filter Events"
        >
          <Filter className="w-5 h-5" />
        </button>
      </header>

      {/* 7-day strip */}
      <div className="grid grid-cols-7 bg-[#11161E] border-b border-white/10 py-2 text-center text-[13px] shrink-0">
        {days.map((d) => (
          <button
            key={d.off}
            type="button"
            onClick={() => setSelectedDayOffset(d.off)}
            className={`py-1 font-medium ${
              selectedDayOffset === d.off ? 'text-[#2196F3] font-bold' : 'text-[#E5E7EB]'
            }`}
          >
            {d.num}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/10">
        {subTab === 'calendar' &&
          filteredEvents.map((ev) => (
            <div key={ev.id} className="px-4 py-3 flex items-start gap-3">
              <div className="w-12 shrink-0 text-[12px] font-mono-num text-[#9CA3AF]">
                <div>{ev.time}</div>
                <div className="font-bold text-white mt-0.5">{ev.currency}</div>
              </div>
              <div className={`w-1.5 self-stretch rounded-full shrink-0 ${impColor(ev.importance)}`} />
              <div className="flex-1 min-w-0">
                <div className="text-[14px] font-medium text-white truncate">{ev.title}</div>
                <div className="text-[11px] text-[#9CA3AF] mt-1 flex items-center gap-3 font-mono-num">
                  <span>Actual: {ev.actual}</span>
                  <span>Forecast: {ev.forecast}</span>
                  <span>Prev: {ev.previous}</span>
                </div>
              </div>
            </div>
          ))}
        {subTab === 'alerts' && (
          <div className="h-full flex flex-col items-center justify-center text-[#9CA3AF] text-sm p-6 text-center">
            <Bell className="w-10 h-10 mb-2 opacity-40" />
            No scheduled economic calendar alerts
          </div>
        )}
        {subTab === 'settings' && (
          <div className="p-4 space-y-3">
            <div className="text-xs uppercase text-[#9CA3AF]">Importance Filters</div>
            {(['Holidays', 'Low', 'Medium', 'High'] as const).map((k) => (
              <label key={k} className="flex items-center justify-between py-2 cursor-pointer">
                <span className="text-sm">{k}</span>
                <input
                  type="checkbox"
                  checked={importance[k]}
                  onChange={(e) => setImportance((p) => ({ ...p, [k]: e.target.checked }))}
                  className="w-4 h-4 accent-[#2196F3]"
                />
              </label>
            ))}
          </div>
        )}
      </div>

      {/* Tradays Bottom Bar (exact screenshot 222145) */}
      <nav className="h-14 bg-[#11161E] border-t border-white/10 grid grid-cols-4 shrink-0">
        <button
          type="button"
          onClick={() => setSubTab('calendar')}
          className={`flex flex-col items-center justify-center gap-0.5 ${
            subTab === 'calendar' ? 'text-[#2196F3]' : 'text-[#8E9299]'
          }`}
        >
          <CalendarIcon className="w-5 h-5" />
          <span className="text-[10px]">Calendar</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('alerts')}
          className={`flex flex-col items-center justify-center gap-0.5 ${
            subTab === 'alerts' ? 'text-[#2196F3]' : 'text-[#8E9299]'
          }`}
        >
          <Bell className="w-5 h-5" />
          <span className="text-[10px]">Alerts</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('trade')}
          className="flex flex-col items-center justify-center gap-0.5 text-[#8E9299]"
        >
          <TrendingUp className="w-5 h-5" />
          <span className="text-[10px]">Trade</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('settings')}
          className={`flex flex-col items-center justify-center gap-0.5 ${
            subTab === 'settings' ? 'text-[#2196F3]' : 'text-[#8E9299]'
          }`}
        >
          <Settings className="w-5 h-5" />
          <span className="text-[10px]">Settings</span>
        </button>
      </nav>

      {/* Tradays Slide Drawer (exact screenshot 222138) */}
      {tradaysDrawer && (
        <div className="fixed inset-0 z-50 bg-black/60 flex" onClick={() => setTradaysDrawer(false)}>
          <aside
            className="w-[270px] max-w-[82vw] h-full bg-[#0D1117] text-white flex flex-col border-r border-white/10"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-4 bg-[#1B222C] flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-white text-[#E53935] flex items-center justify-center font-bold">
                <CalendarIcon className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[15px] font-medium">Tradays</div>
                <div className="text-[12px] text-[#9CA3AF]">Economic calendar</div>
              </div>
            </div>

            <div className="py-1 border-b border-white/10">
              <button
                type="button"
                onClick={() => {
                  setSubTab('calendar');
                  setTradaysDrawer(false);
                }}
                className="w-full px-4 py-3 bg-[#1E2631] flex items-center gap-4 text-[14px]"
              >
                <CalendarIcon className="w-5 h-5 text-[#2196F3]" />
                <span>Events</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubTab('alerts');
                  setTradaysDrawer(false);
                }}
                className="w-full px-4 py-3 flex items-center gap-4 text-[14px]"
              >
                <Bell className="w-5 h-5 text-[#D1D5DB]" />
                <span>Alerts</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTradaysDrawer(false);
                  setActiveTab('trade');
                }}
                className="w-full px-4 py-3 flex items-center gap-4 text-[14px]"
              >
                <TrendingUp className="w-5 h-5 text-[#D1D5DB]" />
                <span>Trade</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTradaysDrawer(false);
                  setActiveTab('community');
                }}
                className="w-full px-4 py-3 flex items-center gap-4 text-[14px]"
              >
                <Users className="w-5 h-5 text-[#2196F3]" />
                <span>Traders Community</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubTab('settings');
                  setTradaysDrawer(false);
                }}
                className="w-full px-4 py-3 flex items-center gap-4 text-[14px]"
              >
                <Settings className="w-5 h-5 text-[#D1D5DB]" />
                <span>Settings</span>
              </button>
            </div>

            <div className="px-4 py-3 space-y-3">
              <div className="text-[12px] text-[#8E9299]">Importance:</div>
              {[
                { key: 'Holidays', color: 'bg-[#64748B]' },
                { key: 'Low', color: 'bg-[#9CA3AF]' },
                { key: 'Medium', color: 'bg-[#F59E0B]' },
                { key: 'High', color: 'bg-[#E53935]' },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex items-center gap-4 cursor-pointer text-[14px]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setImportance((p) => ({ ...p, [item.key]: !p[item.key] }))
                    }
                    className={`w-4 h-4 rounded-xs flex items-center justify-center ${
                      importance[item.key] ? item.color : 'border border-slate-500'
                    }`}
                  >
                    {importance[item.key] && <Check className="w-3 h-3 text-black stroke-[3]" />}
                  </button>
                  <span>{item.key}</span>
                </label>
              ))}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};

// ---------------- ABOUT SCREEN (Screenshot 222248) ----------------
export const AboutScreen: React.FC = () => {
  const { setDrawerOpen, setActiveTab, setLegalModalOpen } = useTerminal();
  const [rating, setRating] = useState(5);
  const [contactOpen, setContactOpen] = useState(false);

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
      <header className="h-14 bg-white dark:bg-[#000000] px-2 flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-800 dark:text-white lg:hidden"
          aria-label="Menu"
        >
          <Menu className="w-5 h-5" />
        </button>
        <h1 className="text-[19px] font-medium px-2">About</h1>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="py-10 flex flex-col items-center text-center">
          <MT5Badge size="lg" />
          <div className="text-[20px] font-bold mt-2 tracking-tight">
            <span>MetaTrader</span>{' '}
            <span className="text-[#F5B727]">5</span>
          </div>
          <div className="text-[13px] text-[#9CA3AF] mt-1">Build 6327</div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-white/5 px-4">
          <div className="py-3.5 flex items-center justify-between">
            <span className="text-[14px]">Rate your experience</span>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(n)}
                  aria-label={`Rate ${n} stars`}
                >
                  <Star
                    className={`w-5 h-5 ${
                      n <= rating
                        ? 'text-[#F5B727] fill-[#F5B727]'
                        : 'text-slate-600'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('guide')}
            className="w-full py-3.5 flex items-center justify-between text-left"
          >
            <span className="text-[14px]">User guide</span>
            <ChevronRight className="w-4 h-4 text-[#8E9299]" />
          </button>

          <button
            type="button"
            onClick={() => setLegalModalOpen(true)}
            className="w-full py-3.5 flex items-center justify-between text-left"
          >
            <span className="text-[14px]">Terms &amp; Privacy Policy</span>
            <ChevronRight className="w-4 h-4 text-[#8E9299]" />
          </button>

          <button
            type="button"
            onClick={() => setContactOpen(true)}
            className="w-full py-3.5 flex items-center justify-between text-left"
          >
            <span className="text-[14px]">Contact Developer</span>
            <ChevronRight className="w-4 h-4 text-[#8E9299]" />
          </button>
        </div>
      </div>

      {contactOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-5"
          onClick={() => setContactOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#232730] rounded-2xl p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-medium">MetaQuotes Ltd.</h2>
            <p className="text-sm text-[#9CA3AF]">
              MetaTrader 5 Mobile Terminal Build 6327. Multi-broker execution client and live
              market data terminal.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setContactOpen(false)}
                className="px-3 py-1.5 text-sm font-medium text-[#2196F3]"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------- COMMUNITY / ALGO / USER GUIDE SCREENS ----------------
export const CommunityScreen: React.FC = () => {
  const { setActiveTab, setMql5AuthOpen } = useTerminal();
  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
      <header className="h-14 px-2 flex items-center gap-2 border-b border-slate-100 dark:border-white/10">
        <button
          type="button"
          onClick={() => setActiveTab('quotes')}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-[18px] font-medium">Traders Community</h1>
      </header>
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
        <div className="text-3xl font-extrabold">
          MQL<span className="text-[#F5B727]">5</span>
        </div>
        <p className="text-sm text-[#9CA3AF] max-w-xs">
          Connect with the global trading community, copy signals, and discuss market strategies.
        </p>
        <button
          type="button"
          onClick={() => {
            setActiveTab('messages');
            setMql5AuthOpen(true);
          }}
          className="px-6 py-2.5 rounded-full bg-[#2196F3] text-white text-sm font-medium"
        >
          Sign in to MQL5.community
        </button>
      </div>
    </div>
  );
};

export const AlgoTradingScreen: React.FC = () => {
  const { setActiveTab, activeAccount, apiFetch } = useTerminal();
  const [eaStatus, setEaStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const loadEaStatus = useCallback(async () => {
    setLoading(true);
    try {
      const qs = activeAccount?.id ? `?accountId=${encodeURIComponent(activeAccount.id)}` : '';
      const res = await apiFetch(`/api/trading/ea-status${qs}`);
      if (res.ok) {
        setEaStatus(await res.json());
      }
    } finally {
      setLoading(false);
    }
  }, [activeAccount?.id, apiFetch]);

  useEffect(() => {
    void loadEaStatus();
  }, [loadEaStatus, activeAccount?.balance, activeAccount?.equity]);

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
      <header className="h-14 px-2 flex items-center justify-between border-b border-slate-100 dark:border-white/10 shrink-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('quotes')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[18px] font-medium">MQL5 Algo Trading</h1>
        </div>
        <button
          type="button"
          onClick={() => void loadEaStatus()}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#9CA3AF]"
          aria-label="Refresh EA status"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 max-w-xl w-full mx-auto">
        {eaStatus?.assigned ? (
          <>
            <div className="p-4 rounded-xl bg-slate-100 dark:bg-[#13161B] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[#2196F3] font-semibold text-sm">
                  <Send className="w-4 h-4" />
                  <span>{eaStatus.eaName}</span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    eaStatus.tradingEnabled
                      ? 'bg-emerald-500/20 text-emerald-400'
                      : 'bg-amber-500/20 text-amber-400'
                  }`}
                >
                  {eaStatus.tradingEnabled ? 'Trading Enabled' : 'Monitoring Only'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                <div>
                  <div className="text-[#8E9299]">Account</div>
                  <div className="font-mono-num font-semibold">
                    #{eaStatus.account?.accountNumber} ({String(eaStatus.platform || 'mt5').toUpperCase()})
                  </div>
                </div>
                <div>
                  <div className="text-[#8E9299]">Active Strategy</div>
                  <div className="font-semibold text-[#2196F3]">{eaStatus.selectedStrategy}</div>
                </div>
                <div>
                  <div className="text-[#8E9299]">Runtime State</div>
                  <div className="font-mono-num">{eaStatus.runtimeState}</div>
                </div>
                <div>
                  <div className="text-[#8E9299]">Terminal Status</div>
                  <div>{eaStatus.terminalConnected ? 'Connected' : 'Disconnected'}</div>
                </div>
              </div>

              {eaStatus.statusMessage && (
                <div className="text-[11px] text-[#9CA3AF] border-t border-white/10 pt-2">
                  {eaStatus.statusMessage}
                </div>
              )}
            </div>

            {eaStatus.latestHeartbeat && (
              <div className="p-4 rounded-xl bg-slate-100 dark:bg-[#13161B] space-y-2">
                <div className="text-xs font-semibold text-[#8E9299] uppercase">
                  Latest Terminal Heartbeat
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs font-mono-num">
                  <div>Balance: ${Number(eaStatus.latestHeartbeat.balance).toFixed(2)}</div>
                  <div>Equity: ${Number(eaStatus.latestHeartbeat.equity).toFixed(2)}</div>
                  <div>Margin: ${Number(eaStatus.latestHeartbeat.margin).toFixed(2)}</div>
                  <div>Free Margin: ${Number(eaStatus.latestHeartbeat.freeMargin).toFixed(2)}</div>
                </div>
              </div>
            )}

            <div className="p-4 rounded-xl bg-slate-100 dark:bg-[#13161B] space-y-2">
              <div className="text-xs font-semibold text-[#8E9299] uppercase">
                Recent Execution Events
              </div>
              {(!eaStatus.recentEvents || eaStatus.recentEvents.length === 0) &&
              (!eaStatus.recentLogs || eaStatus.recentLogs.length === 0) ? (
                <div className="text-xs text-[#9CA3AF]">No execution events recorded yet.</div>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto text-[11px] font-mono-num">
                  {(eaStatus.recentEvents ?? []).slice(0, 6).map((ev: any) => (
                    <div key={ev.id} className="border-b border-white/5 pb-1">
                      <span className="text-[#2196F3] font-semibold mr-1.5">
                        {ev.symbol || 'EA'}
                      </span>
                      <span className="text-slate-700 dark:text-[#E5E7EB]">{ev.message}</span>
                    </div>
                  ))}
                  {(eaStatus.recentLogs ?? []).slice(0, 6).map((log: any) => (
                    <div key={log.id} className="border-b border-white/5 pb-1">
                      <span className="text-[#8E9299] mr-1.5">[{log.eventType}]</span>
                      <span className="text-slate-700 dark:text-[#E5E7EB]">{log.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="p-4 rounded-xl bg-slate-100 dark:bg-[#13161B] space-y-2">
            <div className="flex items-center gap-2 text-[#2196F3] font-semibold text-sm">
              <Send className="w-4 h-4" />
              <span>Automated Trading & Virtual Hosting</span>
            </div>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              No Expert Advisor is currently assigned to this trading account. Contact your
              administrator to enable managed EA execution on your account.
            </p>
          </div>
        )}

        <div className="p-4 rounded-xl bg-slate-100 dark:bg-[#13161B] space-y-1.5">
          <div className="flex items-center gap-2 text-emerald-500 font-semibold text-sm">
            <ShieldCheck className="w-4 h-4" />
            <span>Read-Only Status Monitor</span>
          </div>
          <p className="text-xs text-[#9CA3AF] leading-relaxed">
            Strategy selection, risk thresholds, and live automated execution approvals are managed
            exclusively by your administrator.
          </p>
        </div>
      </div>
    </div>
  );
};

export const UserGuideScreen: React.FC = () => {
  const { setActiveTab } = useTerminal();
  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
      <header className="h-14 px-2 flex items-center gap-2 border-b border-slate-100 dark:border-white/10">
        <button
          type="button"
          onClick={() => setActiveTab('quotes')}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-[18px] font-medium">User guide</h1>
      </header>
      <div className="flex-1 overflow-y-auto p-4 space-y-3 max-w-xl w-full mx-auto">
        {[
          ['Quotes', 'View real-time Bid/Ask prices, daily percentage changes, and spread. Tap any instrument to open its Chart, New Order, Properties, or Depth of Market.'],
          ['Charts', 'Interactive candlestick, bar, and line charts across 9+ timeframes. Use the crosshair for exact price/time readings or toggle One-Click Trading.'],
          ['Trade', 'Monitor Balance, Equity, Margin, Free Margin, and Margin Level. Tap a position to modify Stop Loss / Take Profit or close at live market prices.'],
          ['History', 'Review executed Positions, Orders, and Deals with profit, swap, commission, and date filters.'],
        ].map(([title, desc]) => (
          <div key={title} className="p-4 rounded-xl bg-slate-100 dark:bg-[#13161B] space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <BookOpen className="w-4 h-4 text-[#2196F3]" />
              <span>{title}</span>
            </div>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">{desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
};
