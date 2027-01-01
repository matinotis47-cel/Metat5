import React, { useState } from 'react';
import {
  ArrowLeft,
  Plus,
  Check,
  MoreVertical,
  Award,
  QrCode,
  Bell,
  Info,
  X,
  Server,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import { getBrokerBadge } from '../mt5/NavigationDrawer';
import type { TradingAccountClient } from '../../types/mt5';

function resolveProfileBrokerName(brokerName?: string, adapterType?: string): string {
  const n = (brokerName || '').toLowerCase();
  if (adapterType === 'trade_deriv_cfd' || n.includes('deriv')) {
    return 'DERIV SVG LLC';
  }
  return brokerName || '';
}

function isDemoAccount(acc: Pick<TradingAccountClient, 'serverName' | 'displayAccountType'>): boolean {
  return (
    acc.displayAccountType === 'demo' ||
    /demo/i.test(acc.serverName || '')
  );
}

function resolveDisplayServerName(acc: TradingAccountClient): string {
  const raw = (acc.serverName || '').trim();
  if (
    acc.adapterType === 'trade_deriv_cfd' &&
    (!raw || /trade[-_ ]?deriv/i.test(raw))
  ) {
    return isDemoAccount(acc) ? 'Deriv-Demo' : 'Deriv-Server-02';
  }
  return raw || (isDemoAccount(acc) ? 'Deriv-Demo' : 'Deriv-Server-02');
}

function resolveDisplayAccountTitle(acc: TradingAccountClient, fallbackName?: string | null): string {
  const raw = (acc.accountName || '').trim();
  const safe = raw && !/trade[-_ ]?deriv/i.test(raw) ? raw : '';
  return (fallbackName || '').trim() || safe || 'Trader';
}

function isUnlinkedPlaceholderRow(acc: TradingAccountClient): boolean {
  if (acc.adapterType !== 'trade_deriv_cfd') return false;
  const hasRef = Boolean(acc.metat5AccountRef || acc.cfdAccountId);
  const funded = typeof acc.balance === 'number' && Number.isFinite(acc.balance) && acc.balance > 0;
  if (hasRef || funded) return false;
  const num = (acc.accountNumber || '').trim();
  const srv = (acc.serverName || '').trim();
  return /^TD\d+$/i.test(num) || num === '92559456' || /trade[-_ ]?deriv/i.test(srv);
}

function resolveAccessServerLine(params: {
  serverRegion?: string | null;
  serverName?: string | null;
  marginMode?: string | null;
  adapterType?: string | null;
}): string {
  const rawMode = (params.marginMode || '').trim();
  const mode = !rawMode || /^hedge$/i.test(rawMode) ? 'Hedging' : rawMode;
  const rawRegion = (params.serverRegion || '').trim();
  const region =
    rawRegion || (params.adapterType === 'trade_deriv_cfd' ? 'SVG' : '');
  if (region && region.toLowerCase() !== (params.serverName || '').trim().toLowerCase()) {
    return `Access Server - ${region}, ${mode}`;
  }
  return `Access Server - ${mode}`;
}

export const AccountManagementScreen: React.FC = () => {
  const {
    user,
    accounts,
    activeAccount,
    syncStale,
    setAccountManagerOpen,
    setBrokerLoginOpen,
    selectAccount,
    refreshAccounts,
    refreshTradingState,
    apiFetch,
  } = useTerminal();

  const [busyId, setBusyId] = useState<string | null>(null);
  const [certificatesOpen, setCertificatesOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pwdDialogAccount, setPwdDialogAccount] = useState<string | null>(null);
  const [pwdInput, setPwdInput] = useState('');
  const [notifDialogOpen, setNotifDialogOpen] = useState(false);
  const [notifEnabled, setNotifEnabled] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const handleSelect = async (id: string) => {
    setBusyId(id);
    try {
      await selectAccount(id);
      setAccountManagerOpen(false);
    } finally {
      setBusyId(null);
    }
  };

  const handleSync = async (id: string) => {
    setBusyId(id);
    setSyncMessage(null);
    try {
      const res = await apiFetch(`/api/brokers/accounts/${id}/sync`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        await refreshAccounts();
        await refreshTradingState();
        const st = data.connectionStatus ?? data.account?.connectionStatus;
        if (data.syncStatus === 'not_provisioned') {
          setSyncMessage(data.message || 'Demo account is still initializing. Please try again shortly.');
        } else if (st === 'connecting') {
          setSyncMessage('Account is still initializing — try Sync again in a few seconds.');
        } else if (st === 'disconnected' || st === 'error') {
          setSyncMessage('Unable to refresh account right now. Please try again.');
        } else {
          setSyncMessage(`Synced (${data.positionsCount} open, ${data.ordersCount} pending)`);
        }
      } else {
        setSyncMessage(data.error || 'Sync failed');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      const res = await apiFetch(`/api/brokers/accounts/${id}`, { method: 'DELETE' });
      if (res.ok) {
        await refreshAccounts();
        await refreshTradingState();
      }
    } finally {
      setBusyId(null);
    }
  };

  // Certificates Sub-View (Exact Screenshot 221955)
  if (certificatesOpen) {
    return (
      <div className="fixed inset-0 z-50 bg-white dark:bg-[#000000] text-slate-900 dark:text-white flex flex-col">
        <header className="h-14 px-2 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCertificatesOpen(false)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="text-[19px] font-medium px-2">Certificates</h1>
          </div>
          <button
            type="button"
            onClick={() => setCertificatesOpen(false)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center"
            aria-label="Add Certificate"
          >
            <Plus className="w-6 h-6" />
          </button>
        </header>
        <div className="flex-1 flex items-start justify-center pt-12 text-[14px] text-slate-500 dark:text-[#D1D5DB]">
          No installed certificates
        </div>
      </div>
    );
  }

  const activeBadge = getBrokerBadge(activeAccount?.brokerName);

  return (
    <div className="fixed inset-0 z-50 bg-white dark:bg-[#000000] text-slate-900 dark:text-white flex flex-col">
      {/* Header (Exact Screenshot 221942 / 222015) */}
      <header className="h-14 px-2 flex items-center justify-between shrink-0 relative">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAccountManagerOpen(false)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[19px] font-medium px-2">Accounts</h1>
        </div>

        <div className="flex items-center">
          <button
            type="button"
            onClick={() => setCertificatesOpen(true)}
            className="min-h-[44px] min-w-[42px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
            aria-label="Certificates"
          >
            <Award className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setBrokerLoginOpen(true)}
            className="min-h-[44px] min-w-[42px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
            aria-label="Add Account"
          >
            <Plus className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="min-h-[44px] min-w-[38px] flex items-center justify-center text-slate-700 dark:text-[#E5E7EB]"
            aria-label="Account Menu"
          >
            <MoreVertical className="w-5 h-5" />
          </button>
        </div>

        {/* 3-dot Menu Dropdown (Exact Screenshot 222015) */}
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
            <div className="absolute right-2 top-12 z-20 w-44 bg-white dark:bg-[#252830] rounded-xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden py-1">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  if (activeAccount) {
                    setPwdDialogAccount(activeAccount.accountNumber);
                  } else {
                    setBrokerLoginOpen(true);
                  }
                }}
                className="w-full px-4 py-3 text-left text-[15px] hover:bg-slate-100 dark:hover:bg-white/5"
              >
                Connect
              </button>
              {activeAccount && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void handleSync(activeAccount.id);
                    }}
                    className="w-full px-4 py-3 text-left text-[15px] hover:bg-slate-100 dark:hover:bg-white/5"
                  >
                    Sync account
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void handleDelete(activeAccount.id);
                    }}
                    className="w-full px-4 py-3 text-left text-[15px] hover:bg-slate-100 dark:hover:bg-white/5"
                  >
                    Delete account
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 max-w-xl w-full mx-auto">
        {syncMessage && (
          <div className="px-3 py-2 rounded-xl bg-[#2196F3]/15 text-[#2196F3] text-xs flex items-center justify-between">
            <span>{syncMessage}</span>
            <button type="button" onClick={() => setSyncMessage(null)}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {/* Active Account Card (Official MT5 DERIV SVG LLC Profile View) */}
        {activeAccount ? (
          <div className="bg-slate-100 dark:bg-[#202328] rounded-[22px] px-5 pt-5 pb-4 text-center space-y-1 relative">
            <div className="flex justify-center pb-1.5">
              {activeAccount.adapterType === 'trade_deriv_cfd' ||
              activeAccount.brokerName.toLowerCase().includes('deriv') ? (
                <div className="w-11 h-11 rounded-full bg-[#FF444F] flex items-center justify-center shrink-0">
                  <svg
                    viewBox="0 0 32 32"
                    className="w-6 h-6 text-white fill-current"
                    aria-hidden="true"
                  >
                    <path d="M21.4 6h3.4L21.5 26h-3.4l.4-2.1c-1.2 1.5-2.8 2.4-4.8 2.4-3.6 0-5.8-2.6-5.8-6.4 0-5 3.2-9 7.8-9 1.9 0 3.4.8 4.3 2.1L21.4 6zm-5 7.9c-2.6 0-4.7 2.4-4.7 5.7 0 2.3 1.2 3.8 3.2 3.8 2.7 0 4.6-2.4 4.6-5.6 0-2.4-1.2-3.9-3.1-3.9z" />
                  </svg>
                </div>
              ) : (
                <div
                  className={`w-11 h-11 rounded-full flex items-center justify-center text-xl ${activeBadge.bg} ${activeBadge.text}`}
                >
                  {activeBadge.label}
                </div>
              )}
            </div>

            <div className="flex items-center justify-center gap-2 pt-0.5">
              <span className="text-[16px] font-bold uppercase tracking-[0.02em] text-slate-900 dark:text-white leading-tight">
                {resolveDisplayAccountTitle(activeAccount, user?.fullName)}
              </span>
              {activeAccount.displayAccountType && (
                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#2196F3]/20 text-[#2196F3]">
                  {activeAccount.displayAccountType}
                </span>
              )}
            </div>

            <div className="text-[13.5px] font-medium text-[#2196F3] leading-snug pt-0.5">
              {resolveProfileBrokerName(activeAccount.brokerName, activeAccount.adapterType)}
            </div>

            <div className="flex items-center justify-center gap-1.5 text-[13px] text-[#8E9299] font-mono-num pt-1 leading-snug">
              <span>
                {activeAccount.accountNumber} — {resolveDisplayServerName(activeAccount)}
              </span>
              <button
                type="button"
                onClick={() => setPwdDialogAccount(activeAccount.accountNumber)}
                className="text-[#8E9299] hover:text-white inline-flex items-center"
                aria-label="Account Server Info"
              >
                <Info className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="text-[13px] text-[#8E9299] flex items-center justify-center gap-2 leading-snug">
              <span>
                {resolveAccessServerLine({
                  serverRegion: activeAccount.serverRegion,
                  serverName: resolveDisplayServerName(activeAccount),
                  marginMode: activeAccount.marginMode,
                  adapterType: activeAccount.adapterType,
                })}
              </span>
            </div>

            {(activeAccount.connectionStatus === 'connecting' ||
              activeAccount.connectionStatus === 'error' ||
              (syncStale && activeAccount.connectionStatus === 'connected')) && (
              <div className="pt-1 flex items-center justify-center gap-2 text-[11px] text-amber-500">
                <span>
                  {activeAccount.connectionStatus === 'connecting' && isDemoAccount(activeAccount)
                    ? 'Initializing Demo account…'
                    : activeAccount.connectionStatus === 'connecting'
                      ? 'Syncing…'
                      : 'Updating balance…'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleSync(activeAccount.id)}
                  className="text-[#2196F3] font-medium hover:underline"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="pt-3 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setQrModalOpen(true)}
                className="p-1 text-slate-600 dark:text-[#E5E7EB] hover:text-white"
                aria-label="Account QR"
              >
                <QrCode className="w-5 h-5" />
              </button>

              <div className="font-mono-num">
                <span className="text-[19px] font-normal text-slate-900 dark:text-white">
                  {typeof activeAccount.balance === 'number' && Number.isFinite(activeAccount.balance)
                    ? activeAccount.balance.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })
                    : '—'}
                </span>{' '}
                <span className="text-[12.5px] text-[#8E9299]">{activeAccount.currency}</span>
              </div>

              <button
                type="button"
                onClick={() => setNotifDialogOpen(true)}
                className={`p-1 ${notifEnabled ? 'text-[#2196F3]' : 'text-slate-600 dark:text-[#E5E7EB] hover:text-white'}`}
                aria-label="Trade Notifications"
              >
                <Bell className="w-5 h-5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-slate-100 dark:bg-[#1C1F26] rounded-2xl p-8 text-center space-y-3">
            <Server className="w-10 h-10 text-[#6B7280] mx-auto" />
            <p className="text-sm font-medium">No trading accounts connected yet</p>
            <button
              type="button"
              onClick={() => setBrokerLoginOpen(true)}
              className="px-5 py-2.5 rounded-full bg-[#2196F3] text-white text-xs font-semibold"
            >
              Add Trading Account
            </button>
          </div>
        )}

        {/* Secondary Connected Accounts (only real synced accounts; unlinked placeholders excluded) */}
        {(() => {
          const otherAccounts = accounts
            .filter((a) => a.id !== activeAccount?.id && !isUnlinkedPlaceholderRow(a))
            .slice()
            .sort((a, b) => {
              const aDemo = isDemoAccount(a) ? 1 : 0;
              const bDemo = isDemoAccount(b) ? 1 : 0;
              if (aDemo !== bDemo) return aDemo - bDemo;
              const aFunded = (a.balance ?? 0) > 0 ? 1 : 0;
              const bFunded = (b.balance ?? 0) > 0 ? 1 : 0;
              if (aFunded !== bFunded) return bFunded - aFunded;
              return (b.balance ?? 0) - (a.balance ?? 0);
            });
          if (otherAccounts.length === 0) return null;
          return (
            <div className="space-y-2 pt-2">
              <div className="px-1 text-[11px] uppercase tracking-wide text-[#8E9299]">
                Other Accounts
              </div>
              {otherAccounts.map((acc) => {
                const badge = getBrokerBadge(acc.brokerName);
                const isFunded = typeof acc.balance === 'number' && Number.isFinite(acc.balance) && acc.balance > 0;
                const displayServer = resolveDisplayServerName(acc);
                const displayTitle = resolveDisplayAccountTitle(acc, user?.fullName);
                return (
                  <div
                    key={acc.id}
                    onClick={() => handleSelect(acc.id)}
                    className={`bg-slate-50 dark:bg-[#14171D] rounded-xl px-4 py-3 flex items-center justify-between gap-3 cursor-pointer border ${
                      isFunded ? 'border-[#2196F3]/40' : 'border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${badge.bg} ${badge.text}`}
                      >
                        {badge.label}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-semibold uppercase truncate">{displayTitle}</span>
                          {acc.displayAccountType && (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#2196F3]/20 text-[#2196F3]">
                              {acc.displayAccountType}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#8E9299] font-mono-num truncate">
                          {acc.accountNumber} — {displayServer}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-mono-num ${
                          isFunded ? 'text-slate-900 dark:text-white font-semibold' : 'text-[#8E9299]'
                        }`}
                      >
                        {typeof acc.balance === 'number' && Number.isFinite(acc.balance)
                          ? acc.balance.toFixed(2)
                          : '—'}{' '}
                        {acc.currency}
                      </span>
                      {busyId === acc.id ? (
                        <span className="text-xs text-[#2196F3]">...</span>
                      ) : (
                        acc.isSelected && <Check className="w-4 h-4 text-[#2196F3]" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}
      </div>

      {/* Password Confirmation Dialog (Exact Screenshot 222656) */}
      {pwdDialogAccount && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6"
          onClick={() => setPwdDialogAccount(null)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#232730] rounded-2xl p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-[20px] font-normal">Password confirmation</h2>
            <p className="text-[13px] text-[#D1D5DB]">
              Enter &apos;{pwdDialogAccount}&apos; account password to continue
            </p>
            <input
              type="password"
              value={pwdInput}
              onChange={(e) => setPwdInput(e.target.value)}
              autoFocus
              className="w-full bg-transparent border-b border-white/40 py-2 text-sm focus:outline-none focus:border-[#2196F3]"
            />
            <div className="flex items-center justify-end gap-4 pt-2">
              <button
                type="button"
                onClick={() => {
                  setPwdDialogAccount(null);
                  setPwdInput('');
                }}
                className="px-2 py-1 text-[14px] font-medium text-[#2196F3]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setPwdDialogAccount(null);
                  setPwdInput('');
                  void refreshTradingState();
                }}
                className="px-2 py-1 text-[14px] font-medium text-[#2196F3]"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Trade Notifications Dialog (Exact Screenshot 222703) */}
      {notifDialogOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6"
          onClick={() => setNotifDialogOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#232730] rounded-2xl p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-[20px] font-normal">Trade notifications</h2>
            <p className="text-[13px] text-[#9CA3AF] leading-relaxed">
              Receive notifications about trading operations performed on this account. These may
              include information about orders, deals, deposits and withdrawals, depending on your
              broker&apos;s settings.
            </p>
            <div className="flex items-center justify-end gap-5 pt-2">
              <button
                type="button"
                onClick={() => setNotifDialogOpen(false)}
                className="px-2 py-1 text-[14px] font-medium text-[#2196F3]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setNotifEnabled(true);
                  setNotifDialogOpen(false);
                }}
                className="px-2 py-1 text-[14px] font-medium text-[#2196F3]"
              >
                Enable
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR Code Share Modal */}
      {qrModalOpen && activeAccount && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6"
          onClick={() => setQrModalOpen(false)}
        >
          <div
            className="w-full max-w-xs bg-white dark:bg-[#1E222A] rounded-2xl p-5 text-center space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Account QR</span>
              <button type="button" onClick={() => setQrModalOpen(false)}>
                <X className="w-4 h-4 text-[#8E9299]" />
              </button>
            </div>
            <div className="w-44 h-44 mx-auto bg-white p-3 rounded-xl flex items-center justify-center text-black">
              <QrCode className="w-36 h-36 stroke-[1.5]" />
            </div>
            <div className="text-xs font-mono-num text-[#9CA3AF]">
              {activeAccount.accountNumber} · {resolveDisplayServerName(activeAccount)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
