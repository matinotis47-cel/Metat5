import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  CandlestickChart,
  TrendingUp,
  History,
  MessageSquare,
  Smartphone,
  Monitor,
  Menu,
} from 'lucide-react';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { TerminalProvider, useTerminal } from './context/TerminalContext';
import { calculateAccountLiveMetrics } from './utils/mt5Math';
import { UserAuthScreen } from './components/auth/UserAuthScreen';
import { AccountManagementScreen } from './components/auth/AccountManagementScreen';
import { BrokerLoginScreen } from './components/auth/BrokerLoginScreen';
import { QuotesScreen } from './components/mt5/QuotesScreen';
import { ChartsScreen } from './components/mt5/ChartsScreen';
import { TradeScreen } from './components/mt5/TradeScreen';
import { HistoryScreen } from './components/mt5/HistoryScreen';
import { MessagesScreen } from './components/mt5/MessagesScreen';
import { SettingsScreen } from './components/mt5/SettingsScreen';
import {
  MailboxScreen,
  NewsScreen,
  JournalScreen,
  CalendarScreen,
  AboutScreen,
  CommunityScreen,
  AlgoTradingScreen,
  UserGuideScreen,
} from './components/mt5/DrawerScreens';
import { NavigationDrawer } from './components/mt5/NavigationDrawer';
import { NewOrderModal } from './components/mt5/NewOrderModal';
import { AdminLoginModal } from './components/admin/AdminLoginModal';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { EULA_POLICY_VERSION, type Mt5Tab } from './types/mt5';

function readLocalEulaVersion(userId: string | null | undefined): string | null {
  if (!userId) return null;
  try {
    return (
      window.localStorage.getItem(`mt5_terms_accepted_v1:${userId}`) ??
      window.localStorage.getItem(`metat5:eula:${userId}`)
    );
  } catch {
    return null;
  }
}

