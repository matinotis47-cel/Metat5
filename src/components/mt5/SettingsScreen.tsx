import React, { useState } from 'react';
import {
  ArrowLeft,
  Menu,
  ChevronRight,
  LogOut,
  Check,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';

const Mt5Checkbox: React.FC<{
  checked: boolean;
  onChange: (val: boolean) => void;
}> = ({ checked, onChange }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    onClick={(e) => {
      e.stopPropagation();
      onChange(!checked);
    }}
    className={`w-[19px] h-[19px] rounded-[3px] flex items-center justify-center shrink-0 transition-colors ${
      checked
        ? 'bg-[#2196F3] border border-[#2196F3] text-black'
        : 'bg-transparent border-2 border-[#6B7280]'
    }`}
  >
    {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
  </button>
);

export const SettingsScreen: React.FC = () => {
  const {
    user,
    activeAccount,
    setAccountManagerOpen,
    metaquotesId,
    settingsView,
    setSettingsView,
    setDrawerOpen,
    setTheme,
    updatePreferences,
    logout,
    apiFetch,
  } = useTerminal();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwdMsg, setPwdMsg] = useState<string | null>(null);
  const [pwdErr, setPwdErr] = useState<string | null>(null);

  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [mqidModalOpen, setMqidModalOpen] = useState(false);
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [otpCode, setOtpCode] = useState(() =>
    String(Math.floor(100000 + Math.random() * 900000))
  );
  const [vibrationMode, setVibrationMode] = useState<'Always' | 'Only in silent' | 'Off'>('Always');

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    setPwdErr(null);
    const res = await apiFetch('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = await res.json();
    if (!res.ok) {
      setPwdErr(data.error || 'Failed to update password');
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setPwdMsg('Password updated successfully.');
  };

  const prefs = user?.preferences ?? {};
  const currentTheme = prefs.theme ?? 'pure_black';

  const themeLabel =
    currentTheme === 'pure_black'
      ? 'Pure black (Auto)'
      : currentTheme === 'dark'
        ? 'Dark'
        : currentTheme === 'light'
          ? 'Light'
          : 'System';

  // ---------------- SUB-VIEW: GENERAL SETTINGS ----------------
  if (settingsView === 'general') {
    return (
      <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
        <header className="h-14 bg-white dark:bg-[#000000] border-b border-slate-100 dark:border-white/10 px-2 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsView('root')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 dark:text-white"
            aria-label="Back to Settings"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[19px] font-medium px-2">
            General
          </h1>
        </header>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-white/10 max-w-2xl w-full mx-auto">
          <div className="px-4 py-3 text-[12px] font-semibold uppercase tracking-wide text-[#8E9299]">
            General Preferences
          </div>

          <div
            onClick={() =>
              updatePreferences({
                accountInfoInBottomMenu: !(prefs.accountInfoInBottomMenu ?? true),
              })
            }
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div>
              <div className="text-[15px]">Account info in bottom menu</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5">
                Show account Balance on the Trade tab when no positions are open, otherwise show
                floating P/L.
              </div>
            </div>
            <Mt5Checkbox
              checked={prefs.accountInfoInBottomMenu ?? true}
              onChange={(val) => updatePreferences({ accountInfoInBottomMenu: val })}
            />
          </div>

          <div className="px-4 py-3 text-[12px] font-semibold uppercase tracking-wide text-[#8E9299]">
            Choose Theme
          </div>
          {(
            [
              ['pure_black', 'Pure black (Auto)'],
              ['dark', 'Dark'],
              ['light', 'Light'],
              ['system', 'System'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setTheme(val)}
              className="w-full px-4 py-3.5 flex items-center justify-between text-[15px] text-left"
            >
              <span>{label}</span>
              {currentTheme === val && <Check className="w-4 h-4 text-[#2196F3]" />}
            </button>
          ))}
        </div>
      </div>
    );
  }

  // ---------------- SUB-VIEW: CHARTS SETTINGS ----------------
  if (settingsView === 'charts') {
    return (
      <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
        <header className="h-14 bg-white dark:bg-[#000000] border-b border-slate-100 dark:border-white/10 px-2 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsView('root')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 dark:text-white"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[19px] font-medium px-2">Charts</h1>
        </header>
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-white/10 max-w-2xl w-full mx-auto">
          <div className="p-4 space-y-2">
            <div className="text-xs font-semibold uppercase text-[#8E9299]">Line Type</div>
            <div className="grid grid-cols-3 gap-2">
              {(['candlesticks', 'bars', 'line'] as const).map((ct) => (
                <button
                  key={ct}
                  type="button"
                  onClick={() => updatePreferences({ chartType: ct })}
                  className={`py-2.5 rounded-lg text-xs font-semibold capitalize border ${
                    (prefs.chartType ?? 'candlesticks') === ct
                      ? 'border-[#2196F3] bg-[#2196F3]/15 text-[#2196F3]'
                      : 'border-slate-200 dark:border-white/15 text-slate-600 dark:text-[#9CA3AF]'
                  }`}
                >
                  {ct}
                </button>
              ))}
            </div>
          </div>

          {[
            ['OHLC', 'Show OHLC values in upper left corner', 'showOhlc', prefs.showOhlc ?? true],
            ['Ask price line', 'Show Ask line on the chart', 'showAskLine', prefs.showAskLine ?? true],
            ['Trade levels', 'Show open positions and pending orders on chart', 'showTradeLevels', prefs.showTradeLevels ?? true],
            ['Volumes', 'Display tick volumes at chart bottom', 'showVolumes', prefs.showVolumes ?? true],
          ].map(([label, sub, key, val]) => (
            <div
              key={String(key)}
              onClick={() => updatePreferences({ [key as string]: !Boolean(val) })}
              className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
            >
              <div>
                <div className="text-[15px]">{label}</div>
                <div className="text-[12px] text-[#8E9299] mt-0.5">{sub}</div>
              </div>
              <Mt5Checkbox
                checked={Boolean(val)}
                onChange={(v) => updatePreferences({ [key as string]: v })}
              />
            </div>
          ))}

          <div className="px-4 py-3 text-xs font-semibold uppercase text-[#8E9299]">
            Color Scheme
          </div>
          {[
            ['green_on_black', 'Green on Black'],
            ['color_on_white', 'Color on White'],
            ['black_on_white', 'Black on White'],
          ].map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => updatePreferences({ chartColorScheme: val as any })}
              className="w-full px-4 py-3.5 flex items-center justify-between text-[15px]"
            >
              <span>{label}</span>
              {(prefs.chartColorScheme ?? 'green_on_black') === val && (
                <Check className="w-4 h-4 text-[#2196F3]" />
              )}
            </button>
          ))}
        </div>
      </div>
    );
  }

  // ---------------- SUB-VIEW: TRADING DEFAULTS ----------------
  if (settingsView === 'trading') {
    return (
      <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
        <header className="h-14 bg-white dark:bg-[#000000] border-b border-slate-100 dark:border-white/10 px-2 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsView('root')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 dark:text-white"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[19px] font-medium px-2">Trading</h1>
        </header>
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-white/10 max-w-2xl w-full mx-auto">
          <div className="px-4 py-3.5 flex items-center justify-between">
            <span className="text-[15px]">Default Lot Size</span>
            <input
              type="number"
              step="0.01"
              min="0.001"
              max="100"
              value={prefs.defaultLotSize ?? 0.01}
              onChange={(e) =>
                updatePreferences({
                  defaultLotSize: Math.max(0.001, Number(e.target.value) || 0.01),
                })
              }
              className="w-24 h-9 px-2 text-right font-mono-num text-sm bg-slate-100 dark:bg-[#161920] rounded-lg"
            />
          </div>
          <div className="px-4 py-3.5 flex items-center justify-between">
            <span className="text-[15px]">Default Deviation (points)</span>
            <input
              type="number"
              min="0"
              max="500"
              value={prefs.defaultDeviation ?? 10}
              onChange={(e) =>
                updatePreferences({
                  defaultDeviation: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-24 h-9 px-2 text-right font-mono-num text-sm bg-slate-100 dark:bg-[#161920] rounded-lg"
            />
          </div>
        </div>
      </div>
    );
  }

  // ---------------- SUB-VIEW: SECURITY & SESSIONS ----------------
  if (settingsView === 'security') {
    return (
      <div className="flex flex-col h-full bg-white dark:bg-[#000000] text-slate-900 dark:text-white">
        <header className="h-14 bg-white dark:bg-[#000000] border-b border-slate-100 dark:border-white/10 px-2 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsView('root')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 dark:text-white"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[19px] font-medium px-2">Security</h1>
        </header>
        <div className="flex-1 overflow-y-auto p-4 space-y-4 max-w-2xl w-full mx-auto">
          <form
            onSubmit={handlePasswordChange}
            className="bg-slate-50 dark:bg-[#13161B] rounded-xl p-4 space-y-3"
          >
            <h2 className="text-sm font-semibold">Change Profile Password</h2>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="w-full h-10 px-3 text-sm bg-white dark:bg-[#000000] border border-slate-200 dark:border-white/15 rounded-lg"
            />
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 8 chars)"
              className="w-full h-10 px-3 text-sm bg-white dark:bg-[#000000] border border-slate-200 dark:border-white/15 rounded-lg"
            />
            {pwdMsg && <p className="text-xs text-emerald-500">{pwdMsg}</p>}
            {pwdErr && <p className="text-xs text-red-500">{pwdErr}</p>}
            <button
              type="submit"
              className="px-4 py-2 bg-[#2196F3] text-white text-xs font-semibold rounded-full"
            >
              Update Password
            </button>
          </form>

          <button
            type="button"
            onClick={() => logout()}
            className="w-full h-11 bg-slate-50 dark:bg-[#13161B] text-red-500 rounded-xl text-sm font-semibold flex items-center justify-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out of Terminal</span>
          </button>
        </div>
      </div>
    );
  }

  // ---------------- ROOT SETTINGS VIEW (Exact Screenshots 222121 & 222124) ----------------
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
        <h1 className="text-[19px] font-medium px-2">Settings</h1>
      </header>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-white/10 max-w-2xl w-full mx-auto">
        {activeAccount && (
          <section>
            <button
              type="button"
              onClick={() => setAccountManagerOpen(true)}
              className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left"
            >
              <div className="min-w-0">
                <div className="text-[14px] font-semibold uppercase truncate">
                  {user?.fullName || activeAccount.accountName}
                </div>
                <div className="text-[12px] text-[#2196F3] font-medium truncate">
                  {activeAccount.adapterType === 'trade_deriv_cfd'
                    ? 'DERIV SVG LLC'
                    : activeAccount.brokerCompany || activeAccount.brokerName}{' '}
                  · {activeAccount.serverName}
                </div>
                <div className="text-[11px] text-[#8E9299] font-mono-num truncate">
                  {activeAccount.accountNumber}
                  {activeAccount.metat5AccountRef
                    ? ` · ${activeAccount.metat5AccountRef}`
                    : activeAccount.cfdAccountId
                      ? ` · ${activeAccount.cfdAccountId}`
                      : ''}
                  {' · '}
                  {activeAccount.balance.toFixed(2)} {activeAccount.currency}
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#8E9299] shrink-0" />
            </button>
          </section>
        )}

        {/* GENERAL */}
        <section className="divide-y divide-slate-100 dark:divide-white/10">
          <button
            type="button"
            onClick={() => setSettingsView('general')}
            className="w-full px-4 pt-4 pb-2 flex items-center justify-between text-left"
          >
            <span className="text-[13px] font-semibold tracking-wide uppercase text-slate-900 dark:text-white">
              GENERAL
            </span>
            <ChevronRight className="w-4 h-4 text-[#8E9299]" />
          </button>
          <div
            onClick={() =>
              updatePreferences({
                accountInfoInBottomMenu: !(prefs.accountInfoInBottomMenu ?? true),
              })
            }
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-[15px]">Account info in bottom menu</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5 leading-snug">
                Show account Balance on the Trade tab when no positions are open, otherwise show
                floating P/L.
              </div>
            </div>
            <Mt5Checkbox
              checked={prefs.accountInfoInBottomMenu ?? true}
              onChange={(val) => updatePreferences({ accountInfoInBottomMenu: val })}
            />
          </div>
        </section>

        {/* QUOTES */}
        <section className="divide-y divide-slate-100 dark:divide-white/10">
          <div className="px-4 pt-4 pb-2 text-[13px] font-semibold tracking-wide uppercase">
            QUOTES
          </div>
          <div
            onClick={() => updatePreferences({ advancedQuotes: !(prefs.advancedQuotes ?? true) })}
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-[15px]">Advanced mode</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5 leading-snug">
                In the advanced mode, the quotes window contains spreads, time data, as well as High
                and Low prices.
              </div>
            </div>
            <Mt5Checkbox
              checked={prefs.advancedQuotes ?? true}
              onChange={(val) => updatePreferences({ advancedQuotes: val })}
            />
          </div>
          <div
            onClick={() => updatePreferences({ symbolLogos: !(prefs.symbolLogos ?? true) })}
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-[15px]">Symbol logos</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5">
                Show logos next to financial instrument names
              </div>
            </div>
            <Mt5Checkbox
              checked={prefs.symbolLogos ?? true}
              onChange={(val) => updatePreferences({ symbolLogos: val })}
            />
          </div>
        </section>

        {/* TRADE */}
        <section className="divide-y divide-slate-100 dark:divide-white/10">
          <div className="px-4 pt-4 pb-2 text-[13px] font-semibold tracking-wide uppercase">
            TRADE
          </div>
          <div
            onClick={() => updatePreferences({ quoteSounds: !(prefs.quoteSounds ?? true) })}
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div>
              <div className="text-[15px]">Order sounds</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5">Play sounds for orders</div>
            </div>
            <Mt5Checkbox
              checked={prefs.quoteSounds ?? true}
              onChange={(val) => updatePreferences({ quoteSounds: val })}
            />
          </div>
          <div
            onClick={() => updatePreferences({ oneClickTrading: !(prefs.oneClickTrading ?? false) })}
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div>
              <div className="text-[15px]">One Click Trading</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5 leading-snug">
                Allows performing trade operations with a single tap without additional confirmation
                from the trader
              </div>
            </div>
            <Mt5Checkbox
              checked={prefs.oneClickTrading ?? false}
              onChange={(val) => updatePreferences({ oneClickTrading: val })}
            />
          </div>
          <div
            onClick={() =>
              updatePreferences({ confirmChartTrades: !(prefs.confirmChartTrades ?? false) })
            }
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div>
              <div className="text-[15px]">Confirmation of trades on chart</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5 leading-snug">
                Don&apos;t show a confirmation dialog when closing positions, modifying or deleting
                orders from a chart
              </div>
            </div>
            <Mt5Checkbox
              checked={prefs.confirmChartTrades ?? false}
              onChange={(val) => updatePreferences({ confirmChartTrades: val })}
            />
          </div>
          <button
            type="button"
            onClick={() => setSettingsView('trading')}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left"
          >
            <div>
              <div className="text-[15px]">Default trade volume &amp; deviation</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5 font-mono-num">
                Lot {prefs.defaultLotSize ?? 0.01} · Deviation {prefs.defaultDeviation ?? 10}
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#8E9299]" />
          </button>
        </section>

        {/* CHARTS */}
        <section className="divide-y divide-slate-100 dark:divide-white/10">
          <div className="px-4 pt-4 pb-2 text-[13px] font-semibold tracking-wide uppercase">
            CHARTS
          </div>
          <button
            type="button"
            onClick={() => setSettingsView('charts')}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left"
          >
            <div>
              <div className="text-[15px]">Charts configuration</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5 capitalize">
                {prefs.chartType ?? 'candlesticks'} · OHLC · Ask line · Trade levels
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#8E9299]" />
          </button>
        </section>

        {/* MESSAGES */}
        <section className="divide-y divide-slate-100 dark:divide-white/10">
          <div className="px-4 pt-4 pb-2 text-[13px] font-semibold tracking-wide uppercase">
            MESSAGES
          </div>
          <button
            type="button"
            onClick={() => setMqidModalOpen(true)}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-4 text-left"
          >
            <div>
              <div className="text-[15px]">MetaQuotes ID</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5">
                Use this ID to send messages to this device via notify service.
              </div>
            </div>
            <span className="text-[14px] font-mono-num text-[#2196F3] shrink-0">
              {metaquotesId}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              const next =
                vibrationMode === 'Always'
                  ? 'Only in silent'
                  : vibrationMode === 'Only in silent'
                    ? 'Off'
                    : 'Always';
              setVibrationMode(next);
              void updatePreferences({ vibration: next !== 'Off' });
            }}
            className="w-full px-4 py-3.5 text-left"
          >
            <div className="text-[15px]">Vibration</div>
            <div className="text-[12px] text-[#8E9299] mt-0.5">{vibrationMode}</div>
          </button>
          <div className="px-4 py-3.5">
            <div className="text-[15px]">Notification ringtone</div>
            <div className="text-[12px] text-[#8E9299] mt-0.5">Default (Notification7)</div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[15px]">Content auto-download</div>
            <div className="text-[12px] text-[#8E9299] mt-0.5">Always</div>
          </div>
        </section>

        {/* SECURITY */}
        <section className="divide-y divide-slate-100 dark:divide-white/10">
          <div className="px-4 pt-4 pb-2 text-[13px] font-semibold tracking-wide uppercase">
            SECURITY
          </div>
          <button
            type="button"
            onClick={() => {
              setOtpCode(String(Math.floor(100000 + Math.random() * 900000)));
              setOtpModalOpen(true);
            }}
            className="w-full px-4 py-3.5 text-left"
          >
            <div className="text-[15px]">OTP</div>
            <div className="text-[12px] text-[#8E9299] mt-0.5">One-time Password Generator</div>
          </button>
          <div
            onClick={() => updatePreferences({ lockScreen: !(prefs.lockScreen ?? false) })}
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div>
              <div className="text-[15px]">Lock Screen</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5">
                Lock screen when the app is hidden and request pin or biometrics on start
              </div>
            </div>
            <Mt5Checkbox
              checked={prefs.lockScreen ?? false}
              onChange={(val) => updatePreferences({ lockScreen: val })}
            />
          </div>
          <button
            type="button"
            onClick={() => setSettingsView('security')}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left"
          >
            <div>
              <div className="text-[15px]">Password &amp; Session Management</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5">
                Change terminal password or sign out
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#8E9299]" />
          </button>
        </section>

        {/* NEWS */}
        <section className="divide-y divide-slate-100 dark:divide-white/10">
          <div className="px-4 pt-4 pb-2 text-[13px] font-semibold tracking-wide uppercase">
            NEWS
          </div>
          <div
            onClick={() => updatePreferences({ enableNews: !(prefs.enableNews ?? true) })}
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div>
              <div className="text-[15px]">Enable News</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5">Receive news updates</div>
            </div>
            <Mt5Checkbox
              checked={prefs.enableNews ?? true}
              onChange={(val) => updatePreferences({ enableNews: val })}
            />
          </div>
        </section>

        {/* INTERFACE */}
        <section className="divide-y divide-slate-100 dark:divide-white/10 pb-6">
          <div className="px-4 pt-4 pb-2 text-[13px] font-semibold tracking-wide uppercase">
            INTERFACE
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[15px]">Language</div>
            <div className="text-[12px] text-[#8E9299] mt-0.5">System language</div>
          </div>
          <div
            onClick={() =>
              updatePreferences({ tabletInterface: !(prefs.tabletInterface ?? false) })
            }
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div>
              <div className="text-[15px]">Tablet Interface</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5">Enable tablet interface</div>
            </div>
            <Mt5Checkbox
              checked={prefs.tabletInterface ?? false}
              onChange={(val) => updatePreferences({ tabletInterface: val })}
            />
          </div>
          <div
            onClick={() =>
              updatePreferences({ alwaysOnDisplay: !(prefs.alwaysOnDisplay ?? false) })
            }
            className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div>
              <div className="text-[15px]">Always on display</div>
              <div className="text-[12px] text-[#8E9299] mt-0.5">
                Prevent the screen from turning off while the app is active
              </div>
            </div>
            <Mt5Checkbox
              checked={prefs.alwaysOnDisplay ?? false}
              onChange={(val) => updatePreferences({ alwaysOnDisplay: val })}
            />
          </div>
          <button
            type="button"
            onClick={() => setThemeModalOpen(true)}
            className="w-full px-4 py-3.5 text-left"
          >
            <div className="text-[15px]">Choose theme</div>
            <div className="text-[12px] text-[#8E9299] mt-0.5">{themeLabel}</div>
          </button>
        </section>
      </div>

      {/* Choose theme Modal */}
      {themeModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6"
          onClick={() => setThemeModalOpen(false)}
        >
          <div
            className="w-full max-w-xs bg-white dark:bg-[#232730] rounded-2xl p-5 space-y-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-medium mb-2">Choose theme</h2>
            {(
              [
                ['pure_black', 'Pure black (Auto)'],
                ['dark', 'Dark'],
                ['light', 'Light'],
                ['system', 'System'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => {
                  void setTheme(val);
                  setThemeModalOpen(false);
                }}
                className="w-full py-2.5 px-2 flex items-center justify-between text-sm rounded-lg hover:bg-white/5"
              >
                <span>{label}</span>
                {currentTheme === val && <Check className="w-4 h-4 text-[#2196F3]" />}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* MetaQuotes ID Modal */}
      {mqidModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6"
          onClick={() => setMqidModalOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#252930] rounded-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-[20px] font-normal">MetaQuotes ID</h2>
            <p className="text-sm">
              My ID: <span className="font-mono-num font-medium">{metaquotesId}</span>
            </p>
            <p className="text-sm text-[#9CA3AF]">
              Use this ID to send messages to this device via notify service.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setMqidModalOpen(false)}
                className="px-3 py-1.5 text-sm font-medium text-[#2196F3]"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OTP Modal */}
      {otpModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6"
          onClick={() => setOtpModalOpen(false)}
        >
          <div
            className="w-full max-w-xs bg-white dark:bg-[#252930] rounded-2xl p-6 space-y-4 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="w-4 h-4 text-[#2196F3]" />
                <span>OTP Generator</span>
              </div>
              <button type="button" onClick={() => setOtpModalOpen(false)}>
                <X className="w-4 h-4 text-[#8E9299]" />
              </button>
            </div>
            <div className="text-3xl font-bold font-mono-num tracking-[0.25em] text-[#2196F3] py-2">
              {otpCode}
            </div>
            <button
              type="button"
              onClick={() => setOtpCode(String(Math.floor(100000 + Math.random() * 900000)))}
              className="w-full py-2 rounded-full bg-[#2196F3] text-white text-xs font-semibold"
            >
              Generate New Code
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
