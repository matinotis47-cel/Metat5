import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Wallet,
  Activity,
  Server,
  ShieldCheck,
  FileText,
  Download,
  LogOut,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Search,
  RefreshCw,
  X,
  KeyRound,
  Ban,
  CheckCircle2,
  Bot,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import { AdminEaPanel } from './AdminEaPanel';

type AdminNav =
  | 'overview'
  | 'users'
  | 'accounts'
  | 'ea_automation'
  | 'trading'
  | 'brokers'
  | 'roles_settings'
  | 'audit';

export const AdminDashboard: React.FC = () => {
  const {
    adminToken,
    adminProfile,
    adminDashboardOpen,
    setAdminDashboardOpen,
    setAdminSession,
    apiFetch,
    refreshAccounts,
    refreshBrokers,
  } = useTerminal();

  const [nav, setNav] = useState<AdminNav>('overview');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [trading, setTrading] = useState<{ positions: any[]; orders: any[]; history: any[] }>({
    positions: [],
    orders: [],
    history: [],
  });
  const [brokersData, setBrokersData] = useState<{ brokers: any[]; servers: any[] }>({
    brokers: [],
    servers: [],
  });
  const [rolesData, setRolesData] = useState<{ roles: any[]; permissions: any[] }>({
    roles: [],
    permissions: [],
  });
  const [settingsData, setSettingsData] = useState<{ adminSettings: any; appSettings: any[] }>({
    adminSettings: null,
    appSettings: [],
  });
  const [auditData, setAuditData] = useState<{ auditLogs: any[]; loginActivity: any[] }>({
    auditLogs: [],
    loginActivity: [],
  });
  const [usersPage, setUsersPage] = useState(1);
  const [usersPagination, setUsersPagination] = useState<{ page: number; total: number; totalPages: number }>({
    page: 1,
    total: 0,
    totalPages: 1,
  });
  const [accountsPage, setAccountsPage] = useState(1);
  const [accountsPagination, setAccountsPagination] = useState<{ page: number; total: number; totalPages: number }>({
    page: 1,
    total: 0,
    totalPages: 1,
  });
  const [auditPage, setAuditPage] = useState(1);
  const [auditPagination, setAuditPagination] = useState<{ page: number; total: number; totalPages: number }>({
    page: 1,
    total: 0,
    totalPages: 1,
  });

  // Modals for CRUD creation/editing
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [newUserForm, setNewUserForm] = useState({
    email: '',
    fullName: '',
    password: '',
    roleName: 'trader',
  });

  const [createAccOpen, setCreateAccOpen] = useState(false);
  const [newAccForm, setNewAccForm] = useState({
    userId: '',
    brokerId: '',
    serverId: '',
    accountName: '',
    actualAccountType: 'demo' as 'demo' | 'real',
    platform: 'mt5' as 'mt4' | 'mt5',
    balance: 10000,
    leverage: 100,
  });

  const [resetPwdUser, setResetPwdUser] = useState<{ id: string; email: string } | null>(null);
  const [expandedBrokers, setExpandedBrokers] = useState<Record<string, boolean>>({});
  const [resetPwdValue, setResetPwdValue] = useState('');

  const [createBrokerOpen, setCreateBrokerOpen] = useState(false);
  const [newBrokerForm, setNewBrokerForm] = useState({
    code: '',
    name: '',
    company: '',
    adapterType: 'metaapi' as 'metaapi' | 'oanda' | 'alpaca' | 'paper_clearing',
    website: '',
  });

  const [createServerOpen, setCreateServerOpen] = useState(false);
  const [newServerForm, setNewServerForm] = useState({
    brokerId: '',
    serverName: '',
    displayName: '',
    classification: 'real' as 'demo' | 'real',
    platform: 'mt5' as 'mt4' | 'mt5',
    region: 'Europe-London',
  });

  const [appSettingKey, setAppSettingKey] = useState('');
  const [appSettingVal, setAppSettingVal] = useState('');
  const [appSettingDesc, setAppSettingDesc] = useState('');

  const loadAll = useCallback(async () => {
    if (!adminToken) return;
    setLoading(true);
    setError(null);
    try {
      const q = search.trim() ? `&search=${encodeURIComponent(search.trim())}` : '';
      const [dashRes, usersRes, accRes, trdRes, brkRes, rolRes, setRes, audRes] =
        await Promise.all([
          apiFetch('/api/admin/dashboard', {}, true),
          apiFetch(`/api/admin/users?page=${usersPage}&limit=50${q}`, {}, true),
          apiFetch(`/api/admin/accounts?page=${accountsPage}&limit=50${q}`, {}, true),
          apiFetch('/api/admin/trading', {}, true),
          apiFetch('/api/admin/brokers', {}, true),
          apiFetch('/api/admin/roles', {}, true),
          apiFetch('/api/admin/settings', {}, true),
          apiFetch(`/api/admin/audit-logs?page=${auditPage}&limit=50`, {}, true),
        ]);

      if (dashRes.ok) setDashboard(await dashRes.json());
      if (usersRes.ok) {
        const uJson = await usersRes.json();
        setUsers(uJson.users ?? []);
        if (uJson.pagination) setUsersPagination(uJson.pagination);
      }
      if (accRes.ok) {
        const aJson = await accRes.json();
        setAccounts(aJson.accounts ?? []);
        if (aJson.pagination) setAccountsPagination(aJson.pagination);
      }
      if (trdRes.ok) setTrading(await trdRes.json());
      if (brkRes.ok) setBrokersData(await brkRes.json());
      if (rolRes.ok) setRolesData(await rolRes.json());
      if (setRes.ok) setSettingsData(await setRes.json());
      if (audRes.ok) {
        const audJson = await audRes.json();
        setAuditData(audJson);
        if (audJson.pagination) setAuditPagination(audJson.pagination);
      }
    } catch {
      setError('Failed to fetch administrator telemetry.');
    } finally {
      setLoading(false);
    }
  }, [adminToken, apiFetch, usersPage, accountsPage, auditPage, search]);

  useEffect(() => {
    if (adminDashboardOpen && adminToken) {
      void loadAll();
    }
  }, [adminDashboardOpen, adminToken, loadAll]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.fullName.toLowerCase().includes(q) ||
        u.roleName.toLowerCase().includes(q)
    );
  }, [users, search]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.ownerEmail.toLowerCase().includes(q) ||
        a.brokerName.toLowerCase().includes(q) ||
        a.serverName.toLowerCase().includes(q) ||
        a.accountNumber.toLowerCase().includes(q) ||
        a.actualAccountType.toLowerCase().includes(q)
    );
  }, [accounts, search]);

  const filteredAdminBrokers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return brokersData.brokers;
    return brokersData.brokers.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.company.toLowerCase().includes(q) ||
        b.code.toLowerCase().includes(q) ||
        b.adapterType.toLowerCase().includes(q) ||
        brokersData.servers.some(
          (s) => s.brokerId === b.id && s.serverName.toLowerCase().includes(q)
        )
    );
  }, [brokersData.brokers, brokersData.servers, search]);

  if (!adminDashboardOpen || !adminToken) return null;

  const toggleVisibilitySetting = async (mode: 'hide_classification' | 'show_actual') => {
    const res = await apiFetch(
      '/api/admin/settings',
      {
        method: 'PATCH',
        body: JSON.stringify({ accountClassificationVisibility: mode }),
      },
      true
    );
    if (res.ok) {
      await loadAll();
      await refreshAccounts();
      await refreshBrokers();
    }
  };

  const updateGlobalSetting = async (patch: Record<string, unknown>) => {
    const res = await apiFetch(
      '/api/admin/settings',
      { method: 'PATCH', body: JSON.stringify(patch) },
      true
    );
    if (res.ok) await loadAll();
  };

  const handleDownloadExport = async (type: string, format: 'csv' | 'json') => {
    const res = await apiFetch(`/api/admin/export?type=${type}&format=${format}`, {}, true);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mt5-${type}-report.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch(
      '/api/admin/users',
      { method: 'POST', body: JSON.stringify(newUserForm) },
      true
    );
    if (res.ok) {
      setCreateUserOpen(false);
      setNewUserForm({ email: '', fullName: '', password: '', roleName: 'trader' });
      await loadAll();
    } else {
      const d = await res.json();
      setError(d.error || 'Failed to create user');
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch(
      '/api/admin/accounts',
      { method: 'POST', body: JSON.stringify(newAccForm) },
      true
    );
    if (res.ok) {
      setCreateAccOpen(false);
      await loadAll();
      await refreshAccounts();
    } else {
      const d = await res.json();
      setError(d.error || 'Failed to create account');
    }
  };

  const currentVisibility =
    settingsData.adminSettings?.accountClassificationVisibility ?? 'hide_classification';

  return (
    <div className="fixed inset-0 z-50 bg-[#F4F6F9] dark:bg-[#0B0F17] flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 bg-slate-900 text-slate-100 flex flex-col shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-sm font-bold text-white">MT5 Control Console</div>
            <div className="text-[11px] text-slate-400 truncate max-w-[170px]">
              {adminProfile?.email}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setAdminDashboardOpen(false);
              setAdminSession(null, null);
            }}
            className="p-2 text-slate-400 hover:text-white"
            title="Exit Admin Console"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex lg:flex-col overflow-x-auto lg:overflow-y-auto p-2 gap-1">
          {[
            { id: 'overview' as const, label: 'Overview', icon: LayoutDashboard },
            { id: 'users' as const, label: 'Users', icon: Users },
            { id: 'accounts' as const, label: 'Trading Accounts', icon: Wallet },
            { id: 'ea_automation' as const, label: 'EA & XMT Scalper', icon: Bot },
            { id: 'trading' as const, label: 'Trading Activity', icon: Activity },
            { id: 'brokers' as const, label: 'Brokers & Servers', icon: Server },
            { id: 'roles_settings' as const, label: 'Visibility & Roles', icon: ShieldCheck },
            { id: 'audit' as const, label: 'Audit & Reports', icon: FileText },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setNav(item.id)}
                className={`px-3 py-2.5 rounded-lg text-xs font-medium flex items-center gap-2.5 whitespace-nowrap shrink-0 transition-colors ${
                  nav === item.id
                    ? 'bg-[#1E88E5] text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block mt-auto p-3 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setAdminDashboardOpen(false)}
            className="w-full py-2 px-3 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs font-medium text-slate-200"
          >
            Return to Terminal
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Bar */}
        <header className="h-14 bg-white dark:bg-[#141923] border-b border-slate-200 dark:border-slate-800 px-4 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-sm font-bold text-slate-900 dark:text-white capitalize truncate">
              {nav.replace('_', ' & ')}
            </h1>
            <div className="relative hidden sm:block">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search records..."
                className="h-9 pl-8 pr-3 text-xs bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white w-60"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadAll()}
              className="h-9 px-3 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => setAdminDashboardOpen(false)}
              className="lg:hidden h-9 px-3 bg-slate-900 text-white rounded-lg text-xs font-medium"
            >
              Terminal
            </button>
          </div>
        </header>

        {error && (
          <div className="mx-4 mt-3 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* ---------------- OVERVIEW ---------------- */}
          {nav === 'overview' && dashboard && (
            <>
              {/* Account Classification Visibility Control Card */}
              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Global Account Classification Display Control
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Controls whether ordinary users see Demo/Real classification labels. This is a
                    presentation setting only—the Admin Console always shows genuine account types.
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleVisibilitySetting('hide_classification')}
                    className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 ${
                      currentVisibility === 'hide_classification'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Hide Classification (Default)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleVisibilitySetting('show_actual')}
                    className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 ${
                      currentVisibility === 'show_actual'
                        ? 'bg-[#1E88E5] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Show Actual Classification</span>
                  </button>
                </div>
              </div>

              {/* KPI Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  ['Registered Users', `${dashboard.metrics.totalUsers} (${dashboard.metrics.onlineSessions} online)`],
                  [
                    'Trading Accounts',
                    `${dashboard.metrics.totalAccounts} (${dashboard.metrics.realAccounts} Real / ${dashboard.metrics.demoAccounts} Demo)`,
                  ],
                  ['Open Positions / Orders', `${dashboard.metrics.openPositions} / ${dashboard.metrics.pendingOrders}`],
                  ['Total Managed Equity', `$${Number(dashboard.metrics.totalEquityUsd).toLocaleString()}`],
                ].map(([label, val]) => (
                  <div
                    key={String(label)}
                    className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4"
                  >
                    <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
                    <div className="text-base font-bold font-mono-num text-slate-900 dark:text-white mt-1">
                      {val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Infrastructure & Connectivity Health */}
              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-3">
                  System & Broker Bridge Health
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                    <span className="text-slate-500">Database Engine: </span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {dashboard.systemHealth.databaseEngine}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                    <span className="text-slate-500">MetaApi Bridge: </span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {dashboard.systemHealth.metaApiBridgeConfigured ? 'Configured' : 'Token Not Set'}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                    <span className="text-slate-500">Live Symbols / Uptime: </span>
                    <span className="font-mono-num font-semibold text-slate-900 dark:text-white">
                      {dashboard.systemHealth.liveQuotesCount} · {dashboard.systemHealth.uptimeSeconds}s
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ---------------- USERS CRUD ---------------- */}
          {nav === 'users' && (
            <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Users ({filteredUsers.length})
                </span>
                <button
                  type="button"
                  onClick={() => setCreateUserOpen(true)}
                  className="px-3 py-1.5 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create User
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5">User</th>
                      <th className="px-4 py-2.5">Role</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Session</th>
                      <th className="px-4 py-2.5">Last Login</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredUsers.map((u) => (
                      <tr key={u.id}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {u.fullName}
                          </div>
                          <div className="text-slate-500">{u.email}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <select
                            value={u.roleName}
                            onChange={async (e) => {
                              await apiFetch(
                                `/api/admin/users/${u.id}`,
                                { method: 'PATCH', body: JSON.stringify({ roleName: e.target.value }) },
                                true
                              );
                              await loadAll();
                            }}
                            className="bg-slate-100 dark:bg-slate-900 px-2 py-1 rounded text-xs"
                          >
                            <option value="trader">trader</option>
                            <option value="support_admin">support_admin</option>
                            <option value="super_admin">super_admin</option>
                          </select>
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`font-semibold ${
                              u.status === 'active'
                                ? 'text-emerald-600'
                                : 'text-red-600'
                            }`}
                          >
                            {u.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono-num">
                          {u.isOnline ? `Online (${u.activeSessionCount})` : 'Offline'}
                        </td>
                        <td className="px-4 py-2.5 font-mono-num text-slate-500">
                          {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={async () => {
                              const next = u.status === 'active' ? 'suspended' : 'active';
                              await apiFetch(
                                `/api/admin/users/${u.id}`,
                                { method: 'PATCH', body: JSON.stringify({ status: next }) },
                                true
                              );
                              await loadAll();
                            }}
                            title={u.status === 'active' ? 'Suspend User' : 'Activate User'}
                            className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-amber-600"
                          >
                            {u.status === 'active' ? (
                              <Ban className="w-4 h-4" />
                            ) : (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetPwdUser({ id: u.id, email: u.email });
                              setResetPwdValue('');
                            }}
                            title="Reset Password"
                            className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                          >
                            <KeyRound className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/admin/users/${u.id}`, { method: 'DELETE' }, true);
                              await loadAll();
                            }}
                            title="Delete User"
                            className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-red-600"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {usersPagination.totalPages > 1 && (
                <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
                  <span>
                    Page {usersPagination.page} of {usersPagination.totalPages} ({usersPagination.total} total)
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={usersPage <= 1}
                      onClick={() => setUsersPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={usersPage >= usersPagination.totalPages}
                      onClick={() => setUsersPage((p) => p + 1)}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ---------------- TRADING ACCOUNTS CRUD (ALWAYS SHOWS GENUINE CLASSIFICATION) ---------------- */}
          {nav === 'accounts' && (
            <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  All Connected Trading Accounts ({filteredAccounts.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNewAccForm({
                      userId: users[0]?.id ?? '',
                      brokerId: brokersData.brokers[0]?.id ?? '',
                      serverId: brokersData.servers[0]?.id ?? '',
                      accountName: 'Admin Assigned Account',
                      actualAccountType: 'demo',
                      platform: (brokersData.servers[0]?.platform as 'mt4' | 'mt5') ?? 'mt5',
                      balance: 10000,
                      leverage: 100,
                    });
                    setCreateAccOpen(true);
                  }}
                  className="px-3 py-1.5 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Account
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5">Owner</th>
                      <th className="px-4 py-2.5">Account / Server</th>
                      <th className="px-4 py-2.5">Actual Type (Internal)</th>
                      <th className="px-4 py-2.5 text-right">Balance</th>
                      <th className="px-4 py-2.5 text-right">Equity</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredAccounts.map((a) => (
                      <tr key={a.id}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {a.ownerName}
                          </div>
                          <div className="text-slate-500">{a.ownerEmail}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-mono-num font-semibold text-slate-900 dark:text-white">
                            #{a.accountNumber} · {a.brokerName}
                          </div>
                          <div className="text-slate-500">
                            {a.serverName} · {(a.platform || 'mt5').toUpperCase()} · 1:{a.leverage}
                            {a.executionEngine && a.executionEngine !== 'NONE' && (
                              <span className="ml-1.5 text-[#1E88E5] font-semibold">[{a.executionEngine}]</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded ${
                              a.actualAccountType === 'real'
                                ? 'bg-blue-100 text-[#1E88E5] dark:bg-blue-950/60'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            }`}
                          >
                            {a.actualAccountType}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num">
                          {Number(a.balance).toFixed(2)} {a.currency}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num">
                          {Number(a.equity).toFixed(2)} {a.currency}
                        </td>
                        <td className="px-4 py-2.5">
                          <select
                            value={a.connectionStatus}
                            onChange={async (e) => {
                              await apiFetch(
                                `/api/admin/accounts/${a.id}`,
                                {
                                  method: 'PATCH',
                                  body: JSON.stringify({ connectionStatus: e.target.value }),
                                },
                                true
                              );
                              await loadAll();
                            }}
                            className="bg-slate-100 dark:bg-slate-900 px-2 py-1 rounded text-xs"
                          >
                            <option value="connected">connected</option>
                            <option value="disconnected">disconnected</option>
                            <option value="error">error</option>
                          </select>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/admin/accounts/${a.id}`, { method: 'DELETE' }, true);
                              await loadAll();
                              await refreshAccounts();
                            }}
                            className="p-1.5 text-red-600"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {accountsPagination.totalPages > 1 && (
                <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
                  <span>
                    Page {accountsPagination.page} of {accountsPagination.totalPages} ({accountsPagination.total} total)
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={accountsPage <= 1}
                      onClick={() => setAccountsPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={accountsPage >= accountsPagination.totalPages}
                      onClick={() => setAccountsPage((p) => p + 1)}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ---------------- EA & XMT SCALPER V3.0 AUTOMATION ---------------- */}
          {nav === 'ea_automation' && <AdminEaPanel />}

          {/* ---------------- TRADING ACTIVITY MONITOR ---------------- */}
          {nav === 'trading' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Live Open Positions ({trading.positions.length})
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-100 dark:border-slate-800">
                      <tr>
                        <th className="px-4 py-2">Ticket / User</th>
                        <th className="px-4 py-2">Symbol / Side</th>
                        <th className="px-4 py-2">Acct Type</th>
                        <th className="px-4 py-2 text-right">Open → Current</th>
                        <th className="px-4 py-2 text-right">Profit</th>
                        <th className="px-4 py-2 text-right">Control</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {trading.positions.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-2">
                            <div className="font-mono-num font-semibold">#{p.ticketNumber}</div>
                            <div className="text-slate-500">{p.userEmail}</div>
                          </td>
                          <td className="px-4 py-2">
                            <span className="font-bold">{p.symbol}</span>{' '}
                            <span className={p.side === 'buy' ? 'text-[#1E88E5]' : 'text-[#E53935]'}>
                              {p.side} {p.volume}
                            </span>
                          </td>
                          <td className="px-4 py-2 uppercase font-bold text-[10px]">
                            {p.actualAccountType}
                          </td>
                          <td className="px-4 py-2 text-right font-mono-num">
                            {p.openPrice} → {p.currentPrice}
                          </td>
                          <td
                            className={`px-4 py-2 text-right font-mono-num font-bold ${
                              p.profit >= 0 ? 'text-[#1E88E5]' : 'text-[#E53935]'
                            }`}
                          >
                            {Number(p.profit).toFixed(2)}
                          </td>
                          <td className="px-4 py-2 text-right">
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(
                                  `/api/admin/positions/${p.id}/close`,
                                  { method: 'POST' },
                                  true
                                );
                                await loadAll();
                              }}
                              className="px-2.5 py-1 bg-red-50 dark:bg-red-950/40 text-red-600 rounded font-semibold"
                            >
                              Close
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Executed Trading History ({trading.history.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDownloadExport('history', 'csv')}
                    className="text-xs font-semibold text-[#1E88E5] flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-100 dark:border-slate-800">
                      <tr>
                        <th className="px-4 py-2">Deal</th>
                        <th className="px-4 py-2">User</th>
                        <th className="px-4 py-2">Symbol / Vol</th>
                        <th className="px-4 py-2 text-right">Prices</th>
                        <th className="px-4 py-2 text-right">Profit</th>
                        <th className="px-4 py-2 text-right">Closed At</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {trading.history.slice(0, 50).map((h) => (
                        <tr key={h.id}>
                          <td className="px-4 py-2 font-mono-num">#{h.dealTicket}</td>
                          <td className="px-4 py-2">{h.userEmail}</td>
                          <td className="px-4 py-2">
                            {h.symbol} · {h.side} {h.volume}
                          </td>
                          <td className="px-4 py-2 text-right font-mono-num">
                            {h.openPrice} → {h.closePrice}
                          </td>
                          <td
                            className={`px-4 py-2 text-right font-mono-num font-bold ${
                              h.profit >= 0 ? 'text-[#1E88E5]' : 'text-[#E53935]'
                            }`}
                          >
                            {Number(h.profit).toFixed(2)}
                          </td>
                          <td className="px-4 py-2 text-right font-mono-num text-slate-500">
                            {new Date(h.closedAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ---------------- BROKERS & SERVERS CRUD ---------------- */}
          {nav === 'brokers' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Broker Providers ({filteredAdminBrokers.length} · {brokersData.servers.length} servers)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setNewServerForm({
                          brokerId: filteredAdminBrokers[0]?.id ?? brokersData.brokers[0]?.id ?? '',
                          serverName: '',
                          displayName: '',
                          classification: 'real',
                          platform: 'mt5',
                          region: 'Global',
                        });
                        setCreateServerOpen(true);
                      }}
                      className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 text-xs font-semibold rounded-lg"
                    >
                      + Add Server
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreateBrokerOpen(true)}
                      className="px-3 py-1.5 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg"
                    >
                      + Add Broker
                    </button>
                  </div>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredAdminBrokers.map((b) => {
                    const q = search.trim().toLowerCase();
                    const allBrokerServers = brokersData.servers.filter((s) => s.brokerId === b.id);
                    const matchingFirst = q
                      ? [
                          ...allBrokerServers.filter((s) => s.serverName.toLowerCase().includes(q)),
                          ...allBrokerServers.filter((s) => !s.serverName.toLowerCase().includes(q)),
                        ]
                      : allBrokerServers;
                    const isExpanded = Boolean(expandedBrokers[b.id]);
                    const visibleServers = isExpanded ? matchingFirst : matchingFirst.slice(0, 10);
                    const hiddenCount = matchingFirst.length - visibleServers.length;

                    return (
                      <div key={b.id} className="p-4 flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-slate-900 dark:text-white">
                            {b.name}{' '}
                            <span className="text-xs font-normal text-slate-500">
                              ({b.adapterType} · {allBrokerServers.length} servers)
                            </span>
                          </div>
                          <div className="text-xs text-slate-500">
                            {b.company} · <span className="font-mono-num">{b.code}</span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {visibleServers.map((s) => (
                              <span
                                key={s.id}
                                className="inline-flex items-center gap-1.5 text-[11px] font-mono-num px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                              >
                                {s.serverName} ({s.classification})
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiFetch(`/api/admin/servers/${s.id}`, { method: 'DELETE' }, true);
                                    await loadAll();
                                    await refreshBrokers();
                                  }}
                                  className="text-red-500"
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                            {matchingFirst.length > 10 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedBrokers((prev) => ({ ...prev, [b.id]: !isExpanded }))
                                }
                                className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#1E88E5]/10 text-[#1E88E5]"
                              >
                                {isExpanded ? 'Show less' : `+${hiddenCount} more`}
                              </button>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/admin/brokers/${b.id}`, { method: 'DELETE' }, true);
                            await loadAll();
                            await refreshBrokers();
                          }}
                          className="p-2 text-red-600 shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ---------------- VISIBILITY, ROLES & APP SETTINGS ---------------- */}
          {nav === 'roles_settings' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Global Platform Policies
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <label className="flex items-center justify-between p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                    <span>Account Classification Visibility</span>
                    <select
                      value={currentVisibility}
                      onChange={(e) =>
                        toggleVisibilitySetting(
                          e.target.value as 'hide_classification' | 'show_actual'
                        )
                      }
                      className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-1 rounded"
                    >
                      <option value="hide_classification">Hide Classification (Default)</option>
                      <option value="show_actual">Show Actual Classification</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                    <span>Allow New Trader Registrations</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settingsData.adminSettings?.allowNewRegistrations)}
                      onChange={(e) =>
                        updateGlobalSetting({ allowNewRegistrations: e.target.checked })
                      }
                      className="w-4 h-4 accent-[#1E88E5]"
                    />
                  </label>
                </div>
              </div>

              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Application Settings (CRUD)
                </h2>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={appSettingKey}
                    onChange={(e) => setAppSettingKey(e.target.value)}
                    placeholder="Setting key"
                    className="h-9 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <input
                    type="text"
                    value={appSettingVal}
                    onChange={(e) => setAppSettingVal(e.target.value)}
                    placeholder="Value"
                    className="h-9 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <input
                    type="text"
                    value={appSettingDesc}
                    onChange={(e) => setAppSettingDesc(e.target.value)}
                    placeholder="Description"
                    className="h-9 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg flex-1 min-w-[160px]"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!appSettingKey.trim()) return;
                      await apiFetch(
                        '/api/admin/app-settings',
                        {
                          method: 'PUT',
                          body: JSON.stringify({
                            key: appSettingKey.trim(),
                            value: appSettingVal,
                            description: appSettingDesc,
                          }),
                        },
                        true
                      );
                      setAppSettingKey('');
                      setAppSettingVal('');
                      setAppSettingDesc('');
                      await loadAll();
                    }}
                    className="h-9 px-4 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg"
                  >
                    Save Setting
                  </button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {settingsData.appSettings.map((s) => (
                    <div key={s.key} className="py-2.5 flex items-center justify-between gap-4">
                      <div>
                        <span className="font-mono-num font-semibold text-slate-900 dark:text-white">
                          {s.key}
                        </span>
                        <span className="ml-2 text-slate-500">{s.description}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono-num">{JSON.stringify(s.value)}</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/admin/app-settings/${s.key}`, { method: 'DELETE' }, true);
                            await loadAll();
                          }}
                          className="text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
                  Roles & Permissions ({rolesData.roles.length})
                </h2>
                <div className="space-y-2 text-xs">
                  {rolesData.roles.map((r) => (
                    <div
                      key={r.id}
                      className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 flex items-start justify-between gap-3"
                    >
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">{r.name}</div>
                        <div className="text-slate-500">{r.description}</div>
                        <div className="text-[11px] font-mono-num text-slate-400 mt-1">
                          {r.permissions.join(' · ')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ---------------- AUDIT LOGS & EXPORT ---------------- */}
          {nav === 'audit' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Export Compliance Reports
                </span>
                <div className="flex flex-wrap gap-2">
                  {(['audit', 'users', 'accounts', 'history'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => handleDownloadExport(t, 'csv')}
                      className="px-3 py-1.5 bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium rounded-lg flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span className="capitalize">{t} CSV</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 text-xs font-bold uppercase tracking-wide text-slate-500">
                  Security Audit Trail ({auditData.auditLogs.length})
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono-num">
                  {auditData.auditLogs.map((log) => (
                    <div key={log.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-[#1E88E5]">{log.action}</span>
                        <span className="mx-2 text-slate-400">·</span>
                        <span className="text-slate-900 dark:text-white">{log.actorEmail}</span>
                        <span className="ml-2 text-slate-500">
                          ({log.resourceType} {log.resourceId ?? ''})
                        </span>
                      </div>
                      <span className="text-slate-400">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
                {auditPagination.totalPages > 1 && (
                  <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
                    <span>
                      Page {auditPagination.page} of {auditPagination.totalPages} ({auditPagination.total} logs)
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={auditPage <= 1}
                        onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={auditPage >= auditPagination.totalPages}
                        onClick={() => setAuditPage((p) => p + 1)}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Create User Modal */}
      {createUserOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateUser}
            className="w-full max-w-md bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Create User</h3>
            <input
              type="text"
              required
              placeholder="Full name"
              value={newUserForm.fullName}
              onChange={(e) => setNewUserForm({ ...newUserForm, fullName: e.target.value })}
              className="w-full h-10 px-3 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <input
              type="email"
              required
              placeholder="Email"
              value={newUserForm.email}
              onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
              className="w-full h-10 px-3 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="Initial password (min 8 chars)"
              value={newUserForm.password}
              onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
              className="w-full h-10 px-3 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <select
              value={newUserForm.roleName}
              onChange={(e) => setNewUserForm({ ...newUserForm, roleName: e.target.value })}
              className="w-full h-10 px-3 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="trader">trader</option>
              <option value="support_admin">support_admin</option>
              <option value="super_admin">super_admin</option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateUserOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg">
                Create User
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetPwdUser && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch(
                `/api/admin/users/${resetPwdUser.id}/reset-password`,
                { method: 'POST', body: JSON.stringify({ newPassword: resetPwdValue }) },
                true
              );
              setResetPwdUser(null);
              await loadAll();
            }}
            className="w-full max-w-sm bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Reset Password · {resetPwdUser.email}
            </h3>
            <input
              type="password"
              required
              minLength={8}
              placeholder="New password (min 8 chars)"
              value={resetPwdValue}
              onChange={(e) => setResetPwdValue(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setResetPwdUser(null)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg">
                Reset Password
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Trading Account Modal */}
      {createAccOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateAccount}
            className="w-full max-w-md bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Assign Trading Account
            </h3>
            <select
              required
              value={newAccForm.userId}
              onChange={(e) => setNewAccForm({ ...newAccForm, userId: e.target.value })}
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName} ({u.email})
                </option>
              ))}
            </select>
            <select
              required
              value={newAccForm.serverId}
                onChange={(e) => {
                const srv = brokersData.servers.find((s) => s.id === e.target.value);
                setNewAccForm({
                  ...newAccForm,
                  serverId: e.target.value,
                  brokerId: srv?.brokerId ?? newAccForm.brokerId,
                  platform: (srv?.platform as 'mt4' | 'mt5') ?? newAccForm.platform,
                });
              }}
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              {brokersData.servers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.serverName} [{(s.platform || 'mt5').toUpperCase()}] ({s.classification})
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="Account Name"
              value={newAccForm.accountName}
              onChange={(e) => setNewAccForm({ ...newAccForm, accountName: e.target.value })}
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <div className="grid grid-cols-4 gap-2">
              <select
                value={newAccForm.platform}
                onChange={(e) =>
                  setNewAccForm({
                    ...newAccForm,
                    platform: e.target.value as 'mt4' | 'mt5',
                  })
                }
                className="h-10 px-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg uppercase"
              >
                <option value="mt5">MT5</option>
                <option value="mt4">MT4</option>
              </select>
              <select
                value={newAccForm.actualAccountType}
                onChange={(e) =>
                  setNewAccForm({
                    ...newAccForm,
                    actualAccountType: e.target.value as 'demo' | 'real',
                  })
                }
                className="h-10 px-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="demo">demo</option>
                <option value="real">real</option>
              </select>
              <input
                type="number"
                value={newAccForm.balance}
                onChange={(e) => setNewAccForm({ ...newAccForm, balance: Number(e.target.value) })}
                className="h-10 px-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
              <input
                type="number"
                value={newAccForm.leverage}
                onChange={(e) => setNewAccForm({ ...newAccForm, leverage: Number(e.target.value) })}
                className="h-10 px-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateAccOpen(false)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg">
                Create Account
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Broker Modal */}
      {createBrokerOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await apiFetch('/api/admin/brokers', { method: 'POST', body: JSON.stringify(newBrokerForm) }, true);
              if (res.ok) {
                setCreateBrokerOpen(false);
                await loadAll();
                await refreshBrokers();
              } else {
                const d = await res.json();
                setError(d.error || 'Failed to add broker provider');
              }
            }}
            className="w-full max-w-md bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Add Broker Provider</h3>
            <input
              type="text"
              required
              placeholder="Code (e.g. tickmill)"
              value={newBrokerForm.code}
              onChange={(e) => setNewBrokerForm({ ...newBrokerForm, code: e.target.value })}
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Broker Name"
              value={newBrokerForm.name}
              onChange={(e) => setNewBrokerForm({ ...newBrokerForm, name: e.target.value })}
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Legal Company Name"
              value={newBrokerForm.company}
              onChange={(e) => setNewBrokerForm({ ...newBrokerForm, company: e.target.value })}
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <select
              value={newBrokerForm.adapterType}
              onChange={(e) => setNewBrokerForm({ ...newBrokerForm, adapterType: e.target.value as any })}
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="metaapi">MetaApi Cloud Bridge</option>
              <option value="oanda">OANDA v20</option>
              <option value="alpaca">Alpaca v2</option>
              <option value="paper_clearing">Live-Feed Paper Clearing</option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateBrokerOpen(false)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg">
                Save Broker
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Server Modal */}
      {createServerOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await apiFetch('/api/admin/servers', { method: 'POST', body: JSON.stringify(newServerForm) }, true);
              if (res.ok) {
                setCreateServerOpen(false);
                await loadAll();
                await refreshBrokers();
              } else {
                const d = await res.json();
                setError(d.error || 'Failed to add server');
              }
            }}
            className="w-full max-w-md bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Add Broker Server</h3>
            <select
              value={newServerForm.brokerId}
              onChange={(e) => setNewServerForm({ ...newServerForm, brokerId: e.target.value })}
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              {brokersData.brokers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="Server Name (e.g. Tickmill-Live01)"
              value={newServerForm.serverName}
              onChange={(e) =>
                setNewServerForm({
                  ...newServerForm,
                  serverName: e.target.value,
                  displayName: e.target.value,
                })
              }
              className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={newServerForm.classification}
                onChange={(e) =>
                  setNewServerForm({ ...newServerForm, classification: e.target.value as 'demo' | 'real' })
                }
                className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="real">real</option>
                <option value="demo">demo</option>
              </select>
              <select
                value={newServerForm.platform}
                onChange={(e) =>
                  setNewServerForm({ ...newServerForm, platform: e.target.value as 'mt4' | 'mt5' })
                }
                className="w-full h-10 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg uppercase"
              >
                <option value="mt5">MT5</option>
                <option value="mt4">MT4</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateServerOpen(false)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg">
                Save Server
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
