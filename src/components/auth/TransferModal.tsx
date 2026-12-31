import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, CheckCircle2, AlertCircle, RefreshCw, X } from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import type { TransferContextClient, TransferEndpointClient } from '../../types/mt5';

interface TransferModalProps {
  accountId: string;
  onClose: () => void;
}

function generateIdempotencyKey(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `mt5tx_${rand}`;
}

export const TransferModal: React.FC<TransferModalProps> = ({ accountId, onClose }) => {
  const { apiFetch, refreshAccounts, refreshTradingState } = useTerminal();

  const [ctx, setCtx] = useState<TransferContextClient | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [sourceId, setSourceId] = useState<string>('');
  const [destId, setDestId] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const submitLockRef = useRef(false);
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());

  const loadContext = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(
        `/api/trading/transfers/context?accountId=${encodeURIComponent(accountId)}`
      );
      const data = (await res.json()) as TransferContextClient & { error?: string };
      if (!res.ok) {
        setFeedback({ kind: 'error', text: data.error || 'Failed to load transfer accounts.' });
        return;
      }
      setCtx(data);
      const wallet = data.endpoints.find((e) => e.kind === 'wallet');
      const cfd =
        data.endpoints.find((e) => e.kind === 'cfd' && e.id === accountId) ??
        data.endpoints.find((e) => e.kind === 'cfd');
      setSourceId((prev) => {
        if (prev && data.endpoints.some((e) => e.id === prev)) return prev;
        return wallet?.id ?? cfd?.id ?? '';
      });
      setDestId((prev) => {
        if (prev && data.endpoints.some((e) => e.id === prev)) return prev;
        return cfd?.id ?? wallet?.id ?? '';
      });
    } catch {
      setFeedback({ kind: 'error', text: 'Network error while loading transfer context.' });
    } finally {
      setLoading(false);
    }
  }, [apiFetch, accountId]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  const sourceEndpoint: TransferEndpointClient | undefined = useMemo(
    () => ctx?.endpoints.find((e) => e.id === sourceId),
    [ctx, sourceId]
  );
  const destEndpoint: TransferEndpointClient | undefined = useMemo(
    () => ctx?.endpoints.find((e) => e.id === destId),
    [ctx, destId]
  );

  const currency = sourceEndpoint?.currency || destEndpoint?.currency || ctx?.account?.currency || 'USD';
  const availableSource =
    typeof sourceEndpoint?.availableBalance === 'number' &&
    Number.isFinite(sourceEndpoint.availableBalance)
      ? Math.max(0, sourceEndpoint.availableBalance)
      : null;

  // Reset idempotency key when user changes transfer intent
  useEffect(() => {
    idempotencyKeyRef.current = generateIdempotencyKey();
  }, [sourceId, destId, amountInput, currency]);

  const handleSwap = () => {
    setSourceId(destId);
    setDestId(sourceId);
    setAmountInput('');
    setFeedback(null);
  };

  const handlePercentage = (pct: number) => {
    if (availableSource === null || availableSource <= 0) return;
    const computed = Math.floor(availableSource * pct * 100) / 100;
    setAmountInput(computed > 0 ? computed.toFixed(2) : '');
    setFeedback(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting) return;
    setFeedback(null);

    if (!sourceEndpoint || !destEndpoint) {
      setFeedback({ kind: 'error', text: 'Select both source and destination accounts.' });
      return;
    }
    if (sourceEndpoint.id === destEndpoint.id) {
      setFeedback({ kind: 'error', text: 'Source and destination accounts must be different.' });
      return;
    }
    if (sourceEndpoint.accountEnv !== destEndpoint.accountEnv) {
      setFeedback({
        kind: 'error',
        text: 'Cross-environment transfers between Real and Demo accounts are blocked.',
      });
      return;
    }
    if (sourceEndpoint.currency.toUpperCase() !== destEndpoint.currency.toUpperCase()) {
      setFeedback({
        kind: 'error',
        text: `Currency mismatch: ${sourceEndpoint.currency} to ${destEndpoint.currency} is not supported.`,
      });
      return;
    }

    const numericAmount = Number(amountInput);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFeedback({ kind: 'error', text: 'Enter a valid transfer amount greater than 0.00.' });
      return;
    }
    if (availableSource !== null && numericAmount > availableSource + 1e-6) {
      setFeedback({
        kind: 'error',
        text: `Amount exceeds available balance (${availableSource.toFixed(2)} ${currency}).`,
      });
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const idemKey = idempotencyKeyRef.current;
      const direction = sourceEndpoint.kind === 'wallet' ? 'allocation_in' : 'withdrawal_out';
      const res = await apiFetch('/api/trading/transfers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify({
          direction,
          sourceAccountId: sourceEndpoint.id,
          destinationAccountId: destEndpoint.id,
          amount: Number(numericAmount.toFixed(2)),
          currency: currency.toUpperCase(),
          idempotencyKey: idemKey,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          kind: 'error',
          text: data.error || 'Transfer was not confirmed by DERIV SVG LLC. No balance was changed.',
        });
        return;
      }

      setFeedback({
        kind: 'success',
        text: data.message || `Transfer of ${numericAmount.toFixed(2)} ${currency} confirmed.`,
      });
      setAmountInput('');
      idempotencyKeyRef.current = generateIdempotencyKey();
      await Promise.all([refreshAccounts(), refreshTradingState(), loadContext()]);
    } catch {
      setFeedback({
        kind: 'error',
        text: 'Transfer request could not be completed. Verify connection before retrying.',
      });
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#1C1F26] text-white rounded-2xl border border-white/10 p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[17px] font-semibold">Transfer Funds</h2>
            <p className="text-[12px] text-[#2196F3] font-medium">DERIV SVG LLC</p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void loadContext()}
              disabled={loading || submitting}
              className="p-2 text-[#8E9299] hover:text-white disabled:opacity-40"
              aria-label="Refresh Balances"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[#8E9299] hover:text-white"
              aria-label="Close Transfer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {loading && !ctx ? (
          <div className="py-8 text-center text-sm text-[#8E9299]">
            Synchronizing account references...
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {ctx?.syncError && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[12px] text-amber-300">
                {ctx.syncError}
              </div>
            )}

            {ctx && ctx.missingRefs.length > 0 && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3 py-2 text-[12px] text-red-300">
                Missing required account reference ({ctx.missingRefs.join(', ')}). Sync your
                account before transferring.
              </div>
            )}

            {/* Source */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[12px] text-[#8E9299]">
                <span>From</span>
                <span className="font-mono-num">
                  Available:{' '}
                  {availableSource !== null
                    ? `${availableSource.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })} ${currency}`
                    : 'Sync required'}
                </span>
              </div>
              <select
                value={sourceId}
                onChange={(e) => {
                  const next = e.target.value;
                  setSourceId(next);
                  if (next === destId && ctx) {
                    const alt = ctx.endpoints.find((ep) => ep.id !== next);
                    if (alt) setDestId(alt.id);
                  }
                }}
                disabled={submitting}
                className="w-full bg-[#12151B] border border-white/15 rounded-xl px-3 py-2.5 text-[13px] text-white focus:outline-none focus:border-[#2196F3]"
              >
                {ctx?.endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.label} ({ep.currency})
                  </option>
                ))}
              </select>
            </div>

            {/* Swap Button */}
            <div className="flex justify-center -my-1">
              <button
                type="button"
                onClick={handleSwap}
                disabled={submitting || !ctx || ctx.endpoints.length < 2}
                className="p-2 rounded-full bg-[#12151B] border border-white/15 text-[#2196F3] hover:bg-white/10 disabled:opacity-40"
                aria-label="Swap Source and Destination"
              >
                <ArrowDownUp className="w-4 h-4" />
              </button>
            </div>

            {/* Destination */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[12px] text-[#8E9299]">
                <span>To</span>
                <span className="font-mono-num">
                  {destEndpoint?.accountNumber ? `#${destEndpoint.accountNumber}` : ''}
                </span>
              </div>
              <select
                value={destId}
                onChange={(e) => {
                  const next = e.target.value;
                  setDestId(next);
                  if (next === sourceId && ctx) {
                    const alt = ctx.endpoints.find((ep) => ep.id !== next);
                    if (alt) setSourceId(alt.id);
                  }
                }}
                disabled={submitting}
                className="w-full bg-[#12151B] border border-white/15 rounded-xl px-3 py-2.5 text-[13px] text-white focus:outline-none focus:border-[#2196F3]"
              >
                {ctx?.endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.label} ({ep.currency})
                  </option>
                ))}
              </select>
            </div>

            {/* Amount */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[12px] text-[#8E9299]">
                <span>Amount</span>
                <span>{currency}</span>
              </div>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="0.00"
                disabled={submitting}
                className="w-full bg-[#12151B] border border-white/15 rounded-xl px-3 py-2.5 text-[16px] font-mono-num text-white focus:outline-none focus:border-[#2196F3]"
              />
              <div className="grid grid-cols-4 gap-2">
                {[0.25, 0.5, 0.75, 1].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    disabled={submitting || availableSource === null || availableSource <= 0}
                    onClick={() => handlePercentage(pct)}
                    className="py-1.5 rounded-lg bg-[#12151B] border border-white/10 text-[12px] font-medium text-[#D1D5DB] hover:border-[#2196F3] hover:text-[#2196F3] disabled:opacity-40"
                  >
                    {Math.round(pct * 100)}%
                  </button>
                ))}
              </div>
            </div>

            {feedback && (
              <div
                className={`rounded-xl px-3 py-2.5 text-[12px] flex items-start gap-2 ${
                  feedback.kind === 'success'
                    ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
                    : 'bg-red-500/15 border border-red-500/30 text-red-300'
                }`}
              >
                {feedback.kind === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || loading || !ctx?.configured || (ctx?.missingRefs.length ?? 0) > 0}
              className="w-full py-3 rounded-xl bg-[#2196F3] hover:bg-[#1E88E5] text-white text-[14px] font-semibold disabled:opacity-40 transition-colors"
            >
              {submitting ? 'Confirming with DERIV SVG LLC...' : 'Transfer'}
            </button>

            {/* Recent Transfer History */}
            {ctx && ctx.transfers.length > 0 && (
              <div className="pt-2 border-t border-white/10 space-y-2">
                <div className="text-[11px] uppercase tracking-wider text-[#8E9299]">
                  Recent Transfers
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {ctx.transfers.slice(0, 10).map((tx) => (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between text-[12px] bg-[#12151B] rounded-lg px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-white truncate">
                          {tx.direction === 'allocation_in' ? 'Wallet → CFD' : 'CFD → Wallet'}
                        </div>
                        <div className="text-[10px] text-[#8E9299]">
                          {new Date(tx.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <div className="text-right font-mono-num shrink-0">
                        <div
                          className={
                            tx.status === 'completed'
                              ? tx.direction === 'allocation_in'
                                ? 'text-emerald-400'
                                : 'text-[#2196F3]'
                              : 'text-red-400'
                          }
                        >
                          {tx.direction === 'allocation_in' ? '+' : '-'}
                          {tx.amount.toFixed(2)} {tx.currency}
                        </div>
                        <div className="text-[10px] text-[#8E9299] uppercase">{tx.status}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
