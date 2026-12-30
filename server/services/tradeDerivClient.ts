import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { safeEqualStrings, validateExternalHttpsUrl } from './oauthHelpers.ts';

const S2S_MAX_CLOCK_SKEW_SECONDS = 300;
const seenS2SNonces = new Map<string, number>();

function pruneExpiredNonces(nowMs: number): void {
  if (seenS2SNonces.size < 200) return;
  for (const [nonce, expMs] of seenS2SNonces.entries()) {
    if (expMs <= nowMs) seenS2SNonces.delete(nonce);
  }
}

export interface TradeDerivS2SConfig {
  configured: boolean;
  baseUrl: string | null;
  secretConfigured: boolean;
  keyId: string;
  balancePath: string;
  settlePath: string;
  withdrawVerifyPath: string;
}

/**
 * Reads explicit server-to-server configuration for TRADE DERIV.
 * Never invents production endpoints or hardcodes secrets.
 */
export function getTradeDerivS2SConfig(): TradeDerivS2SConfig {
  const baseUrl = validateExternalHttpsUrl(process.env.TRADE_DERIV_API_BASE_URL);
  const secret = process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
  const secretConfigured = secret.length >= 16;
  const keyId = process.env.TRADE_DERIV_S2S_KEY_ID?.trim() || 'metat5-primary';
  const balancePath = (process.env.TRADE_DERIV_WALLET_BALANCE_PATH?.trim() || '/api/internal/cfd/accounts/{externalUserId}').replace(/\/{2,}/g, '/');
  const settlePath = (process.env.TRADE_DERIV_WALLET_SETTLE_PATH?.trim() || '/api/internal/cfd/settlements').replace(/\/{2,}/g, '/');
  const withdrawVerifyPath = (process.env.TRADE_DERIV_WALLET_WITHDRAW_VERIFY_PATH?.trim() || '/api/internal/cfd/withdrawals/verify').replace(/\/{2,}/g, '/');

  return {
    configured: Boolean(baseUrl && secretConfigured),
    baseUrl,
    secretConfigured,
    keyId,
    balancePath,
    settlePath,
    withdrawVerifyPath,
  };
}

export function signTradeDerivS2SPayload(params: {
  secret: string;
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  rawBody: string;
}): string {
  const canonical = `${params.timestamp}.${params.nonce}.${params.method.toUpperCase()}.${params.path}.${params.rawBody}`;
  return crypto.createHmac('sha256', params.secret).update(canonical).digest('hex');
}

