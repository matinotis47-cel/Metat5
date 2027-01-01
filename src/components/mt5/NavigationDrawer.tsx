import React from 'react';
import {
  TrendingUp,
  Newspaper,
  Mail,
  BookOpen,
  Settings,
  Calendar,
  Users,
  Send,
  HelpCircle,
  Info,
  UserPlus,
  LogOut,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import type { Mt5Tab } from '../../types/mt5';

export function getBrokerBadge(brokerName?: string): {
  bg: string;
  text: string;
  label: string;
} {
  const n = (brokerName || '').toLowerCase();
  if (n.includes('deriv')) {
    return { bg: 'bg-[#FF444F]', text: 'text-white italic font-black', label: 'd' };
  }
  if (n.includes('exness')) {
    return { bg: 'bg-[#FFDE02]', text: 'text-black font-bold text-[9px]', label: 'exness' };
  }
  if (n.includes('hf markets') || n.includes('hfm')) {
    return { bg: 'bg-[#B91C1C]', text: 'text-white font-bold text-[10px]', label: 'HFM' };
  }
  if (n.includes('ic markets') || n.includes('icmarkets') || n.includes('raw trading')) {
    return { bg: 'bg-[#0F172A]', text: 'text-[#34D399] font-bold text-[11px]', label: 'IC' };
  }
  if (n.includes('pepperstone')) {
    return { bg: 'bg-[#EA580C]', text: 'text-white font-bold text-[11px]', label: 'PP' };
  }
  if (n.includes('xm')) {
    return { bg: 'bg-[#991B1B]', text: 'text-white font-bold text-[11px]', label: 'XM' };
  }
  if (n.includes('oanda')) {
    return { bg: 'bg-[#00A859]', text: 'text-white font-bold text-[11px]', label: 'OA' };
  }
  if (n.includes('alpaca')) {
    return { bg: 'bg-[#F5B727]', text: 'text-black font-bold text-[11px]', label: 'AL' };
  }
  if (n.includes('ftmo')) {
    return { bg: 'bg-[#1D4ED8]', text: 'text-white font-bold text-[10px]', label: 'FTMO' };
  }
  if (n.includes('fundednext')) {
    return { bg: 'bg-[#4F46E5]', text: 'text-white font-bold text-[10px]', label: 'FN' };
  }
  if (n.includes('the5ers') || n.includes('5ers')) {
    return { bg: 'bg-[#0D9488]', text: 'text-white font-bold text-[10px]', label: '5%' };
  }
  if (n.includes('tickmill')) {
    return { bg: 'bg-[#16A34A]', text: 'text-white font-bold text-[11px]', label: 'TM' };
  }
  if (n.includes('roboforex')) {
    return { bg: 'bg-[#1E40AF]', text: 'text-white font-bold text-[11px]', label: 'RF' };
  }
  if (n.includes('octafx') || n.includes('octa ')) {
    return { bg: 'bg-[#2563EB]', text: 'text-white font-bold text-[10px]', label: 'OCT' };
  }
  if (n.includes('fbs')) {
    return { bg: 'bg-[#15803D]', text: 'text-white font-bold text-[10px]', label: 'FBS' };
  }
  if (n.includes('vantage')) {
    return { bg: 'bg-[#C2410C]', text: 'text-white font-bold text-[11px]', label: 'VN' };
  }
  if (n.includes('fp markets')) {
    return { bg: 'bg-[#0284C7]', text: 'text-white font-bold text-[11px]', label: 'FP' };
  }
  if (n.includes('justmarkets')) {
    return { bg: 'bg-[#059669]', text: 'text-white font-bold text-[11px]', label: 'JM' };
  }
  if (n.includes('fxpro')) {
    return { bg: 'bg-[#DC2626]', text: 'text-white font-bold text-[10px]', label: 'FxP' };
  }
  if (n.includes('avatrade')) {
    return { bg: 'bg-[#0369A1]', text: 'text-white font-bold text-[10px]', label: 'AVA' };
  }
  if (n.includes('metaquotes')) {
    return { bg: 'bg-[#2196F3]', text: 'text-white font-bold text-[11px]', label: 'MQ' };
  }
  return {
    bg: 'bg-[#2196F3]',
    text: 'text-white font-bold text-[11px]',
    label: (brokerName || 'MT').slice(0, 2).toUpperCase(),
  };
}

export const NavigationDrawer: React.FC = () => {
  const {
    user,
    drawerOpen,
    setDrawerOpen,
    activeAccount,
    accounts,
    setAccountManagerOpen,
    setBrokerLoginOpen,
    setActiveTab,
    setSettingsView,
    logout,
  } = useTerminal();

  if (!drawerOpen) return null;

  const navigateTo = (tab: Mt5Tab) => {
    setActiveTab(tab);
    if (tab === 'settings') setSettingsView('root');
    setDrawerOpen(false);
  };

  const badge = getBrokerBadge(activeAccount?.brokerName);

  const items: Array<{
    label: string;
    tab: Mt5Tab;
    icon: React.ComponentType<any>;
    badge?: string;
  }> = [
    { label: 'Trade', tab: 'trade', icon: TrendingUp },
    { label: 'News', tab: 'news', icon: Newspaper },
    { label: 'Mailbox', tab: 'mailbox', icon: Mail },
    { label: 'Journal', tab: 'journal', icon: BookOpen },
    { label: 'Settings', tab: 'settings', icon: Settings },
    { label: 'Economic calendar', tab: 'calendar', icon: Calendar, badge: 'Ads' },
    { label: 'Traders Community', tab: 'community', icon: Users },
    { label: 'MQL5 Algo Trading', tab: 'algo', icon: Send },
    { label: 'User guide', tab: 'guide', icon: HelpCircle },
    { label: 'About', tab: 'about', icon: Info },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex"
      onClick={() => setDrawerOpen(false)}
    >
      <aside
        className="w-[275px] max-w-[82vw] h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white flex flex-col border-r border-slate-200 dark:border-white/10 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Drawer Account Section (matches Screenshot 221838) */}
        <div className="px-5 pt-6 pb-4 border-b border-slate-200 dark:border-white/10">
          {accounts.length === 0 || !activeAccount ? (
            <div className="space-y-3.5">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-full bg-[#2196F3]/15 flex items-center justify-center shrink-0">
                  <UserPlus className="w-6 h-6 text-[#2196F3]" />
                </div>
                <p className="text-[13px] leading-snug text-slate-800 dark:text-[#E5E7EB]">
                  Login to existing account or open demo account
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setBrokerLoginOpen(true);
                }}
                className="ml-13 px-5 py-2 rounded-full bg-[#2196F3] hover:bg-[#1E88E5] text-white text-[13px] font-medium transition-colors"
              >
                Get started
              </button>
            </div>
          ) : (
            <div
              onClick={() => {
                setDrawerOpen(false);
                setAccountManagerOpen(true);
              }}
              className="cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${badge.bg} ${badge.text}`}
                >
                  {badge.label}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[14px] font-bold uppercase text-slate-900 dark:text-white truncate">
                      {user?.fullName || activeAccount.accountName}
                    </span>
                    {activeAccount.displayAccountType && (
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#2196F3]/20 text-[#2196F3] shrink-0">
                        {activeAccount.displayAccountType}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-medium text-[#2196F3] truncate">
                    {activeAccount.adapterType === 'trade_deriv_cfd'
                      ? 'DERIV SVG LLC'
                      : activeAccount.brokerCompany || activeAccount.brokerName}
                  </div>
                  <div className="text-[12px] text-slate-500 dark:text-[#9CA3AF] truncate font-mono-num">
                    {activeAccount.accountNumber} —{' '}
                    {activeAccount.adapterType === 'trade_deriv_cfd' &&
                    (!activeAccount.serverName || /trade[-_ ]?deriv/i.test(activeAccount.serverName))
                      ? activeAccount.displayAccountType === 'demo'
                        ? 'Deriv-Demo'
                        : 'Deriv-Server-02'
                      : activeAccount.serverName}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDrawerOpen(false);
                  setAccountManagerOpen(true);
                }}
                className="mt-3 text-[13px] font-medium text-[#2196F3] hover:underline"
              >
                Manage accounts
              </button>
            </div>
          )}
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 overflow-y-auto py-2">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => navigateTo(item.tab)}
                className="w-full px-5 py-3 flex items-center justify-between text-left hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
              >
                <div className="flex items-center gap-5">
                  <Icon className="w-5 h-5 text-slate-500 dark:text-[#D1D5DB] stroke-[1.75]" />
                  <span className="text-[14px] font-medium text-slate-800 dark:text-[#F3F4F6]">
                    {item.label}
                  </span>
                </div>
                {item.badge && (
                  <span className="px-2.5 py-0.5 rounded-full border border-[#2196F3] text-[#2196F3] text-[11px] font-medium">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Subtle bottom session sign out */}
        <div className="border-t border-slate-200 dark:border-white/10 px-3 py-2">
          <button
            type="button"
            onClick={() => {
              setDrawerOpen(false);
              void logout();
            }}
            className="w-full px-3 py-2 flex items-center gap-3 text-[13px] text-slate-500 dark:text-[#9CA3AF] hover:text-red-500 rounded-lg"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign out of profile</span>
          </button>
        </div>
      </aside>
    </div>
  );
};
