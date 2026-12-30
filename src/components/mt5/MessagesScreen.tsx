import React, { useState } from 'react';
import {
  Menu,
  Search,
  MessageCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  X,
  Check,
  Bell,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';

export const MessagesScreen: React.FC = () => {
  const {
    user,
    metaquotesId,
    notifications,
    setDrawerOpen,
    mql5AuthOpen,
    setMql5AuthOpen,
    updatePreferences,
    apiFetch,
    refreshTradingState,
  } = useTerminal();

  const [mqidOpen, setMqidOpen] = useState(false);
  const [copiedMqid, setCopiedMqid] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // MQL5 Authorize form state
  const [mql5LoginInput, setMql5LoginInput] = useState('');
  const [mql5Password, setMql5Password] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [mql5Mode, setMql5Mode] = useState<'login' | 'register'>('login');
  const [mql5Error, setMql5Error] = useState<string | null>(null);

  const authorizedLogin = user?.preferences?.mql5Login ?? null;

  const filteredNotifs = notifications.filter((n) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q);
  });

  const handleMql5Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = mql5LoginInput.trim();
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(cleaned)) {
      setMql5Error('Use Latin characters and digits without spaces (min 3 characters).');
      return;
    }
    setMql5Error(null);
    await updatePreferences({ mql5Login: cleaned });
    setMql5AuthOpen(false);
  };

  // Full-screen Blue MQL5 Authorize Screen (exact screenshot 222220)
  if (mql5AuthOpen) {
    return (
      <div className="fixed inset-0 z-50 bg-[#3B64A0] text-white flex flex-col overflow-y-auto">
        <header className="h-14 px-2 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMql5AuthOpen(false)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-white"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[18px] font-medium text-white">Authorize</h1>
        </header>

        <div className="flex-1 flex flex-col items-center justify-center px-6 pb-12 max-w-md w-full mx-auto">
          <div className="mb-3 text-center">
            <div className="text-[36px] font-extrabold tracking-tight leading-none">
              <span className="text-white">MQL</span>
              <span className="text-[#F5B727]">5</span>
            </div>
            <p className="text-[15px] text-white/95 mt-2">
              {mql5Mode === 'register' ? 'Create an MQL5 account' : "Join trader's community"}
            </p>
            <p className="text-[15px] text-white/90">www.mql5.com</p>
          </div>

          <form onSubmit={handleMql5Submit} className="w-full space-y-2.5 mt-4">
            <div>
              <input
                type="text"
                required
                value={mql5LoginInput}
                onChange={(e) => setMql5LoginInput(e.target.value)}
                placeholder="Login"
                className="w-full h-12 px-3.5 bg-[#12151C] text-white placeholder:text-slate-400 rounded text-[14px] focus:outline-none"
              />
              <p className="text-[11px] text-white/80 text-center mt-1">
                Latin characters and digits without spaces
              </p>
            </div>

            <div className="relative">
              <input
                type={showPwd ? 'text' : 'password'}
                required
                minLength={6}
                value={mql5Password}
                onChange={(e) => setMql5Password(e.target.value)}
                placeholder="Password"
                className="w-full h-12 pl-3.5 pr-11 bg-[#12151C] text-white placeholder:text-slate-400 rounded text-[14px] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#3B64A0]"
              >
                {showPwd ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>

            {mql5Error && <p className="text-xs text-amber-200 text-center">{mql5Error}</p>}

            <p className="text-[11px] text-white/85 text-center pt-1 pb-1">
              Authorize and chat with traders right here and now
            </p>

            <button
              type="submit"
              className="w-full h-11 bg-[#F5B727] hover:bg-[#e5a81d] text-white font-semibold text-[14px] rounded shadow"
            >
              {mql5Mode === 'register' ? 'Register' : 'Sign In'}
            </button>

            <div className="text-center text-xs text-white/80 py-0.5">or</div>

            <button
              type="button"
              onClick={async () => {
                await updatePreferences({ mql5Login: user?.email.split('@')[0] || 'trader_mql5' });
                setMql5AuthOpen(false);
              }}
              className="w-full h-11 bg-white hover:bg-slate-100 text-slate-700 font-medium text-[14px] rounded flex items-center justify-center gap-2.5 shadow"
            >
              <span className="font-bold text-[#4285F4]">G</span>
              <span>Sign in with Google</span>
            </button>
          </form>

          <div className="mt-6 text-center text-[13px] text-white/90 space-y-2">
            <p>
              {mql5Mode === 'register' ? 'Already have an account? ' : "If you don't have an account, please "}
              <button
                type="button"
                onClick={() => setMql5Mode((m) => (m === 'login' ? 'register' : 'login'))}
                className="text-[#F5B727] font-medium underline"
              >
                {mql5Mode === 'register' ? 'sign in' : 'register'}
              </button>
            </p>
            <p className="text-[12px] text-white/80">
              Visit <span className="text-[#F5B727]">mql5.com</span> to access all community services.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000]">
      {/* Exact Screenshot 222320 Header */}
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
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search messages..."
              autoFocus
              className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none px-2"
            />
          ) : (
            <h1 className="text-[19px] font-medium text-slate-900 dark:text-white px-2">
              Messages
            </h1>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setCopiedMqid(false);
              setMqidOpen(true);
            }}
            className="min-h-[44px] px-2 flex items-center justify-center"
            aria-label="MetaQuotes ID"
          >
            <span className="px-1.5 py-0.5 border border-slate-500 dark:border-slate-400 rounded text-[10px] font-bold tracking-tight text-slate-700 dark:text-slate-200">
              MQID
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setSearchQuery('');
            }}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 dark:text-white"
            aria-label="Search messages"
          >
            {searchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="flex-1 overflow-y-auto flex flex-col">
        {!authorizedLogin && filteredNotifs.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center px-6 pb-8 text-center">
            <div className="w-20 h-20 rounded-full bg-slate-200 dark:bg-[#3A3E47] flex items-center justify-center text-slate-500 dark:text-black mb-3">
              <MessageCircle className="w-11 h-11 fill-current" />
            </div>
            <p className="text-[13px] text-slate-500 dark:text-[#8E9299]">No messages</p>
          </div>
        ) : !authorizedLogin ? (
          <div className="flex-1 flex flex-col items-center justify-center px-6 pb-8 text-center">
            <div className="w-20 h-20 rounded-full bg-slate-200 dark:bg-[#3A3E47] flex items-center justify-center text-slate-500 dark:text-black mb-3">
              <MessageCircle className="w-11 h-11 fill-current" />
            </div>
            <p className="text-[13px] text-slate-500 dark:text-[#8E9299]">No messages</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/10">
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#13161B] flex items-center justify-between text-xs">
              <span className="text-[#2196F3] font-semibold">MQL5: @{authorizedLogin}</span>
              <button
                type="button"
                onClick={() => void updatePreferences({ mql5Login: null })}
                className="text-slate-400 hover:text-white"
              >
                Sign out
              </button>
            </div>
            {filteredNotifs.map((n) => (
              <div
                key={n.id}
                onClick={async () => {
                  if (!n.isRead) {
                    await apiFetch(`/api/trading/notifications/${n.id}/read`, { method: 'POST' });
                    await refreshTradingState();
                  }
                }}
                className="px-4 py-3 flex items-start gap-3 cursor-pointer hover:bg-white/5"
              >
                <div className="w-9 h-9 rounded-full bg-[#2196F3]/15 text-[#2196F3] flex items-center justify-center shrink-0 mt-0.5">
                  <Bell className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold text-slate-900 dark:text-white truncate">
                      {n.title}
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {new Date(n.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-[13px] text-slate-500 dark:text-[#9CA3AF] mt-0.5">{n.body}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom REGISTER | SIGN IN bar (exact screenshot 222320) */}
      {!authorizedLogin && (
        <div className="px-3 py-2.5 bg-white dark:bg-[#000000] flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setMql5Mode('register');
              setMql5AuthOpen(true);
            }}
            className="flex-1 h-11 rounded-full bg-[#2196F3] hover:bg-[#1E88E5] text-white text-[13px] font-bold tracking-wide uppercase"
          >
            REGISTER
          </button>
          <button
            type="button"
            onClick={() => {
              setMql5Mode('login');
              setMql5AuthOpen(true);
            }}
            className="px-5 h-11 rounded-full bg-slate-100 dark:bg-[#1C2026] text-[#2196F3] text-[13px] font-semibold tracking-wide uppercase"
          >
            SIGN IN
          </button>
        </div>
      )}

      {/* MetaQuotes ID Modal (exact screenshot 222328) */}
      {mqidOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6"
          onClick={() => setMqidOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#252930] rounded-2xl p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-[20px] font-normal text-slate-900 dark:text-white">
              MetaQuotes ID
            </h2>
            <p className="text-[14px] text-slate-700 dark:text-[#E5E7EB]">
              My ID: <span className="font-mono-num font-medium">{metaquotesId}</span>
            </p>
            <p className="text-[14px] text-slate-600 dark:text-[#D1D5DB] leading-relaxed">
              Use this ID to send messages to this device via notify service.
            </p>
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(metaquotesId);
                  setCopiedMqid(true);
                }}
                className="px-2 py-1.5 text-[14px] font-medium text-[#2196F3] flex items-center gap-1"
              >
                {copiedMqid ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Copied</span>
                  </>
                ) : (
                  'Copy'
                )}
              </button>
              <button
                type="button"
                onClick={() => setMqidOpen(false)}
                className="px-3 py-1.5 text-[14px] font-medium text-[#2196F3]"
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