function sanitizeConsentCookieKey(userId: string): string {
  return `mt5_terms_accepted_v1_${userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
}

function readCookieEulaVersion(userId: string | null | undefined): string | null {
  if (!userId || typeof document === 'undefined') return null;
  try {
    const key = sanitizeConsentCookieKey(userId);
    const parts = document.cookie ? document.cookie.split(';') : [];
    for (const raw of parts) {
      const idx = raw.indexOf('=');
      if (idx <= 0) continue;
      const name = raw.slice(0, idx).trim();
      if (name === key) {
        return decodeURIComponent(raw.slice(idx + 1).trim());
      }
    }
    return null;
  } catch {
    return null;
  }
}

function writeCookieEulaVersion(userId: string, version: string): void {
  if (typeof document === 'undefined') return;
  try {
    const key = sanitizeConsentCookieKey(userId);
    const secure = typeof window !== 'undefined' && window.location?.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${key}=${encodeURIComponent(version)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  } catch {
    // Ignore restricted cookie environment errors
  }
}

function writeLocalEulaVersion(userId: string, version: string): void {
  try {
    window.localStorage.setItem(`mt5_terms_accepted_v1:${userId}`, version);
  } catch {
    // Ignore storage quota or restricted iframe storage errors
  }
  writeCookieEulaVersion(userId, version);
}

const MT5_TABS: Array<{ id: Mt5Tab; label: string; icon: React.ComponentType<any> }> = [
  { id: 'quotes', label: 'Quotes', icon: ArrowUpDown },
  { id: 'chart', label: 'Charts', icon: CandlestickChart },
  { id: 'trade', label: 'Trade', icon: TrendingUp },
  { id: 'history', label: 'History', icon: History },
  { id: 'messages', label: 'Messages', icon: MessageSquare },
];

const TerminalShell: React.FC = () => {
  const {
    user,
    activeAccount,
    positions,
    quotes,
    specs,
    activeTab,
    setActiveTab,
    setSettingsView,
    setDrawerOpen,
    setAccountManagerOpen,
    accountManagerOpen,
    brokerLoginOpen,
    newOrderSymbol,
    logout,
    apiFetch,
    updatePreferences,
    recordQuotesAdminTap,
    resetQuotesAdminTap,
    legalModalOpen,
    setLegalModalOpen,
    authHydrating,
    ssoHandoffActive,
  } = useTerminal();

  const [desktopRightTab, setDesktopRightTab] = useState<
    'trade' | 'history' | 'messages' | 'settings'
  >('trade');
  const [forceMobilePreview, setForceMobilePreview] = useState(false);
  const [acceptedEulaKey, setAcceptedEulaKey] = useState<string | null>(null);

  const userConsentKey = user ? `${user.id}:${EULA_POLICY_VERSION}` : null;
  const serverEulaAccepted = user?.preferences?.eulaAcceptedVersion === EULA_POLICY_VERSION;
  const localEulaAccepted = user ? readLocalEulaVersion(user.id) === EULA_POLICY_VERSION : false;
  const cookieEulaAccepted = user ? readCookieEulaVersion(user.id) === EULA_POLICY_VERSION : false;
  const eulaAccepted = Boolean(
    user &&
      (ssoHandoffActive ||
        serverEulaAccepted ||
        localEulaAccepted ||
        cookieEulaAccepted ||
        acceptedEulaKey === userConsentKey)
  );

  const handleAcceptEula = () => {
    if (!user) return;
    const acceptedAt = new Date().toISOString();
    writeLocalEulaVersion(user.id, EULA_POLICY_VERSION);
    setAcceptedEulaKey(`${user.id}:${EULA_POLICY_VERSION}`);
    setLegalModalOpen(false);
    void apiFetch('/api/auth/consent', {
      method: 'POST',
      body: JSON.stringify({ version: EULA_POLICY_VERSION, accepted: true }),
    })
      .then((res) => {
        if (!res.ok) {
          return updatePreferences({
            eulaAcceptedVersion: EULA_POLICY_VERSION,
            eulaAcceptedAt: acceptedAt,
          });
        }
        return undefined;
      })
      .catch(() => {
        void updatePreferences({
          eulaAcceptedVersion: EULA_POLICY_VERSION,
          eulaAcceptedAt: acceptedAt,
        });
      });
  };

  const totalFloatingPnl = useMemo(
    () =>
      calculateAccountLiveMetrics({
        balance: activeAccount?.balance ?? 0,
        credit: activeAccount?.credit ?? 0,
        margin: activeAccount?.margin ?? 0,
        positions,
        quotes,
        specs,
      }).totalFloating,
    [activeAccount, positions, quotes, specs]
  );

  if (!user && authHydrating) {
    return (
      <div className="min-h-screen bg-[#000000] text-white flex flex-col items-center justify-center gap-3 p-4">
        <div className="w-9 h-9 rounded-full border-2 border-[#2196F3]/30 border-t-[#2196F3] animate-spin" />
        <p className="text-xs text-[#9CA3AF]">Connecting to DERIV SVG LLC terminal...</p>
      </div>
    );
  }

  if (!user) {
    return <UserAuthScreen />;
  }

  const showAccountInfoInBottom = user.preferences?.accountInfoInBottomMenu ?? true;
  const hasPositions = positions.length > 0;
  const tradeTabPillValue = activeAccount
    ? hasPositions
      ? totalFloatingPnl.toFixed(2)
      : activeAccount.balance.toFixed(2)
    : null;

  const handleTabPress = (tab: Mt5Tab) => {
    if (tab === 'quotes') {
      recordQuotesAdminTap();
    } else {
      resetQuotesAdminTap();
    }
    setActiveTab(tab);
    if (tab === 'settings') setSettingsView('root');
  };

  const renderMobileScreen = () => {
    switch (activeTab) {
      case 'quotes':
        return <QuotesScreen />;
      case 'chart':
        return <ChartsScreen />;
      case 'trade':
        return <TradeScreen />;
      case 'history':
        return <HistoryScreen />;
      case 'messages':
        return <MessagesScreen />;
      case 'settings':
        return <SettingsScreen />;
      case 'news':
        return <NewsScreen />;
      case 'mailbox':
        return <MailboxScreen />;
      case 'journal':
        return <JournalScreen />;
      case 'calendar':
        return <CalendarScreen />;
      case 'community':
        return <CommunityScreen />;
      case 'algo':
        return <AlgoTradingScreen />;
      case 'guide':
        return <UserGuideScreen />;
      case 'about':
        return <AboutScreen />;
      default:
        return <QuotesScreen />;
    }
  };

  const renderBottomNav = (extraClass = '') => (
    <nav
      className={`h-14 bg-white dark:bg-[#000000] border-t border-slate-200 dark:border-white/5 grid grid-cols-5 shrink-0 ${extraClass}`}
    >
      {MT5_TABS.map((tab) => {
        const Icon = tab.icon;
        const active = activeTab === tab.id;
        const isTradeWithPill =
          tab.id === 'trade' && showAccountInfoInBottom && tradeTabPillValue !== null;

        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => handleTabPress(tab.id)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
              active ? 'text-[#2196F3]' : 'text-slate-500 dark:text-[#9CA3AF]'
            }`}
          >
            <Icon className="w-[19px] h-[19px] stroke-[1.9]" />
            {isTradeWithPill ? (
              <span
                className={`px-2 py-[1px] rounded-full text-[10px] font-mono-num font-medium leading-tight ${
                  hasPositions
                    ? totalFloatingPnl >= 0
                      ? 'bg-[#2196F3]/20 text-[#2196F3]'
                      : 'bg-[#E53935]/20 text-[#E53935]'
                    : 'bg-slate-200 dark:bg-[#1E2229] text-slate-800 dark:text-[#D1D5DB]'
                }`}
              >
                {tradeTabPillValue}
              </span>
            ) : (
              <span className="text-[10px] font-medium leading-tight">{tab.label}</span>
            )}
          </button>
        );
      })}
    </nav>
  );

  // Welcome to MetaTrader 5 EULA Modal (Exact Screenshot 221416)
  const renderEulaModal = () => {
    if (eulaAccepted && !legalModalOpen) return null;
    const isReviewMode = eulaAccepted && legalModalOpen;
    return (
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-5">
        <div className="w-full max-w-sm bg-white dark:bg-[#232730] text-slate-900 dark:text-white rounded-2xl p-6 shadow-2xl space-y-4">
          <h2 className="text-[17px] font-semibold text-center pb-2 border-b border-slate-200 dark:border-white/15">
            Welcome to MetaTrader 5!
          </h2>

          <div className="space-y-3 text-[12px] leading-relaxed text-slate-600 dark:text-[#D1D5DB]">
            <p>
              In accordance with applicable laws and regulations, to operate, analyze or provide
              services through the application, we are required to request your consent for data
              collection, including access to personal information (Name, Email address), App info
              and performance, and session identifiers as listed in the{' '}
              <span className="text-[#2196F3]">Privacy Policy</span>.
            </p>
            <p>
              We will collect the necessary information only after you provide us with your consent,
              and such consent will not be used to access any information for purposes unrelated to
              this.
            </p>
            <p>
              We do not share your personal information with third parties. We are committed to
              strictly protecting the security of your personal information.
            </p>
            <p className="font-medium text-slate-900 dark:text-white">
              By pressing the ACCEPT button you acknowledge and agree with the terms and conditions
              of the <span className="text-[#2196F3]">EULA</span> and the{' '}
              <span className="text-[#2196F3]">Privacy Policy</span>, including consent to data
              collection as described.
            </p>
          </div>

          {isReviewMode ? (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setLegalModalOpen(false)}
                className="w-full h-10 rounded-full bg-[#2196F3] hover:bg-[#1E88E5] text-white text-[13px] font-medium"
              >
                Close
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={handleAcceptEula}
                className="h-10 rounded-full bg-[#2196F3] hover:bg-[#1E88E5] text-white text-[13px] font-medium"
              >
                Accept
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="h-10 rounded-full border border-[#2196F3] text-[#2196F3] text-[13px] font-medium"
              >
                Decline
              </button>
            </div>
          )}

          <p className="text-[11px] text-slate-500 dark:text-[#9CA3AF] leading-snug">
            To trade using real money, you need to apply for a real trading account by entering into
            a separate agreement with a financial services company.
          </p>
        </div>
      </div>
    );
  };

  return (
    <div className="h-screen w-full overflow-hidden bg-white dark:bg-[#000000] flex flex-col">
      {/* Desktop Multi-Pane Workspace Bar (>= 1024px) */}
      <div className="hidden lg:flex h-11 bg-white dark:bg-[#0B0D12] border-b border-slate-200 dark:border-white/10 px-3 items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-white"
            aria-label="Open Navigation Drawer"
          >
            <Menu className="w-4 h-4" />
          </button>
          <span className="text-sm font-bold text-slate-900 dark:text-white">
            MetaTrader <span className="text-[#F5B727]">5</span>
          </span>
          {activeAccount && (
            <button
              type="button"
              onClick={() => setAccountManagerOpen(true)}
              className="text-xs font-mono-num text-slate-600 dark:text-[#9CA3AF] hover:text-[#2196F3] flex items-center gap-2"
            >
              <span>
                #{activeAccount.accountNumber} ·{' '}
                {activeAccount.adapterType === 'trade_deriv_cfd' &&
                (!activeAccount.serverName || /trade[-_ ]?deriv/i.test(activeAccount.serverName))
                  ? activeAccount.displayAccountType === 'demo'
                    ? 'Deriv-Demo'
                    : 'Deriv-Server-02'
                  : activeAccount.serverName}
              </span>
              {activeAccount.displayAccountType && (
                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#2196F3]/20 text-[#2196F3]">
                  {activeAccount.displayAccountType}
                </span>
              )}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-[#161920] rounded-lg">
          <button
            type="button"
            onClick={() => setForceMobilePreview(false)}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 ${
              !forceMobilePreview
                ? 'bg-white dark:bg-[#000000] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 dark:text-[#9CA3AF]'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>Terminal Workspace</span>
          </button>
          <button
            type="button"
            onClick={() => setForceMobilePreview(true)}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 ${
              forceMobilePreview
                ? 'bg-white dark:bg-[#000000] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 dark:text-[#9CA3AF]'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Mobile Layout</span>
          </button>
        </div>
      </div>

      {/* Responsive Body */}
      {forceMobilePreview ? (
        <div className="flex-1 flex items-center justify-center p-4 overflow-hidden bg-slate-100 dark:bg-[#080A0F]">
          <div className="w-[390px] h-[810px] max-h-full bg-white dark:bg-[#000000] border border-slate-300 dark:border-white/15 rounded-[34px] shadow-2xl overflow-hidden flex flex-col">
            <div className="flex-1 min-h-0 overflow-hidden">{renderMobileScreen()}</div>
            {activeTab !== 'calendar' && renderBottomNav()}
          </div>
        </div>
      ) : (
        <>
          {/* Mobile Native Single-Pane Layout (< 1024px) */}
          <div className="flex-1 flex flex-col min-h-0 lg:hidden">
            <div className="flex-1 min-h-0 overflow-hidden">{renderMobileScreen()}</div>
            {activeTab !== 'calendar' && renderBottomNav('pb-safe')}
          </div>

          {/* Desktop 3-Column Full-Viewport Terminal (>= 1024px) */}
          <div className="hidden lg:grid lg:grid-cols-12 flex-1 min-h-0">
            <section className="col-span-3 border-r border-slate-200 dark:border-white/10 min-h-0 overflow-hidden">
              <QuotesScreen />
            </section>
            <section className="col-span-5 border-r border-slate-200 dark:border-white/10 min-h-0 overflow-hidden">
              <ChartsScreen />
            </section>
            <section className="col-span-4 flex flex-col min-h-0 overflow-hidden">
              <div className="h-10 bg-white dark:bg-[#000000] border-b border-slate-200 dark:border-white/10 grid grid-cols-4 shrink-0">
                {(['trade', 'history', 'messages', 'settings'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setDesktopRightTab(t);
                      setActiveTab(t);
                      if (t === 'settings') setSettingsView('root');
                    }}
                    className={`text-xs font-semibold capitalize border-b-2 ${
                      desktopRightTab === t
                        ? 'border-[#2196F3] text-[#2196F3]'
                        : 'border-transparent text-slate-500 dark:text-[#8E9299]'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="flex-1 min-h-0 overflow-hidden">
                {activeTab === 'news' ||
                activeTab === 'mailbox' ||
                activeTab === 'journal' ||
                activeTab === 'calendar' ||
                activeTab === 'community' ||
                activeTab === 'algo' ||
                activeTab === 'guide' ||
                activeTab === 'about' ? (
                  <div className="h-full flex flex-col">
                    <div className="flex-1 min-h-0 overflow-hidden">{renderMobileScreen()}</div>
                  </div>
                ) : (
                  <>
                    {desktopRightTab === 'trade' && <TradeScreen />}
                    {desktopRightTab === 'history' && <HistoryScreen />}
                    {desktopRightTab === 'messages' && <MessagesScreen />}
                    {desktopRightTab === 'settings' && <SettingsScreen />}
                  </>
                )}
              </div>
            </section>
          </div>
        </>
      )}

      {/* Overlays & Modals */}
      {renderEulaModal()}
      <NavigationDrawer />
      {accountManagerOpen && <AccountManagementScreen />}
      {brokerLoginOpen && <BrokerLoginScreen />}
      {newOrderSymbol && <NewOrderModal />}
      <AdminLoginModal />
      <AdminDashboard />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <TerminalProvider>
        <TerminalShell />
      </TerminalProvider>
    </ErrorBoundary>
  );
}