export function verifyTradeDerivS2SSignature(params: {
  secret: string;
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  rawBody: string;
  providedSignature: string;
}): { valid: boolean; reason?: string } {
  const tsNum = Number(params.timestamp);
  if (!Number.isFinite(tsNum) || tsNum <= 0) {
    return { valid: false, reason: 'Invalid X-TradeDeriv-Timestamp header.' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > S2S_MAX_CLOCK_SKEW_SECONDS) {
    return { valid: false, reason: 'S2S request timestamp outside allowed replay window.' };
  }
  const cleanNonce = params.nonce.trim();
  if (cleanNonce.length < 12 || cleanNonce.length > 128) {
    return { valid: false, reason: 'Invalid X-TradeDeriv-Nonce header.' };
  }
  const nowMs = Date.now();
  pruneExpiredNonces(nowMs);
  if (seenS2SNonces.has(cleanNonce)) {
    return { valid: false, reason: 'S2S request nonce already used (replay detected).' };
  }
  const expected = signTradeDerivS2SPayload({
    secret: params.secret,
    timestamp: params.timestamp,
    nonce: cleanNonce,
    method: params.method,
    path: params.path,
    rawBody: params.rawBody,
  });
  if (!safeEqualStrings(params.providedSignature.trim().toLowerCase(), expected.toLowerCase())) {
    return { valid: false, reason: 'Invalid S2S HMAC signature.' };
  }
  seenS2SNonces.set(cleanNonce, nowMs + S2S_MAX_CLOCK_SKEW_SECONDS * 2000);
  return { valid: true };
}

/**
 * Express middleware protecting inbound server-to-server calls from TRADE DERIV backend
 * (allocations, withdrawals, reconciliation queries).
 * Fails closed (503) when TRADE_DERIV_S2S_SECRET is not configured.
 */
export function requireTradeDerivS2S(req: Request, res: Response, next: NextFunction): void {
  const secret = process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
  if (secret.length < 16) {
    res.status(503).json({
      error: 'TRADE DERIV server-to-server integration secret (TRADE_DERIV_S2S_SECRET) is not configured.',
    });
    return;
  }

  const timestamp = String(req.headers['x-tradederiv-timestamp'] || '').trim();
  const nonce = String(req.headers['x-tradederiv-nonce'] || '').trim();
  const signature = String(req.headers['x-tradederiv-signature'] || '').trim();
  if (!timestamp || !nonce || !signature) {
    res.status(401).json({
      error: 'Missing required S2S authentication headers (X-TradeDeriv-Timestamp, X-TradeDeriv-Nonce, X-TradeDeriv-Signature).',
    });
    return;
  }

  const rawBody = typeof (req as any).rawBody === 'string' ? (req as any).rawBody : '';
  const pathOnly = (req.originalUrl || req.url || '/').split('?')[0];
  const check = verifyTradeDerivS2SSignature({
    secret,
    timestamp,
    nonce,
    method: req.method,
    path: pathOnly,
    rawBody,
    providedSignature: signature,
  });

  if (!check.valid) {
    res.status(401).json({ error: check.reason || 'Unauthorized S2S request.' });
    return;
  }

  next();
}

export interface AuthoritativeCfdAccountSnapshot {
  externalUserId: string;
  currency: string;
  allocatedBalance: number;
  email?: string;
  fullName?: string;
  leverage?: number;
  updatedAt?: string;
}

class TradeDerivS2SClient {
  private buildSignedHeaders(method: string, pathOnly: string, rawBody: string): Record<string, string> {
    const cfg = getTradeDerivS2SConfig();
    const secret = process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = crypto.randomBytes(18).toString('base64url');
    const signature = signTradeDerivS2SPayload({
      secret,
      timestamp,
      nonce,
      method,
      path: pathOnly,
      rawBody,
    });
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-TradeDeriv-Key-Id': cfg.keyId,
      'X-TradeDeriv-Timestamp': timestamp,
      'X-TradeDeriv-Nonce': nonce,
      'X-TradeDeriv-Signature': signature,
    };
  }

  public isConfigured(): boolean {
    return getTradeDerivS2SConfig().configured;
  }

  /**
   * Fetches the user's authoritative CFD wallet allocation from TRADE DERIV.
   * Returns { configured: false } cleanly if TRADE_DERIV_API_BASE_URL or secret is unset.
   * Never fabricates a balance.
   */
  public async fetchAuthoritativeCfdAccount(externalUserId: string): Promise<
    | { ok: true; configured: true; snapshot: AuthoritativeCfdAccountSnapshot }
    | { ok: false; configured: boolean; error: string }
  > {
    const cfg = getTradeDerivS2SConfig();
    if (!cfg.configured || !cfg.baseUrl) {
      return {
        ok: false,
        configured: false,
        error: 'TRADE_DERIV_API_BASE_URL and TRADE_DERIV_S2S_SECRET must both be configured for live S2S sync.',
      };
    }

    const relPath = cfg.balancePath.replace('{externalUserId}', encodeURIComponent(externalUserId));
    const url = new URL(relPath, cfg.baseUrl);
    if (url.origin !== new URL(cfg.baseUrl).origin) {
      return { ok: false, configured: true, error: 'Refused cross-origin redirect path for S2S sync.' };
    }

    try {
      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: this.buildSignedHeaders('GET', url.pathname, ''),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        return {
          ok: false,
          configured: true,
          error: `TRADE DERIV wallet sync returned HTTP ${res.status}.`,
        };
      }
      const data = (await res.json()) as Partial<AuthoritativeCfdAccountSnapshot> & {
        balance?: number;
        cfdBalance?: number;
        walletBalance?: number;
      };
      const rawBal = data.allocatedBalance ?? data.cfdBalance ?? data.balance ?? data.walletBalance;
      const numericBal = Number(rawBal);
      if (!Number.isFinite(numericBal) || numericBal < 0) {
        return {
          ok: false,
          configured: true,
          error: 'TRADE DERIV response missing valid numeric CFD balance.',
        };
      }
      return {
        ok: true,
        configured: true,
        snapshot: {
          externalUserId: String(data.externalUserId ?? externalUserId),
          currency: String(data.currency ?? 'USD').toUpperCase().slice(0, 8),
          allocatedBalance: Number(numericBal.toFixed(2)),
          email: typeof data.email === 'string' ? data.email : undefined,
          fullName: typeof data.fullName === 'string' ? data.fullName : undefined,
          leverage:
            typeof data.leverage === 'number' && Number.isFinite(data.leverage)
              ? Math.max(1, Math.min(2000, Math.floor(data.leverage)))
              : undefined,
          updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
        },
      };
    } catch (err: any) {
      return {
        ok: false,
        configured: true,
        error: err?.message ? `TRADE DERIV S2S request failed: ${String(err.message).slice(0, 140)}` : 'TRADE DERIV S2S request failed.',
      };
    }
  }

  /**
   * Sends a signed trade settlement notification to TRADE DERIV for real-time reconciliation.
   */
  public async notifyTradeSettlement(payload: {
    idempotencyKey: string;
    externalUserId: string;
    accountNumber: string;
    eventType: string;
    symbol: string;
    ticketNumber: number;
    dealTicket?: number;
    amount: number;
    fee: number;
    currency: string;
    balanceAfter: number;
    occurredAt: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ ok: boolean; configured: boolean; error?: string }> {
    const cfg = getTradeDerivS2SConfig();
    if (!cfg.configured || !cfg.baseUrl) {
      return { ok: false, configured: false, error: 'TRADE DERIV S2S not configured.' };
    }
    const url = new URL(cfg.settlePath, cfg.baseUrl);
    if (url.origin !== new URL(cfg.baseUrl).origin) {
      return { ok: false, configured: true, error: 'Invalid S2S settlement path.' };
    }
    const rawBody = JSON.stringify(payload);
    try {
      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: this.buildSignedHeaders('POST', url.pathname, rawBody),
        body: rawBody,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        return { ok: false, configured: true, error: `Settlement webhook returned HTTP ${res.status}.` };
      }
      return { ok: true, configured: true };
    } catch (err: any) {
      return {
        ok: false,
        configured: true,
        error: err?.message ? String(err.message).slice(0, 140) : 'Settlement webhook failed.',
      };
    }
  }
}

export const tradeDerivClient = new TradeDerivS2SClient();
