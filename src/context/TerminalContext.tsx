import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  AccountVisibilityMode,
  BrokerItem,
  HistoryDealClient,
  JournalLogClient,
  LiveQuoteClient,
  Mt5Tab,
  NotificationClient,
  OrderClient,
  PositionClient,
  SettingsSubView,
  SymbolSpecClient,
  SyncDiagnostics,
  TradingAccountClient,
  UserPreferences,
  UserProfile,
} from '../types/mt5';

interface TerminalContextValue {
  token: string | null;
  adminToken: string | null;
  adminProfile: { id: string; email: string; fullName: string; roleName: string } | null;
  user: UserProfile | null;
  accounts: TradingAccountClient[];
  activeAccount: TradingAccountClient | null;
  syncDiagnostics: SyncDiagnostics | null;
  syncStale: boolean;
  brokers: BrokerItem[];
  specs: Record<string, SymbolSpecClient>;
  quotes: Record<string, LiveQuoteClient>;
  positions: PositionClient[];
  orders: OrderClient[];
  history: HistoryDealClient[];
  notifications: NotificationClient[];
  journalLogs: JournalLogClient[];
  accountVisibilityMode: AccountVisibilityMode;
  wsConnected: boolean;
  metaquotesId: string;
  authHydrating: boolean;
  ssoHandoffActive: boolean;

  activeTab: Mt5Tab;
  setActiveTab: (tab: Mt5Tab) => void;
  settingsView: SettingsSubView;
  setSettingsView: (view: SettingsSubView) => void;
  selectedSymbol: string;
  setSelectedSymbol: (symbol: string) => void;
  chartTimeframe: string;
  setChartTimeframe: (tf: string) => void;

  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  accountManagerOpen: boolean;
  setAccountManagerOpen: (open: boolean) => void;
  brokerLoginOpen: boolean;
  setBrokerLoginOpen: (open: boolean) => void;
  mql5AuthOpen: boolean;
  setMql5AuthOpen: (open: boolean) => void;
  newOrderSymbol: string | null;
  setNewOrderSymbol: (symbol: string | null) => void;
  adminLoginOpen: boolean;
  setAdminLoginOpen: (open: boolean) => void;
  adminDashboardOpen: boolean;
  setAdminDashboardOpen: (open: boolean) => void;
  legalModalOpen: boolean;
  setLegalModalOpen: (open: boolean) => void;
  recordQuotesAdminTap: () => void;
  resetQuotesAdminTap: () => void;

  isDark: boolean;
  isPureBlack: boolean;
  setTheme: (theme: 'light' | 'dark' | 'system' | 'pure_black') => Promise<void>;
  updatePreferences: (patch: Partial<UserPreferences>, watchlistSymbols?: string[]) => Promise<void>;
  loginWithToken: (token: string, user: UserProfile) => Promise<void>;
  logout: () => Promise<void>;
  setAdminSession: (
    token: string | null,
    admin: { id: string; email: string; fullName: string; roleName: string } | null
  ) => void;
  refreshTradingState: (overrideToken?: string, overrideAccountId?: string) => Promise<void>;
  refreshAccounts: () => Promise<void>;
  refreshBrokers: () => Promise<void>;
  selectAccount: (accountId: string) => Promise<void>;
  apiFetch: (url: string, init?: RequestInit, useAdminToken?: boolean) => Promise<Response>;
}

const TerminalContext = createContext<TerminalContextValue | null>(null);

function deriveMetaquotesId(seed?: string | null): string {
  if (!seed) return '6AFB9334';
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 8);
}

