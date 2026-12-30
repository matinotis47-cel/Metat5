import React, { useEffect, useState } from 'react';
import { Lock, Mail, User, ShieldAlert, X, KeyRound, Eye, EyeOff } from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';

export const AdminLoginModal: React.FC = () => {
  const { adminLoginOpen, setAdminLoginOpen, setAdminSession, setAdminDashboardOpen } =
    useTerminal();

  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  const [showEmailOptions, setShowEmailOptions] = useState(false);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!adminLoginOpen) return;
    setError(null);
    setPassword('');
    setShowEmailOptions(false);
    setShowPassword(false);
    fetch('/api/admin/auth/status')
      .then((r) => r.json())
      .then((data) => {
        setSetupRequired(Boolean(data.setupRequired));
      })
      .catch(() => {
        setSetupRequired(false);
      });
  }, [adminLoginOpen]);

  if (!adminLoginOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = setupRequired ? '/api/admin/auth/setup' : '/api/admin/auth/login';
      const body = setupRequired
        ? {
            password,
            ...(showEmailOptions && email.trim() ? { email: email.trim() } : {}),
            ...(showEmailOptions && fullName.trim() ? { fullName: fullName.trim() } : {}),
          }
        : {
            password,
            ...(showEmailOptions && email.trim() ? { email: email.trim() } : {}),
          };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Administrator authentication failed.');
        if (String(data.error || '').toLowerCase().includes('email')) {
          setShowEmailOptions(true);
        }
        return;
      }
      setAdminSession(data.token, data.admin);
      setAdminLoginOpen(false);
      setAdminDashboardOpen(true);
    } catch {
      setError('Failed to reach administrator authentication service.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#161B22] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="bg-slate-900 px-5 py-4 flex items-center justify-between text-white">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-[#1E88E5]" />
            <div>
              <h2 className="text-sm font-bold">
                {setupRequired ? 'Set Administrator Password' : 'Administrator Access'}
              </h2>
              <p className="text-[11px] text-slate-400">
                Server-verified privileged session
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAdminLoginOpen(false)}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {setupRequired && (
            <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-200">
              No administrator password has been set yet. Create your super administrator password
              below (minimum 10 characters) to lock and protect the console.
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Administrator Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoFocus
                minLength={setupRequired ? 10 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={setupRequired ? 'Minimum 10 characters' : 'Enter administrator password'}
                className="w-full h-11 pl-9 pr-10 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {showEmailOptions && (
            <div className="space-y-3 pt-1">
              {setupRequired && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Administrator Full Name (optional)
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Platform Administrator"
                      className="w-full h-11 pl-9 pr-3 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Administrator Email (optional)
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@terminal.local"
                    className="w-full h-11 pl-9 pr-3 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowEmailOptions((v) => !v)}
              className="text-[11px] font-medium text-[#1E88E5] hover:underline"
            >
              {showEmailOptions
                ? 'Hide email options'
                : setupRequired
                  ? 'Set custom admin email & name'
                  : 'Specify administrator email'}
            </button>
          </div>

          <button
            type="submit"
            disabled={loading || setupRequired === null}
            className="w-full h-11 bg-slate-900 hover:bg-slate-800 dark:bg-[#1E88E5] dark:hover:bg-[#1976D2] disabled:opacity-60 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2"
          >
            <KeyRound className="w-4 h-4" />
            <span>
              {loading
                ? 'Verifying...'
                : setupRequired
                  ? 'Save Password & Open Admin Panel'
                  : 'Unlock Admin Panel'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
};
