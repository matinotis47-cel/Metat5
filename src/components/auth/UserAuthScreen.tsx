import React, { useState } from 'react';
import { Lock, Mail, User, ArrowRight, ShieldCheck } from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';

export const UserAuthScreen: React.FC = () => {
  const { loginWithToken } = useTerminal();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body = mode === 'login' ? { email, password } : { email, fullName, password };
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed');
        return;
      }
      await loginWithToken(data.token, data.user);
    } catch {
      setError('Network error while connecting to terminal server.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#000000] text-white flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#12151B] border border-white/10 rounded-2xl shadow-2xl overflow-hidden">
        {/* Authentic MT5 Dark Header */}
        <div className="bg-[#0B0D12] border-b border-white/10 px-6 py-7 flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-[#2196F3]/15 border border-[#2196F3]/30 flex items-center justify-center shrink-0">
            <svg viewBox="0 0 64 64" className="w-9 h-9">
              <circle cx="32" cy="18" r="10" fill="#43A047" />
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
          <div>
            <h1 className="text-xl font-bold tracking-tight">
              MetaTrader <span className="text-[#F5B727]">5</span>
            </h1>
            <p className="text-xs text-[#9CA3AF] mt-0.5">Mobile Trading Terminal</p>
          </div>
        </div>

        <div className="p-6">
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#1B1F27] rounded-xl mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`min-h-[40px] text-sm font-medium rounded-lg transition-colors ${
                mode === 'login' ? 'bg-[#2196F3] text-white' : 'text-[#9CA3AF]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`min-h-[40px] text-sm font-medium rounded-lg transition-colors ${
                mode === 'register' ? 'bg-[#2196F3] text-white' : 'text-[#9CA3AF]'
              }`}
            >
              Create Profile
            </button>
          </div>

          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-red-950/60 border border-red-900 text-xs text-red-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Trader Name"
                    className="w-full h-11 pl-9 pr-3 text-sm bg-[#000000] border border-white/15 rounded-xl text-white focus:outline-none focus:border-[#2196F3]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="trader@domain.com"
                  className="w-full h-11 pl-9 pr-3 text-sm bg-[#000000] border border-white/15 rounded-xl text-white focus:outline-none focus:border-[#2196F3]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter password'}
                  className="w-full h-11 pl-9 pr-3 text-sm bg-[#000000] border border-white/15 rounded-xl text-white focus:outline-none focus:border-[#2196F3]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 bg-[#2196F3] hover:bg-[#1E88E5] disabled:opacity-60 text-white text-sm font-semibold rounded-full flex items-center justify-center gap-2 transition-colors"
            >
              <span>
                {loading
                  ? 'Authenticating...'
                  : mode === 'login'
                    ? 'Sign In to Terminal'
                    : 'Register & Continue'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-white/10 flex items-center justify-center gap-2 text-xs text-[#8E9299]">
            <ShieldCheck className="w-4 h-4 text-[#2196F3]" />
            <span>Encrypted Session · Multi-Broker Connectivity</span>
          </div>
        </div>
      </div>
    </div>
  );
};
