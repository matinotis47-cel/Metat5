import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Search,
  QrCode,
  Info,
  X,
  Check,
  ChevronDown,
  ChevronUp,
  AlertCircle,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import type { BrokerItem, BrokerServerItem } from '../../types/mt5';
import { getBrokerBadge } from '../mt5/NavigationDrawer';

function findMatchingServer(broker: BrokerItem, query: string): BrokerServerItem | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return broker.servers[0];
  return (
    broker.servers.find((s) => s.serverName.toLowerCase() === q) ??
    broker.servers.find((s) => s.serverName.toLowerCase().includes(q)) ??
    broker.servers[0]
  );
}

export const BrokerLoginScreen: React.FC = () => {
  const {
    brokers,
    setBrokerLoginOpen,
    refreshBrokers,
    refreshAccounts,
    refreshTradingState,
    apiFetch,
  } = useTerminal();
  const [search, setSearch] = useState('');
  const [selectedBroker, setSelectedBroker] = useState<BrokerItem | null>(null);
  const [selectedServerId, setSelectedServerId] = useState<string>('');
  const [customBrokerName, setCustomBrokerName] = useState('');
  const [customServerName, setCustomServerName] = useState('');
  const [platform, setPlatform] = useState<'mt4' | 'mt5'>('mt5');
  const [connectionMode, setConnectionMode] = useState<
    'paper_clearing' | 'metaapi' | 'oanda' | 'alpaca'
  >('paper_clearing');

  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [password, setPassword] = useState('');
  const [savePassword, setSavePassword] = useState(true);
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [leverage, setLeverage] = useState(100);
  const [initialDeposit, setInitialDeposit] = useState(10000);
  const [currency, setCurrency] = useState('USD');
  const [provisioningProfileId, setProvisioningProfileId] = useState('');

  const [cantFindOpen, setCantFindOpen] = useState(false);
  const [qrScanOpen, setQrScanOpen] = useState(false);
  const [brokerInfoModal, setBrokerInfoModal] = useState<BrokerItem | null>(null);
  const [forgotModalOpen, setForgotModalOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filteredBrokers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) {
      // Screenshot 221653 shows MetaQuotes Ltd. at top when search is empty
      const mq = brokers.filter(
        (b) => b.name.toLowerCase().includes('metaquotes') || b.company.toLowerCase().includes('metaquotes')
      );
      return mq.length > 0 ? mq : brokers.slice(0, 1);
    }
    return brokers
      .filter(
        (b) =>
          b.name.toLowerCase().includes(q) ||
          b.company.toLowerCase().includes(q) ||
          b.code.toLowerCase().includes(q) ||
          b.servers.some((s) => s.serverName.toLowerCase().includes(q))
      )
      .sort((a, b) => {
        const aExact = a.servers.some((s) => s.serverName.toLowerCase() === q) ? 1 : 0;
        const bExact = b.servers.some((s) => s.serverName.toLowerCase() === q) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        const aName = a.name.toLowerCase().startsWith(q) ? 1 : 0;
        const bName = b.name.toLowerCase().startsWith(q) ? 1 : 0;
        return bName - aName;
      });
  }, [brokers, search]);

  const handleSelectBroker = (broker: BrokerItem) => {
    setSelectedBroker(broker);
    const matchedServer = findMatchingServer(broker, search);
    setSelectedServerId(matchedServer?.id ?? '__custom__');
    setCustomBrokerName('');
    setCustomServerName('');
    setPlatform(matchedServer?.platform ?? 'mt5');
    setConnectionMode(broker.adapterType === 'paper_clearing' ? 'paper_clearing' : broker.adapterType);
    setAccountName(`${broker.name}`);
    setProvisioningProfileId('');
    setStatusNote(null);
    setError(null);
  };

  const handleOpenCustomServer = (seedServerName = '') => {
    const trimmed = seedServerName.trim();
    const prefix = trimmed ? trimmed.split(/[-_\s]/)[0] || 'Custom Broker' : 'Custom MT4/MT5 Broker';
    const virtualBroker: BrokerItem = {
      id: '__custom__',
      code: 'custom',
      name: prefix,
      company: prefix,
      adapterType: 'metaapi',
      website: 'https://www.metatrader5.com',
      requiresApiCredentials: true,
      metaapiConfigured: brokers.some((b) => b.metaapiConfigured),
      servers: [],
    };
    setSelectedBroker(virtualBroker);
    setSelectedServerId('__custom__');
    setCustomBrokerName(prefix);
    setCustomServerName(trimmed);
    setPlatform(trimmed.toLowerCase().includes('mt4') ? 'mt4' : 'mt5');
    setConnectionMode(virtualBroker.metaapiConfigured ? 'metaapi' : 'paper_clearing');
    setAccountName(prefix);
    setAdvancedOpen(true);
    setCantFindOpen(false);
    setError(null);
  };

  const selectedServer: BrokerServerItem | undefined = selectedBroker?.servers.find(
    (s) => s.id === selectedServerId
  );

  const isCustomServer = selectedServerId === '__custom__' || selectedBroker?.id === '__custom__';
  const effectiveServerName = isCustomServer
    ? customServerName.trim() || 'Custom-Server'
    : selectedServer?.serverName || selectedBroker?.name || '';

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBroker) return;
    if (isCustomServer && !customServerName.trim()) {
      setError('Enter your broker server name (e.g. ExnessKE-MT5Real21).');
      return;
    }
    if (!isCustomServer && !selectedServerId) return;
    setError(null);
    setStatusNote(null);
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/brokers/accounts/connect', {
        method: 'POST',
        body: JSON.stringify({
          brokerId: selectedBroker.id,
          serverId: selectedServerId,
          customBrokerName: isCustomServer ? customBrokerName.trim() || undefined : undefined,
          customServerName: isCustomServer ? customServerName.trim() : undefined,
          connectionMode,
          platform,
          metaapiCloudType: connectionMode === 'metaapi' ? (platform === 'mt4' ? 'cloud-g1' : 'cloud-g2') : null,
          accountNumber: accountNumber.trim() || undefined,
          accountName: accountName.trim() || undefined,
          password: password || undefined,
          apiKey: apiKey || undefined,
          apiSecret: apiSecret || undefined,
          leverage,
          initialDeposit,
          currency,
          provisioningProfileId:
            connectionMode === 'metaapi' && provisioningProfileId.trim()
              ? provisioningProfileId.trim()
              : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to connect trading account.');
        return;
      }

      if (data.account?.connectionStatus === 'connecting') {
        setStatusNote(
          data.message ||
            `Cloud terminal provisioned for ${effectiveServerName}. Finalizing broker handshake...`
        );
        let finalStatus: string = 'connecting';
        for (let attempt = 0; attempt < 4; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 3500));
          const syncRes = await apiFetch(`/api/brokers/accounts/${data.account.id}/sync`, {
            method: 'POST',
          });
          if (!syncRes.ok) {
            const syncErr = await syncRes.json().catch(() => ({}));
            if (syncErr?.error) {
              setError(syncErr.error);
              setStatusNote(null);
              return;
            }
            continue;
          }
          const syncData = await syncRes.json();
          finalStatus = syncData.connectionStatus ?? syncData.account?.connectionStatus ?? 'connecting';
          if (finalStatus === 'connected') {
            break;
          }
          if (finalStatus === 'disconnected' || finalStatus === 'error') {
            await refreshAccounts();
            setStatusNote(null);
            setError(
              `Broker server ${effectiveServerName} did not accept the connection yet. Verify your login, trading password, and exact server name.`
            );
            return;
          }
        }
      }

      await Promise.all([refreshBrokers(), refreshAccounts(), refreshTradingState()]);
      setBrokerLoginOpen(false);
    } catch {
      setError('Connection failed. Verify server connectivity and credentials.');
    } finally {
      setSubmitting(false);
      setStatusNote(null);
    }
  };

  // ---------------- SIGN IN WITH QR CODE OVERLAY (Screenshot 221713) ----------------
  if (qrScanOpen) {
    return (
      <div className="fixed inset-0 z-50 bg-[#000000] text-white flex flex-col">
        <header className="h-14 px-2 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setQrScanOpen(false)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[19px] font-medium px-2">Sign In with QR code</h1>
        </header>
        <div className="flex-1 bg-[#14171D] flex flex-col items-center justify-center p-6">
          <div className="w-44 h-44 border-2 border-dashed border-white/40 rounded-2xl flex items-center justify-center mb-4">
            <QrCode className="w-24 h-24 text-white/40" />
          </div>
          <p className="text-[15px] text-white/75">Scan QR code</p>
          <p className="text-[12px] text-[#8E9299] mt-2 text-center max-w-xs">
            Point your camera at a MetaTrader 5 desktop terminal QR code to transfer your trading
            account instantly.
          </p>
        </div>
      </div>
    );
  }

  // ---------------- BROKER LOGIN SCREEN (Exact Screenshot 221919) ----------------
  if (selectedBroker) {
    const badge = getBrokerBadge(selectedBroker.name);
    const isApiAdapter = connectionMode === 'oanda' || connectionMode === 'alpaca';
    return (
      <div className="fixed inset-0 z-50 bg-white dark:bg-[#000000] text-slate-900 dark:text-white flex flex-col">
        <header className="h-14 px-2 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSelectedBroker(null);
              setError(null);
            }}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[19px] font-medium px-2">Login to an account</h1>
        </header>

        <form
          onSubmit={handleConnect}
          className="flex-1 flex flex-col justify-between overflow-y-auto px-4 pb-5 max-w-xl w-full mx-auto"
        >
          <div className="space-y-4">
            {/* Broker Header Card (Exact Screenshot 221919) */}
            <div className="py-3 border-b border-slate-200 dark:border-white/15 flex items-center gap-3.5">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${badge.bg} ${badge.text}`}
              >
                {badge.label}
              </div>
              <div className="min-w-0">
                <div className="text-[15px] font-medium truncate">
                  {effectiveServerName || selectedBroker.name}
                </div>
                <div className="text-[13px] text-[#9CA3AF] truncate">{selectedBroker.company}</div>
              </div>
            </div>

            {/* Underline Inputs */}
            <div className="space-y-1">
              {selectedBroker.id !== '__custom__' && selectedBroker.servers.length > 1 && (
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/15 py-2.5">
                  <label className="text-[14px] text-[#8E9299]">Server</label>
                  <select
                    value={selectedServerId}
                    onChange={(e) => {
                      const srvId = e.target.value;
                      setSelectedServerId(srvId);
                      const srvObj = selectedBroker.servers.find((s) => s.id === srvId);
                      if (srvObj?.platform) setPlatform(srvObj.platform);
                      if (srvId === '__custom__') setAdvancedOpen(true);
                    }}
                    className="bg-transparent text-right text-[14px] text-[#2196F3] font-medium focus:outline-none max-w-[14rem]"
                  >
                    {selectedBroker.servers.map((srv) => (
                      <option key={srv.id} value={srv.id} className="bg-white dark:bg-[#14171D] text-slate-900 dark:text-white">
                        {srv.serverName}
                      </option>
                    ))}
                    <option value="__custom__" className="bg-white dark:bg-[#14171D] text-slate-900 dark:text-white">
                      + Custom server...
                    </option>
                  </select>
                </div>
              )}
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/15 py-2.5">
                <label className="text-[14px] text-[#8E9299]">
                  {isApiAdapter ? 'Account ID' : 'Login'}
                </label>
                <input
                  type="text"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder={
                    connectionMode === 'oanda'
                      ? 'Auto or 101-001-...'
                      : connectionMode === 'alpaca'
                        ? 'Auto from API Key'
                        : connectionMode === 'paper_clearing'
                          ? 'Auto or Login ID'
                          : '62593243'
                  }
                  required={connectionMode === 'metaapi'}
                  className="bg-transparent text-right font-mono-num text-[14px] focus:outline-none w-52"
                />
              </div>

              {!isApiAdapter && (
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/15 py-2.5">
                  <label className="text-[14px] text-[#8E9299]">Password</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required={connectionMode === 'metaapi'}
                    className="bg-transparent text-right text-[14px] focus:outline-none w-52"
                  />
                </div>
              )}

              {isApiAdapter && (
                <>
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/15 py-2.5">
                    <label className="text-[14px] text-[#8E9299]">
                      {connectionMode === 'alpaca' ? 'API Key ID' : 'v20 API Token'}
                    </label>
                    <input
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="Paste API token"
                      required
                      className="bg-transparent text-right font-mono-num text-[14px] focus:outline-none w-52"
                    />
                  </div>
                  {connectionMode === 'alpaca' && (
                    <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/15 py-2.5">
                      <label className="text-[14px] text-[#8E9299]">API Secret</label>
                      <input
                        type="password"
                        value={apiSecret}
                        onChange={(e) => setApiSecret(e.target.value)}
                        placeholder="Paste API secret"
                        required
                        className="bg-transparent text-right font-mono-num text-[14px] focus:outline-none w-52"
                      />
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Save Password Checkbox */}
            <label
              onClick={() => setSavePassword((v) => !v)}
              className="flex items-center justify-between py-1 cursor-pointer"
            >
              <span className="text-[14px] text-[#8E9299]">
                {isApiAdapter ? 'Save API credentials' : 'Save password'}
              </span>
              <span
                className={`w-[18px] h-[18px] rounded-[3px] flex items-center justify-center ${
                  savePassword ? 'bg-[#2196F3] text-black' : 'border-2 border-[#6B7280]'
                }`}
              >
                {savePassword && <Check className="w-3.5 h-3.5 stroke-[3]" />}
              </span>
            </label>

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => setForgotModalOpen(true)}
                className="text-[13px] font-medium text-[#2196F3]"
              >
                Forgot password?
              </button>
            </div>

            {/* Server & Connectivity Accordion */}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                className="w-full py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-[#13161B] flex items-center justify-between text-xs text-[#9CA3AF]"
              >
                <span className="truncate">
                  Server &amp; Account Setup ({effectiveServerName} ·{' '}
                  {connectionMode === 'paper_clearing' ? 'Open Demo / Live-Feed' : connectionMode.toUpperCase()})
                </span>
                {advancedOpen ? (
                  <ChevronUp className="w-4 h-4 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" />
                )}
              </button>

              {advancedOpen && (
                <div className="mt-2 p-3 rounded-xl bg-slate-50 dark:bg-[#13161B] space-y-3 text-xs">
                  {selectedBroker.id !== '__custom__' && (
                    <div>
                      <label className="block text-[#8E9299] mb-1">Server</label>
                      <select
                        value={selectedServerId}
                        onChange={(e) => {
                          const srvId = e.target.value;
                          setSelectedServerId(srvId);
                          const srvObj = selectedBroker.servers.find((s) => s.id === srvId);
                          if (srvObj?.platform) setPlatform(srvObj.platform);
                        }}
                        className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-slate-200 dark:border-white/15"
                      >
                        {selectedBroker.servers.map((srv) => (
                          <option key={srv.id} value={srv.id}>
                            {srv.serverName} [{(srv.platform ?? 'mt5').toUpperCase()}] ({srv.region}, {srv.latencyMs}ms)
                          </option>
                        ))}
                        <option value="__custom__">+ Enter custom server name...</option>
                      </select>
                    </div>
                  )}

                  {isCustomServer && (
                    <div className="space-y-2">
                      {selectedBroker.id === '__custom__' && (
                        <div>
                          <label className="block text-[#8E9299] mb-1">Broker Name</label>
                          <input
                            type="text"
                            value={customBrokerName}
                            onChange={(e) => setCustomBrokerName(e.target.value)}
                            placeholder="e.g. Exness (KE) Limited"
                            className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-slate-200 dark:border-white/15"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-[#8E9299] mb-1">Custom Server Name</label>
                        <input
                          type="text"
                          value={customServerName}
                          onChange={(e) => setCustomServerName(e.target.value)}
                          placeholder="e.g. ExnessKE-MT5Real21"
                          required
                          className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-slate-200 dark:border-white/15 font-mono-num"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-[#8E9299] mb-1">Terminal Platform</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['mt5', 'mt4'] as const).map((plat) => (
                        <button
                          key={plat}
                          type="button"
                          onClick={() => setPlatform(plat)}
                          className={`py-1.5 px-2 rounded-lg border text-center font-medium uppercase ${
                            platform === plat
                              ? 'border-[#2196F3] text-[#2196F3] bg-[#2196F3]/10'
                              : 'border-white/10 text-[#9CA3AF]'
                          }`}
                        >
                          {plat}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[#8E9299] mb-1">Connectivity Mode</label>
                    <div className="grid grid-cols-2 gap-2">
                      {selectedBroker.adapterType !== 'paper_clearing' && (
                        <button
                          type="button"
                          onClick={() => setConnectionMode(selectedBroker.adapterType)}
                          className={`py-2 px-2 rounded-lg border text-center font-medium ${
                            connectionMode === selectedBroker.adapterType
                              ? 'border-[#2196F3] text-[#2196F3] bg-[#2196F3]/10'
                              : 'border-white/10 text-[#9CA3AF]'
                          }`}
                        >
                          {selectedBroker.adapterType.toUpperCase()} Bridge
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setConnectionMode('paper_clearing')}
                        className={`py-2 px-2 rounded-lg border text-center font-medium ${
                          connectionMode === 'paper_clearing'
                            ? 'border-[#2196F3] text-[#2196F3] bg-[#2196F3]/10'
                            : 'border-white/10 text-[#9CA3AF]'
                        }`}
                      >
                        Live-Feed Clearing
                      </button>
                    </div>
                  </div>

                  {connectionMode === 'metaapi' && !selectedBroker.metaapiConfigured && (
                    <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-950/40 text-amber-300 text-[11px]">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        External bridge needs <code>METAAPI_TOKEN</code> configured on server, or
                        switch to Live-Feed Clearing for immediate trading.
                      </span>
                    </div>
                  )}

                  {connectionMode === 'paper_clearing' && (
                    <div className="grid grid-cols-3 gap-2">
                      <select
                        value={initialDeposit}
                        onChange={(e) => setInitialDeposit(Number(e.target.value))}
                        className="h-9 px-2 rounded-lg bg-white dark:bg-[#000000] border border-white/15"
                      >
                        <option value={3000}>3,000</option>
                        <option value={10000}>10,000</option>
                        <option value={50000}>50,000</option>
                        <option value={100000}>100,000</option>
                      </select>
                      <select
                        value={leverage}
                        onChange={(e) => setLeverage(Number(e.target.value))}
                        className="h-9 px-2 rounded-lg bg-white dark:bg-[#000000] border border-white/15"
                      >
                        <option value={50}>1:50</option>
                        <option value={100}>1:100</option>
                        <option value={500}>1:500</option>
                      </select>
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        className="h-9 px-2 rounded-lg bg-white dark:bg-[#000000] border border-white/15"
                      >
                        <option value="USD">USD</option>
                        <option value="EUR">EUR</option>
                        <option value="GBP">GBP</option>
                      </select>
                    </div>
                  )}

                  {connectionMode === 'metaapi' && (
                    <div>
                      <label className="block text-[#8E9299] mb-1">
                        MetaApi Provisioning Profile ID (optional)
                      </label>
                      <input
                        type="text"
                        value={provisioningProfileId}
                        onChange={(e) => setProvisioningProfileId(e.target.value)}
                        placeholder="Only needed for custom servers.dat / broker.srv"
                        className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-white/15 font-mono-num"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[#8E9299] mb-1">Account Label</label>
                    <input
                      type="text"
                      value={accountName}
                      onChange={(e) => setAccountName(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-white/15"
                    />
                  </div>
                </div>
              )}
            </div>

            {statusNote && (
              <div className="p-3 rounded-xl bg-[#2196F3]/15 border border-[#2196F3]/40 text-xs text-[#60A5FA]">
                {statusNote}
              </div>
            )}

            {error && (
              <div className="p-3 rounded-xl bg-red-950/50 border border-red-900 text-xs text-red-300">
                {error}
              </div>
            )}
          </div>

          {/* Bottom Full-Width Blue Pill SIGN IN (Exact Screenshot 221919) */}
          <button
            type="submit"
            disabled={submitting || (!isCustomServer && !selectedServer)}
            className="w-full h-11 rounded-full bg-[#2196F3] hover:bg-[#1E88E5] disabled:opacity-60 text-white text-[13px] font-bold tracking-wide uppercase mt-6 shrink-0"
          >
            {submitting ? 'CONNECTING...' : 'SIGN IN'}
          </button>
        </form>

        {forgotModalOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6"
            onClick={() => setForgotModalOpen(false)}
          >
            <div
              className="w-full max-w-sm bg-white dark:bg-[#232730] rounded-2xl p-5 space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="text-lg font-medium">Password Recovery</h2>
              <p className="text-sm text-[#9CA3AF]">
                Contact {selectedBroker.company} client portal or support desk to reset your trading
                account password.
              </p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setForgotModalOpen(false)}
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
  }

  // ---------------- BROKERS SEARCH SCREEN (Exact Screenshots 221515, 221600, 221653) ----------------
  return (
    <div className="fixed inset-0 z-50 bg-white dark:bg-[#000000] text-slate-900 dark:text-white flex flex-col">
      <header className="h-14 px-2 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setBrokerLoginOpen(false)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[19px] font-medium px-2">Brokers</h1>
        </div>
        <button
          type="button"
          onClick={() => setQrScanOpen(true)}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
          aria-label="Scan QR"
        >
          <QrCode className="w-5 h-5" />
        </button>
      </header>

      {/* Search Bar */}
      <div className="px-3 border-b border-slate-200 dark:border-white/15 flex items-center gap-2.5 h-11 shrink-0">
        <Search className="w-4 h-4 text-[#8E9299] shrink-0" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Find broker or server (e.g. ExnessKE-MT5Real21)"
          className="flex-1 bg-transparent text-[15px] placeholder:text-[#6B7280] focus:outline-none"
        />
        {search && (
          <button type="button" onClick={() => setSearch('')} className="p-1 text-[#8E9299]">
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Results + Empty State */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-white/10">
        {filteredBrokers.map((broker) => {
          const badge = getBrokerBadge(broker.name);
          const matchedServer = findMatchingServer(broker, search);
          const extraServers = Math.max(0, broker.servers.length - 1);
          return (
            <div
              key={broker.id}
              onClick={() => handleSelectBroker(broker)}
              className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03]"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className={`w-9 h-9 rounded flex items-center justify-center shrink-0 ${badge.bg} ${badge.text}`}
                >
                  {badge.label}
                </div>
                <div className="min-w-0">
                  <div className="text-[14px] font-medium truncate">{broker.company}</div>
                  <div className="text-[12px] text-[#2196F3] truncate">
                    {matchedServer?.serverName || broker.name}
                    {extraServers > 0 ? ` (+${extraServers} servers)` : ''}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setBrokerInfoModal(broker);
                }}
                className="p-1.5 text-[#8E9299] hover:text-white shrink-0"
                aria-label="Broker info"
              >
                <Info className="w-4 h-4" />
              </button>
            </div>
          );
        })}

        {search.trim() && filteredBrokers.length === 0 && (
          <div className="px-6 py-10 flex flex-col items-center text-center space-y-4">
            <Search className="w-10 h-10 text-[#6B7280]" />
            <div className="text-[14px] text-[#9CA3AF]">
              No catalog match for &ldquo;{search.trim()}&rdquo;
            </div>
            <button
              type="button"
              onClick={() => handleOpenCustomServer(search)}
              className="px-5 py-2.5 rounded-full bg-[#2196F3] hover:bg-[#1E88E5] text-white text-xs font-semibold uppercase tracking-wide"
            >
              Connect Custom Server &ldquo;{search.trim()}&rdquo;
            </button>
          </div>
        )}

        {!search.trim() && (
          <div className="px-6 py-10 flex flex-col items-center text-center space-y-4">
            <Search className="w-12 h-12 text-[#6B7280] stroke-[1.75]" />
            <div className="text-[14px] text-[#9CA3AF]">Use search to find a company</div>
            <p className="text-[11px] text-[#6B7280] leading-relaxed max-w-sm">
              The application may feature brokerage companies which may not be regulated in your
              country. Exercise caution and responsibility before opening an account with any
              brokerage company.
            </p>
            <p className="text-[11px] text-[#6B7280] leading-relaxed max-w-sm">
              Contact details are provided for each company. Use them to further research their
              regulatory status and services.
            </p>
          </div>
        )}
      </div>

      {/* Bottom Sticky Button (Exact Screenshot 221653) */}
      <button
        type="button"
        onClick={() => setCantFindOpen(true)}
        className="h-12 bg-slate-100 dark:bg-[#1E2128] border-t border-slate-200 dark:border-white/10 text-[12px] font-semibold tracking-wide uppercase text-slate-800 dark:text-white shrink-0"
      >
        CAN&apos;T FIND YOUR BROKER?
      </button>

      {/* Can't find your broker modal (Exact Screenshot 221653 + Custom Server Action) */}
      {cantFindOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6"
          onClick={() => setCantFindOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#232730] rounded-2xl p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-[20px] font-normal">Can&apos;t find your broker?</h2>
            <p className="text-[14px] text-[#D1D5DB] leading-relaxed">
              You can connect any MT4/MT5 broker server directly by entering its exact server name
              (e.g. ExnessKE-MT5Real21).
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setCantFindOpen(false)}
                className="px-3 py-1.5 text-[14px] font-medium text-[#9CA3AF]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => handleOpenCustomServer(search)}
                className="px-3 py-1.5 text-[14px] font-medium text-[#2196F3]"
              >
                Enter Custom Server
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Broker Info Modal */}
      {brokerInfoModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6"
          onClick={() => setBrokerInfoModal(null)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#232730] rounded-2xl p-6 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-medium">{brokerInfoModal.company}</h2>
            <p className="text-xs text-[#9CA3AF]">
              Website: {brokerInfoModal.website || 'metaquotes.net'}
            </p>
            <div className="text-xs text-[#D1D5DB] space-y-1">
              <div className="text-[#8E9299]">
                Available servers ({brokerInfoModal.servers.length}):
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                {brokerInfoModal.servers.map((s) => (
                  <div key={s.id} className="font-mono-num">
                    • {s.serverName} [{(s.platform ?? 'mt5').toUpperCase()}] ({s.region})
                  </div>
                ))}
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setBrokerInfoModal(null)}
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