export const TerminalProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Tokens held strictly in React state (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminProfile, setAdminProfile] = useState<{
    id: string;
    email: string;
    fullName: string;
    roleName: string;
  } | null>(null);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [accounts, setAccounts] = useState<TradingAccountClient[]>([]);
  const [activeAccount, setActiveAccount] = useState<TradingAccountClient | null>(null);
  const [syncDiagnostics, setSyncDiagnostics] = useState<SyncDiagnostics | null>(null);
  const [syncStale, setSyncStale] = useState(false);
  const [brokers, setBrokers] = useState<BrokerItem[]>([]);
  const [specs, setSpecs] = useState<Record<string, SymbolSpecClient>>({});
  const [quotes, setQuotes] = useState<Record<string, LiveQuoteClient>>({});
  const [positions, setPositions] = useState<PositionClient[]>([]);
  const [orders, setOrders] = useState<OrderClient[]>([]);
  const [history, setHistory] = useState<HistoryDealClient[]>([]);
  const [notifications, setNotifications] = useState<NotificationClient[]>([]);
  const [journalLogs, setJournalLogs] = useState<JournalLogClient[]>([]);
  const [accountVisibilityMode, setAccountVisibilityMode] =
    useState<AccountVisibilityMode>('hide_classification');
  const [wsConnected, setWsConnected] = useState(false);
  const [authHydrating, setAuthHydrating] = useState(true);
  const [ssoHandoffActive, setSsoHandoffActive] = useState(false);

  const [activeTab, setActiveTab] = useState<Mt5Tab>('quotes');
  const [settingsView, setSettingsView] = useState<SettingsSubView>('root');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('Volatility 75 Index');
  const [chartTimeframe, setChartTimeframe] = useState<string>('M5');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [accountManagerOpen, setAccountManagerOpen] = useState(false);
  const [brokerLoginOpen, setBrokerLoginOpen] = useState(false);
  const [mql5AuthOpen, setMql5AuthOpen] = useState(false);
  const [newOrderSymbol, setNewOrderSymbol] = useState<string | null>(null);
  const [adminLoginOpen, setAdminLoginOpen] = useState(false);
  const [adminDashboardOpen, setAdminDashboardOpen] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const wsConnectedRef = useRef(false);
  const wsFailuresRef = useRef(0);
  const lastInitialMarketKeyRef = useRef<string | null>(null);
  const quotesTapCountRef = useRef(0);
  const lastQuotesTapAtRef = useRef(0);
  const activeAccountIdRef = useRef<string | null>(null);
  activeAccountIdRef.current = activeAccount?.id ?? null;
  const fetchEpochRef = useRef(0);
  const lastUserIdRef = useRef<string | null>(null);
  const lastExternalUserIdRef = useRef<string | null>(null);
  const wsLastSeqRef = useRef<number | null>(null);
  const selectedSymbolRef = useRef<string>(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;
  const watchlistSymbolsRef = useRef<string[]>(user?.watchlistSymbols ?? []);
  watchlistSymbolsRef.current = user?.watchlistSymbols ?? [];

  const clearCachedBrowserAccountState = useCallback(() => {
    try {
      const shouldClearKey = (key: string) =>
        /(selected.?account|active.?account|account.?id|accounts|balance|equity|margin|position|order|history|terminal|metat5.?cache|mt5.?cache)/i.test(
          key
        ) &&
        !key.startsWith('mt5_terms_accepted_v1:') &&
        !key.startsWith('metat5:eula:');
      for (const storage of [window.localStorage, window.sessionStorage]) {
        const toRemove: string[] = [];
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (k && shouldClearKey(k)) toRemove.push(k);
        }
        for (const k of toRemove) storage.removeItem(k);
      }
    } catch {
      // Ignore storage access errors in restricted WebViews
    }
  }, []);

  const resetClientTerminalState = useCallback(() => {
    fetchEpochRef.current += 1;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    wsConnectedRef.current = false;
    wsLastSeqRef.current = null;
    setWsConnected(false);
    lastInitialMarketKeyRef.current = null;
    activeAccountIdRef.current = null;
    setAccounts([]);
    setActiveAccount(null);
    setSyncDiagnostics(null);
    setSyncStale(false);
    setPositions([]);
    setOrders([]);
    setHistory([]);
    setNotifications([]);
    setJournalLogs([]);
    setBrokers([]);
    clearCachedBrowserAccountState();
  }, [clearCachedBrowserAccountState]);

  const resetQuotesAdminTap = useCallback(() => {
    quotesTapCountRef.current = 0;
  }, []);

  const recordQuotesAdminTap = useCallback(() => {
    const now = Date.now();
    if (now - lastQuotesTapAtRef.current > 4000) {
      quotesTapCountRef.current = 0;
    }
    lastQuotesTapAtRef.current = now;
    quotesTapCountRef.current += 1;

    if (quotesTapCountRef.current >= 20) {
      quotesTapCountRef.current = 0;
      setAdminLoginOpen(true);
    }
  }, []);

  const apiFetch = useCallback(
    async (url: string, init: RequestInit = {}, useAdminToken = false): Promise<Response> => {
      const activeTok = useAdminToken ? adminToken : token;
      const headers = new Headers(init.headers);
      if (activeTok) {
        headers.set('Authorization', `Bearer ${activeTok}`);
      }
      if (typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...init, credentials: 'include', headers });
      if (res.status === 401 && !useAdminToken && url !== '/api/auth/logout' && url !== '/api/auth/sso/logout') {
        try {
          const ssoRes = await fetch('/api/auth/sso/session', { credentials: 'include' });
          if (ssoRes.ok) {
            const ssoData = (await ssoRes.json()) as {
              authenticated?: boolean;
              token?: string;
              user?: UserProfile;
            };
            if (ssoData.authenticated && ssoData.token && ssoData.user) {
              if (
                lastUserIdRef.current &&
                (lastUserIdRef.current !== ssoData.user.id ||
                  lastExternalUserIdRef.current !== (ssoData.user.externalUserId ?? null))
              ) {
                resetClientTerminalState();
              }
              lastUserIdRef.current = ssoData.user.id;
              lastExternalUserIdRef.current = ssoData.user.externalUserId ?? null;
              setToken(ssoData.token);
              setUser(ssoData.user);
              const retryHeaders = new Headers(init.headers);
              retryHeaders.set('Authorization', `Bearer ${ssoData.token}`);
              if (typeof init.body === 'string' && !retryHeaders.has('Content-Type')) {
                retryHeaders.set('Content-Type', 'application/json');
              }
              return fetch(url, { ...init, credentials: 'include', headers: retryHeaders });
            }
          }
        } catch {
          // Keep original 401 response if transient cookie refresh fails
        }
      }
      return res;
    },
    [token, adminToken, resetClientTerminalState]
  );

  // Sync theme to document root (Pure Black default matching uploaded Android MT5 screenshots)
  const themePref = user?.preferences?.theme ?? 'pure_black';
  const [systemDark, setSystemDark] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const isPureBlack = themePref === 'pure_black';
  const isDark =
    themePref === 'pure_black' ||
    themePref === 'dark' ||
    (themePref === 'system' && systemDark);
  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDark]);

  const metaquotesId = deriveMetaquotesId(user?.id);

  const refreshAccounts = useCallback(
    async (overrideToken?: string) => {
      const tok = overrideToken ?? token;
      if (!tok) return;
      const epoch = fetchEpochRef.current;
      const res = await fetch('/api/brokers/accounts', {
        credentials: 'include',
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (fetchEpochRef.current !== epoch) return;
      if (res.ok) {
        const data = (await res.json()) as {
          accounts: TradingAccountClient[];
          accountClassificationVisibility: AccountVisibilityMode;
        };
        if (fetchEpochRef.current !== epoch) return;
        setAccounts(data.accounts);
        setAccountVisibilityMode(data.accountClassificationVisibility);
        const sel = data.accounts.find((a) => a.isSelected) ?? data.accounts[0] ?? null;
        setActiveAccount(sel);
      }
    },
    [token]
  );

  const refreshBrokers = useCallback(
    async (overrideToken?: string) => {
      const tok = overrideToken ?? token;
      if (!tok) return;
      const epoch = fetchEpochRef.current;
      const res = await fetch('/api/brokers', {
        credentials: 'include',
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (fetchEpochRef.current !== epoch) return;
      if (res.ok) {
        const data = (await res.json()) as { brokers: BrokerItem[] };
        if (fetchEpochRef.current !== epoch) return;
        setBrokers(data.brokers);
      }
    },
    [token]
  );

  const refreshTradingState = useCallback(
    async (overrideToken?: string, overrideAccountId?: string) => {
      const tok = overrideToken ?? token;
      if (!tok) return;
      const epoch = fetchEpochRef.current;
      const targetAccId = overrideAccountId ?? undefined;
      const overviewUrl = targetAccId
        ? `/api/trading/overview?accountId=${encodeURIComponent(targetAccId)}`
        : '/api/trading/overview';
      const res = await fetch(overviewUrl, {
        credentials: 'include',
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (fetchEpochRef.current !== epoch) return;
      if (res.ok) {
        const data = (await res.json()) as {
          account: TradingAccountClient | null;
          syncDiagnostics?: SyncDiagnostics | null;
          positions: PositionClient[];
          orders: OrderClient[];
          history: HistoryDealClient[];
          notifications: NotificationClient[];
          journalLogs: JournalLogClient[];
        };
        if (fetchEpochRef.current !== epoch) return;
        if (data.account) {
          const hydrated = data.account;
          setActiveAccount(hydrated);
          setAccounts((prev) =>
            prev.some((a) => a.id === hydrated.id)
              ? prev.map((a) => (a.id === hydrated.id ? hydrated : a))
              : [...prev, hydrated]
          );
          setSyncStale(
            hydrated.connectionStatus === 'error' ||
              hydrated.connectionStatus === 'disconnected' ||
              hydrated.balanceSource === 'stale_cached'
          );
        } else {
          setActiveAccount(null);
        }
        setSyncDiagnostics(data.syncDiagnostics ?? null);
        setPositions(data.positions);
        setOrders(data.orders);
        setHistory(data.history);
        setNotifications(data.notifications);
        setJournalLogs(data.journalLogs);
      } else {
        setSyncStale(true);
      }
    },
    [token]
  );

  const loadMarketQuotesOnly = useCallback(
    async (overrideToken?: string, overrideAccountId?: string | null) => {
      const tok = overrideToken ?? token;
      if (!tok) return;
      const accId = overrideAccountId !== undefined ? overrideAccountId : activeAccountIdRef.current;
      const quotesUrl = accId
        ? `/api/market/quotes?accountId=${encodeURIComponent(accId)}`
        : '/api/market/quotes';
      const quotesRes = await fetch(quotesUrl, {
        credentials: 'include',
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (quotesRes.ok) {
        const data = (await quotesRes.json()) as { quotes: LiveQuoteClient[] };
        const map: Record<string, LiveQuoteClient> = {};
        for (const q of data.quotes) map[q.symbol] = q;
        setQuotes(map);
      }
    },
    [token]
  );

  const loadMarketInitial = useCallback(
    async (overrideToken?: string, overrideAccountId?: string | null) => {
      const tok = overrideToken ?? token;
      if (!tok) return;
      const accId = overrideAccountId !== undefined ? overrideAccountId : activeAccountIdRef.current;
      const quotesUrl = accId
        ? `/api/market/quotes?accountId=${encodeURIComponent(accId)}`
        : '/api/market/quotes';
      const [specsRes, quotesRes] = await Promise.all([
        fetch('/api/market/specs', { credentials: 'include', headers: { Authorization: `Bearer ${tok}` } }),
        fetch(quotesUrl, { credentials: 'include', headers: { Authorization: `Bearer ${tok}` } }),
      ]);
      if (specsRes.ok) {
        const data = (await specsRes.json()) as { specs: SymbolSpecClient[] };
        const map: Record<string, SymbolSpecClient> = {};
        for (const s of data.specs) map[s.symbol] = s;
        setSpecs(map);
      }
      if (quotesRes.ok) {
        const data = (await quotesRes.json()) as { quotes: LiveQuoteClient[] };
        const map: Record<string, LiveQuoteClient> = {};
        for (const q of data.quotes) map[q.symbol] = q;
        setQuotes(map);
      }
    },
    [token]
  );

  useEffect(() => {
    if (token && activeAccount?.id) {
      const fetchKey = `${token}:${activeAccount.id}`;
      if (lastInitialMarketKeyRef.current === fetchKey) return;
      lastInitialMarketKeyRef.current = fetchKey;
      void loadMarketInitial(token, activeAccount.id);
    }
  }, [token, activeAccount?.id, loadMarketInitial]);

  const loginWithToken = useCallback(
    async (newToken: string, newUser: UserProfile) => {
      const prevUserId = lastUserIdRef.current;
      const prevExtId = lastExternalUserIdRef.current;
      const nextExtId = newUser.externalUserId ?? null;
      if (prevUserId !== newUser.id || prevExtId !== nextExtId) {
        resetClientTerminalState();
      }
      lastUserIdRef.current = newUser.id;
      lastExternalUserIdRef.current = nextExtId;
      setToken(newToken);
      setUser(newUser);
      if (newUser.watchlistSymbols && newUser.watchlistSymbols.length > 0) {
        setSelectedSymbol(newUser.watchlistSymbols[0]);
      }
      lastInitialMarketKeyRef.current = `${newToken}:initial`;
      await Promise.all([
        loadMarketInitial(newToken, null),
        refreshBrokers(newToken),
        refreshAccounts(newToken),
        refreshTradingState(newToken),
      ]);
    },
    [resetClientTerminalState, loadMarketInitial, refreshBrokers, refreshAccounts, refreshTradingState]
  );

  const logout = useCallback(async () => {
    if (token) {
      await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    }
    await fetch('/api/auth/sso/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    resetClientTerminalState();
    lastUserIdRef.current = null;
    lastExternalUserIdRef.current = null;
    setToken(null);
    setAdminToken(null);
    setAdminProfile(null);
    setAdminDashboardOpen(false);
    setUser(null);
    setSsoHandoffActive(false);
  }, [token, apiFetch, resetClientTerminalState]);

  // Silent SSO hydration: handles incoming ?sso_code=&state= (or ?ticket= / ?assertion=)
  // and strips sensitive parameters from browser URL immediately (zero UI changes).
  const ssoHydratedRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    const hydrateFromSsoCookie = async (attempt = 0): Promise<void> => {
      try {
        const res = await fetch('/api/auth/sso/session', { credentials: 'include' });
        if (cancelled) return;
        if (res.status >= 500) {
          if (attempt < 1) {
            await new Promise((r) => setTimeout(r, 1200));
            if (!cancelled) await hydrateFromSsoCookie(attempt + 1);
            return;
          }
          // Transient outage: allow retry on next focus/mount rather than locking signed out
          return;
        }
        ssoHydratedRef.current = true;
        if (!res.ok) return;
        const data = (await res.json()) as {
          authenticated?: boolean;
          token?: string;
          user?: UserProfile;
          ssoHandoff?: boolean;
        };
        if (!cancelled && data.authenticated && data.token && data.user) {
          if (data.ssoHandoff || data.user.authProvider === 'trade_deriv_oidc') {
            setSsoHandoffActive(true);
          }
          await loginWithToken(data.token, data.user);
        }
      } catch {
        if (attempt < 1 && !cancelled) {
          await new Promise((r) => setTimeout(r, 1200));
          if (!cancelled) await hydrateFromSsoCookie(attempt + 1);
        }
      } finally {
        if (!cancelled) setAuthHydrating(false);
      }
    };

    const hydrateFromIncomingSsoParams = async () => {
      try {
        const url = new URL(window.location.href);
        const ssoCode = url.searchParams.get('sso_code')?.trim() || '';
        const state = url.searchParams.get('state')?.trim() || '';
        const ticket =
          url.searchParams.get('ticket')?.trim() ||
          url.searchParams.get('assertion')?.trim() ||
          '';

        if (!ssoCode && !ticket) {
          await hydrateFromSsoCookie();
          return;
        }

        ssoHydratedRef.current = true;
        // Remove sensitive SSO parameters from browser URL immediately
        url.searchParams.delete('sso_code');
        url.searchParams.delete('state');
        url.searchParams.delete('ticket');
        url.searchParams.delete('assertion');
        url.searchParams.delete('token');
        url.searchParams.delete('token1');
        const cleaned = `${url.pathname}${url.search}${url.hash}` || '/';
        window.history.replaceState({}, document.title, cleaned);

        resetClientTerminalState();
        const endpoint = ssoCode ? '/api/auth/sso/redeem' : '/api/auth/sso/exchange';
        const body = ssoCode ? { sso_code: ssoCode, state: state || undefined } : { assertion: ticket };
        const res = await fetch(endpoint, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok || cancelled) {
          await hydrateFromSsoCookie();
          return;
        }
        const data = (await res.json()) as { token?: string; user?: UserProfile };
        if (!cancelled && data.token && data.user) {
          setSsoHandoffActive(true);
          await loginWithToken(data.token, data.user);
        }
      } catch {
        if (!cancelled) {
          await hydrateFromSsoCookie();
        }
      } finally {
        if (!cancelled) setAuthHydrating(false);
      }
    };

    const currentUrl = new URL(window.location.href);
    const hasIncomingSsoParam = Boolean(
      currentUrl.searchParams.get('sso_code')?.trim() ||
        currentUrl.searchParams.get('ticket')?.trim() ||
        currentUrl.searchParams.get('assertion')?.trim()
    );

    if (hasIncomingSsoParam || (!token && !ssoHydratedRef.current)) {
      void hydrateFromIncomingSsoParams();
    } else if (token) {
      setAuthHydrating(false);
    }

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data && typeof event.data === 'object' && event.data.type === 'OAUTH_AUTH_SUCCESS') {
        void hydrateFromSsoCookie();
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      cancelled = true;
      window.removeEventListener('message', onMessage);
    };
  }, [token, loginWithToken, resetClientTerminalState]);

  const setAdminSession = useCallback(
    (
      newAdminToken: string | null,
      admin: { id: string; email: string; fullName: string; roleName: string } | null
    ) => {
      setAdminToken(newAdminToken);
      setAdminProfile(admin);
    },
    []
  );

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>, watchlistSymbols?: string[]) => {
      if (!token || !user) return;
      const nextPrefs = { ...user.preferences, ...patch };
      setUser({
        ...user,
        preferences: nextPrefs,
        watchlistSymbols: watchlistSymbols ?? user.watchlistSymbols,
      });
      await apiFetch('/api/auth/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ preferences: patch, watchlistSymbols }),
      });
    },
    [token, user, apiFetch]
  );

  const setTheme = useCallback(
    async (theme: 'light' | 'dark' | 'system' | 'pure_black') => {
      await updatePreferences({ theme });
    },
    [updatePreferences]
  );

  const selectAccount = useCallback(
    async (accountId: string) => {
      const res = await apiFetch(`/api/brokers/accounts/${accountId}/select`, {
        method: 'POST',
      });
      if (res.ok) {
        setPositions([]);
        setOrders([]);
        setHistory([]);
        setActiveAccount((prev) => {
          const found = accounts.find((a) => a.id === accountId);
          return found ? { ...found, isSelected: true } : prev;
        });
        await refreshAccounts();
        await refreshTradingState(undefined, accountId);
      }
    },
    [apiFetch, accounts, refreshAccounts, refreshTradingState]
  );

  // WebSocket real-time streaming + fallback polling when WS unavailable (e.g. Vercel serverless)
  useEffect(() => {
    if (!token) return;

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const sendActiveSubscriptions = (ws: WebSocket | null) => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const merged = Array.from(
        new Set([selectedSymbolRef.current, ...watchlistSymbolsRef.current].filter(Boolean))
      );
      if (merged.length > 0) {
        try {
          ws.send(JSON.stringify({ type: 'subscribe', symbols: merged }));
        } catch {
          // ignore transient send error
        }
      }
    };

    const connectWs = () => {
      if (cancelled) return;
      const epochAtConnect = fetchEpochRef.current;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const sinceParam =
        wsLastSeqRef.current !== null ? `&sinceSeq=${encodeURIComponent(String(wsLastSeqRef.current))}` : '';
      const wsUrl = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}${sinceParam}`;
      let opened = false;
      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled || fetchEpochRef.current !== epochAtConnect) {
            ws.close();
            return;
          }
          opened = true;
          wsFailuresRef.current = 0;
          wsConnectedRef.current = true;
          setWsConnected(true);
          sendActiveSubscriptions(ws);
        };

        ws.onmessage = (ev) => {
          if (cancelled || fetchEpochRef.current !== epochAtConnect) return;
          try {
            const msg = JSON.parse(ev.data as string);
            if (typeof msg.seq === 'number' && Number.isFinite(msg.seq)) {
              if (wsLastSeqRef.current === null || msg.seq > wsLastSeqRef.current) {
                wsLastSeqRef.current = msg.seq;
              }
            }
            if (msg.type === 'init') {
              if (Array.isArray(msg.quotes)) {
                setQuotes((prev) => {
                  const map: Record<string, LiveQuoteClient> = { ...prev };
                  for (const q of msg.quotes) map[q.symbol] = q;
                  return map;
                });
              }
              if (msg.accountClassificationVisibility) {
                setAccountVisibilityMode(msg.accountClassificationVisibility);
              }
            } else if (msg.type === 'tick' && msg.quote) {
              setQuotes((prev) => ({ ...prev, [msg.quote.symbol]: msg.quote }));
            } else if (
              msg.type === 'trade:update' ||
              msg.type === 'ea:update' ||
              msg.type === 'trade:resync_required'
            ) {
              void refreshTradingState();
              void refreshAccounts();
            } else if (msg.type === 'account:equity') {
              setActiveAccount((prev) =>
                prev && prev.id === msg.accountId
                  ? {
                      ...prev,
                      equity: msg.equity,
                      margin: msg.margin,
                      freeMargin: msg.freeMargin,
                      marginLevel: msg.marginLevel,
                    }
                  : prev
              );
            } else if (msg.type === 'settings:visibility') {
              setAccountVisibilityMode(msg.accountClassificationVisibility);
              void refreshAccounts();
              void refreshBrokers();
              void refreshTradingState();
            }
          } catch {
            // ignore parse issues
          }
        };

        ws.onclose = () => {
          wsConnectedRef.current = false;
          setWsConnected(false);
          if (!cancelled && fetchEpochRef.current === epochAtConnect) {
            if (!opened) {
              wsFailuresRef.current += 1;
              // Serverless deployments (e.g. Vercel) do not terminate WebSockets; stop retrying after 3 failed handshakes
              if (wsFailuresRef.current >= 3) {
                return;
              }
            }
            const base = Math.min(60_000, Math.round(2500 * 2 ** Math.min(4, wsFailuresRef.current)));
            const jitter = Math.floor(Math.random() * Math.max(250, Math.round(base * 0.2)));
            reconnectTimer = setTimeout(connectWs, Math.min(60_000, base + jitter));
          }
        };

        ws.onerror = () => {
          ws.close();
        };
      } catch {
        wsConnectedRef.current = false;
        setWsConnected(false);
      }
    };

    connectWs();

    // Fallback HTTP sync if deployed on serverless environment without persistent WS
    const fallbackInterval = setInterval(() => {
      if (!wsConnectedRef.current && document.visibilityState === 'visible') {
        void loadMarketQuotesOnly();
        void refreshTradingState();
      }
    }, 12_000);

    return () => {
      cancelled = true;
      wsConnectedRef.current = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(fallbackInterval);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [token, loadMarketQuotesOnly, refreshTradingState, refreshAccounts, refreshBrokers]);

  // Keep WS symbol subscription synchronized with the actively viewed symbol & watchlist
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const merged = Array.from(
      new Set([selectedSymbol, ...(user?.watchlistSymbols ?? [])].filter(Boolean))
    );
    if (merged.length > 0) {
      try {
        ws.send(JSON.stringify({ type: 'subscribe', symbols: merged }));
      } catch {
        // ignore transient send error
      }
    }
  }, [selectedSymbol, user?.watchlistSymbols, wsConnected]);

  useEffect(() => {
    if (!token || !activeAccount || activeAccount.connectionStatus !== 'connecting') {
      return;
    }
    let cancelled = false;
    let attempts = 0;
    const timer = setInterval(async () => {
      if (cancelled || attempts >= 8) {
        clearInterval(timer);
        return;
      }
      attempts += 1;
      try {
        const res = await fetch(`/api/brokers/accounts/${activeAccount.id}/sync`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = (await res.json()) as { connectionStatus?: string };
        if (data.connectionStatus && data.connectionStatus !== 'connecting') {
          clearInterval(timer);
          await Promise.all([refreshAccounts(), refreshTradingState()]);
        }
      } catch {
        // Ignore transient background sync error
      }
    }, 6000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token, activeAccount?.id, activeAccount?.connectionStatus, refreshAccounts, refreshTradingState]);

  return (
    <TerminalContext.Provider
      value={{
        token,
        adminToken,
        adminProfile,
        user,
        accounts,
        activeAccount,
        syncDiagnostics,
        syncStale,
        brokers,
        specs,
        quotes,
        positions,
        orders,
        history,
        notifications,
        journalLogs,
        accountVisibilityMode,
        wsConnected,
        metaquotesId,
        authHydrating,
        ssoHandoffActive,
        activeTab,
        setActiveTab,
        settingsView,
        setSettingsView,
        selectedSymbol,
        setSelectedSymbol,
        chartTimeframe,
        setChartTimeframe,
        drawerOpen,
        setDrawerOpen,
        accountManagerOpen,
        setAccountManagerOpen,
        brokerLoginOpen,
        setBrokerLoginOpen,
        mql5AuthOpen,
        setMql5AuthOpen,
        newOrderSymbol,
        setNewOrderSymbol,
        adminLoginOpen,
        setAdminLoginOpen,
        adminDashboardOpen,
        setAdminDashboardOpen,
        legalModalOpen,
        setLegalModalOpen,
        recordQuotesAdminTap,
        resetQuotesAdminTap,
        isDark,
        isPureBlack,
        setTheme,
        updatePreferences,
        loginWithToken,
        logout,
        setAdminSession,
        refreshTradingState,
        refreshAccounts,
        refreshBrokers,
        selectAccount,
        apiFetch,
      }}
    >
      {children}
    </TerminalContext.Provider>
  );
};

export function useTerminal() {
  const ctx = useContext(TerminalContext);
  if (!ctx) throw new Error('useTerminal must be used inside TerminalProvider');
  return ctx;
}
