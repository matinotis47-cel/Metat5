import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { resolveSsoConfig } from './configValidation.ts';
import { runtimeMetrics } from './metrics.ts';
import { safeEqualStrings, validateExternalHttpsUrl } from './oauthHelpers.ts';

const S2S_MAX_CLOCK_SKEW_SECONDS = 300;
const seenS2SNonces = new Map<string, number>();

function pruneExpiredNonces(nowMs: number): void {
  if (seenS2SNonces.size < 200) return;
  for (const [nonce, expMs] of seenS2SNonces.entries()) {
    if (expMs <= nowMs) seenS2SNonces.delete(nonce);
  }
}

export interface CanonicalTradeDerivPaths {
  ssoLaunch: string;
  ssoRedeem: string;
  internalAccount: string;
  internalPositions: string;
  internalOrders: string;
  internalLedger: string;
  internalPositionOpen: string;
  internalPositionModify: string;
  internalPositionClose: string;
  internalOrderCancel: string;
  internalReconcile: string;
  internalFundsTransfer: string;
}

export const CANONICAL_TRADE_DERIV_PATHS: CanonicalTradeDerivPaths = {
  ssoLaunch: '/api/metat5/sso/launch',
  ssoRedeem: '/api/metat5/sso/redeem',
  internalAccount: '/api/metat5/internal/account',
  internalPositions: '/api/metat5/internal/positions',
  internalOrders: '/api/metat5/internal/orders',
  internalLedger: '/api/metat5/internal/ledger',
  internalPositionOpen: '/api/metat5/internal/positions/open',
  internalPositionModify: '/api/metat5/internal/positions/{positionUid}/modify',
  internalPositionClose: '/api/metat5/internal/positions/{positionUid}/close',
  internalOrderCancel: '/api/metat5/internal/orders/{orderUid}/cancel',
  internalReconcile: '/api/metat5/internal/reconcile',
  internalFundsTransfer: '/api/metat5/internal/funds/transfer',
};

export type TradeDerivExecutionMode = 'broker_authoritative' | 'local_internal';

export interface TradeDerivS2SConfig {
  configured: boolean;
  baseUrl: string | null;
  secretConfigured: boolean;
  keyId: string;
  authLoginPath: string | null;
  directLoginConfigured: boolean;
  eventsPath: string | null;
  executionMode: TradeDerivExecutionMode;
  balancePath: string;
  settlePath: string;
  withdrawVerifyPath: string;
  orderCancelPath: string;
  paths: CanonicalTradeDerivPaths;
}

function normalizePath(raw: string | undefined, fallback: string): string {
  const val = (raw?.trim() || fallback).replace(/\/{2,}/g, '/');
  return val.startsWith('/') ? val : `/${val}`;
}

function normalizeOptionalPath(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.includes('://') || trimmed.startsWith('//') || /\s/.test(trimmed)) return null;
  const val = trimmed.replace(/\/{2,}/g, '/');
  return val.startsWith('/') ? val : `/${val}`;
}

/**
 * Reads explicit server-to-server configuration for TRADE DERIV.
 * Defaults to the canonical TRADE DERIV `/api/metat5/*` contract paths.
 * Never hardcodes secrets or fabricates balances.
 */
export function getTradeDerivS2SConfig(): TradeDerivS2SConfig {
  const baseUrl = validateExternalHttpsUrl(process.env.TRADE_DERIV_API_BASE_URL);
  const secret = process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
  const secretConfigured = secret.length >= 16;
  const keyId = process.env.TRADE_DERIV_S2S_KEY_ID?.trim() || 'metat5-primary';

  const balancePath = normalizePath(
    process.env.TRADE_DERIV_WALLET_BALANCE_PATH,
    CANONICAL_TRADE_DERIV_PATHS.internalAccount
  );
  const settlePath = normalizePath(
    process.env.TRADE_DERIV_WALLET_SETTLE_PATH,
    CANONICAL_TRADE_DERIV_PATHS.internalReconcile
  );
  const withdrawVerifyPath = normalizePath(
    process.env.TRADE_DERIV_WALLET_WITHDRAW_VERIFY_PATH,
    CANONICAL_TRADE_DERIV_PATHS.internalFundsTransfer
  );

  const orderCancelPath = normalizePath(
    process.env.TRADE_DERIV_ORDER_CANCEL_PATH,
    CANONICAL_TRADE_DERIV_PATHS.internalOrderCancel
  );
  const authLoginPath = normalizeOptionalPath(process.env.TRADE_DERIV_AUTH_LOGIN_PATH);
  const eventsPath = normalizeOptionalPath(process.env.TRADE_DERIV_EVENTS_PATH);
  const executionMode: TradeDerivExecutionMode =
    process.env.TRADE_DERIV_EXECUTION_MODE?.trim().toLowerCase() === 'local_internal' &&
    process.env.NODE_ENV !== 'production'
      ? 'local_internal'
      : 'broker_authoritative';

  return {
    configured: Boolean(baseUrl && secretConfigured),
    baseUrl,
    secretConfigured,
    keyId,
    authLoginPath,
    directLoginConfigured: Boolean(baseUrl && secretConfigured && authLoginPath),
    eventsPath,
    executionMode,
    balancePath,
    settlePath,
    withdrawVerifyPath,
    orderCancelPath,
    paths: CANONICAL_TRADE_DERIV_PATHS,
  };
}

/**
 * Canonical HMAC-SHA256 signing formula:
 * hex(HMAC_SHA256(secret, `${timestamp}.${nonce}.${METHOD}.${path}.${rawBody}`))
 */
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
 * Express middleware protecting inbound server-to-server calls from TRADE DERIV backend.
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
      error:
        'Missing required S2S authentication headers (X-TradeDeriv-Timestamp, X-TradeDeriv-Nonce, X-TradeDeriv-Signature).',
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
  cfdAccountId?: string;
  currency: string;
  allocatedBalance: number;
  availableBalance?: number;
  reservedMargin?: number;
  usedMargin?: number;
  freeMargin?: number;
  equity?: number;
  floatingPnl?: number;
  realizedPnl?: number;
  email?: string;
  fullName?: string;
  leverage?: number;
  updatedAt?: string;
}

export interface RedeemedSsoCodeResult {
  ok: true;
  externalUserId: string;
  email: string;
  fullName: string;
  currency?: string;
  leverage?: number;
  cfdAccountId?: string;
  issuer: string | null;
  audience: string | null;
  expiresAt: string;
  stateEcho?: string | null;
}

type S2SResult<T> =
  | { ok: true; configured: true; status: number; data: T }
  | { ok: false; configured: boolean; status: number; error: string };

const CIRCUIT_FAILURE_THRESHOLD = 5;
const CIRCUIT_OPEN_COOLDOWN_MS = 30_000;

export type CircuitBreakerState = 'closed' | 'open' | 'half_open';

class TradeDerivS2SClient {
  private circuitState: CircuitBreakerState = 'closed';
  private consecutiveFailures = 0;
  private circuitOpenedAt = 0;
  private lastUpstreamError: string | null = null;

  public getCircuitState(): {
    state: CircuitBreakerState;
    consecutiveFailures: number;
    openUntil: string | null;
    lastError: string | null;
  } {
    const now = Date.now();
    if (this.circuitState === 'open' && now - this.circuitOpenedAt >= CIRCUIT_OPEN_COOLDOWN_MS) {
      return {
        state: 'half_open',
        consecutiveFailures: this.consecutiveFailures,
        openUntil: null,
        lastError: this.lastUpstreamError,
      };
    }
    return {
      state: this.circuitState,
      consecutiveFailures: this.consecutiveFailures,
      openUntil:
        this.circuitState === 'open'
          ? new Date(this.circuitOpenedAt + CIRCUIT_OPEN_COOLDOWN_MS).toISOString()
          : null,
      lastError: this.lastUpstreamError,
    };
  }

  public resetCircuitBreaker(): void {
    this.circuitState = 'closed';
    this.consecutiveFailures = 0;
    this.circuitOpenedAt = 0;
    this.lastUpstreamError = null;
  }

  private recordUpstreamSuccess(): void {
    this.circuitState = 'closed';
    this.consecutiveFailures = 0;
    this.circuitOpenedAt = 0;
    this.lastUpstreamError = null;
  }

  private recordUpstreamFailure(status: number, reason: string): void {
    // Only trip circuit on connectivity/5xx outages, not customer 4xx validation/auth errors
    if (status > 0 && status < 500) return;
    this.consecutiveFailures += 1;
    this.lastUpstreamError = reason.slice(0, 160);
    if (this.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
      this.circuitState = 'open';
      this.circuitOpenedAt = Date.now();
    }
  }

  private computeJitteredDelayMs(attempt: number): number {
    const base = Math.min(2000, 200 * 2 ** attempt);
    const jitter = Math.floor(Math.random() * Math.max(50, Math.round(base * 0.35)));
    return base + jitter;
  }

  private buildSignedHeaders(
    method: string,
    pathOnly: string,
    rawBody: string,
    opts?: { secretOverride?: string; idempotencyKey?: string }
  ): Record<string, string> {
    const cfg = getTradeDerivS2SConfig();
    const secret = opts?.secretOverride?.trim() || process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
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
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-TradeDeriv-Key-Id': cfg.keyId,
      'X-TradeDeriv-Timestamp': timestamp,
      'X-TradeDeriv-Nonce': nonce,
      'X-TradeDeriv-Signature': signature,
    };
    if (opts?.idempotencyKey) {
      headers['X-Idempotency-Key'] = opts.idempotencyKey;
    }
    return headers;
  }

  public isConfigured(): boolean {
    return getTradeDerivS2SConfig().configured;
  }

  public isDirectLoginConfigured(): boolean {
    return getTradeDerivS2SConfig().directLoginConfigured;
  }

  public isBrokerAuthoritativeExecutionEnabled(): boolean {
    const cfg = getTradeDerivS2SConfig();
    return cfg.configured && cfg.executionMode === 'broker_authoritative';
  }

  public isSsoRedeemConfigured(): boolean {
    const baseUrl = validateExternalHttpsUrl(process.env.TRADE_DERIV_API_BASE_URL);
    const sso = resolveSsoConfig();
    const s2sSecret = process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
    return Boolean(baseUrl && (sso.sharedSecretConfigured || s2sSecret.length >= 16));
  }

  /**
   * Federates direct customer email/password verification to TRADE DERIV's authoritative auth endpoint.
   * Requires explicit TRADE_DERIV_AUTH_LOGIN_PATH (never fabricates an unverified endpoint path).
   * Never logs, persists, or returns plaintext passwords.
   */
  public async verifyCustomerCredentials(params: {
    email: string;
    password: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<
    | {
        ok: true;
        externalUserId: string;
        email: string;
        fullName: string;
        currency?: string;
        leverage?: number;
        cfdAccountId?: string;
        status?: string;
      }
    | { ok: false; configured: boolean; status: number; error: string }
  > {
    const cfg = getTradeDerivS2SConfig();
    if (!cfg.configured || !cfg.authLoginPath) {
      return {
        ok: false,
        configured: false,
        status: 503,
        error:
          'Direct TRADE DERIV credential login endpoint (TRADE_DERIV_AUTH_LOGIN_PATH) is not configured.',
      };
    }

    const result = await this.request<Record<string, any>>({
      method: 'POST',
      path: cfg.authLoginPath,
      body: {
        email: params.email.trim().toLowerCase(),
        password: params.password,
        ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
        ...(params.userAgent ? { userAgent: params.userAgent.slice(0, 240) } : {}),
      },
    });

    if (!result.ok) {
      return {
        ok: false,
        configured: result.configured,
        status: result.status === 500 ? 502 : result.status,
        error:
          result.status === 401
            ? 'Invalid TRADE DERIV email or password.'
            : result.status === 403
              ? result.error || 'TRADE DERIV account is disabled or suspended.'
              : result.error,
      };
    }

    const d = result.data;
    const userObj = d.user && typeof d.user === 'object' ? d.user : d;
    const externalUserId = String(
      userObj.externalUserId ??
        userObj.external_user_id ??
        userObj.userId ??
        userObj.user_id ??
        userObj.sub ??
        userObj.id ??
        ''
    ).trim();
    const email = String(userObj.email ?? d.email ?? params.email).trim().toLowerCase();
    const status = typeof userObj.status === 'string' ? userObj.status.trim().toLowerCase() : 'active';
    if (!externalUserId || !email) {
      return {
        ok: false,
        configured: true,
        status: 502,
        error: 'TRADE DERIV authentication response missing required user identifier or email.',
      };
    }
    if (status !== 'active' && status !== 'enabled' && status !== 'verified') {
      return {
        ok: false,
        configured: true,
        status: 403,
        error: `TRADE DERIV account is ${status}. Contact support.`,
      };
    }

    const fullName =
      String(userObj.fullName ?? userObj.full_name ?? userObj.name ?? '').trim() ||
      email.split('@')[0] ||
      'TRADE DERIV Trader';
    const rawLeverage = Number(d.leverage ?? userObj.leverage);
    const currencyRaw = d.currency ?? userObj.currency;

    return {
      ok: true,
      externalUserId,
      email,
      fullName,
      currency: typeof currencyRaw === 'string' ? currencyRaw.trim().toUpperCase().slice(0, 8) : undefined,
      leverage:
        Number.isFinite(rawLeverage) && rawLeverage > 0
          ? Math.min(2000, Math.floor(rawLeverage))
          : undefined,
      cfdAccountId:
        typeof (d.cfdAccountId ?? d.cfd_account_id ?? d.accountId) === 'string'
          ? String(d.cfdAccountId ?? d.cfd_account_id ?? d.accountId).trim()
          : undefined,
      status,
    };
  }

  private async request<T>(params: {
    method: 'GET' | 'POST';
    path: string;
    query?: Record<string, string | number | undefined>;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
    secretOverride?: string;
    requireSsoSecret?: boolean;
  }): Promise<S2SResult<T>> {
    const cfg = getTradeDerivS2SConfig();
    const effectiveSecret =
      params.secretOverride?.trim() || process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
    if (!cfg.baseUrl || effectiveSecret.length < 16) {
      return {
        ok: false,
        configured: false,
        status: 503,
        error: params.requireSsoSecret
          ? 'TRADE_DERIV_API_BASE_URL and METAT5_SSO_SHARED_SECRET (or TRADE_DERIV_S2S_SECRET) must be configured.'
          : 'TRADE_DERIV_API_BASE_URL and TRADE_DERIV_S2S_SECRET must both be configured for live S2S sync.',
      };
    }

    const url = new URL(params.path, cfg.baseUrl);
    if (url.origin !== new URL(cfg.baseUrl).origin) {
      return {
        ok: false,
        configured: true,
        status: 400,
        error: 'Refused cross-origin redirect path for TRADE DERIV S2S call.',
      };
    }
    if (params.query) {
      for (const [key, val] of Object.entries(params.query)) {
        if (val !== undefined && String(val).trim() !== '') {
          url.searchParams.set(key, String(val));
        }
      }
    }

    const isSafeToRetry = params.method === 'GET' || Boolean(params.idempotencyKey);
    const maxAttempts = isSafeToRetry ? 2 : 1;

    // Fail fast while circuit breaker is open so unavailable broker endpoints cannot stall Render workers
    const cb = this.getCircuitState();
    if (cb.state === 'open') {
      return {
        ok: false,
        configured: true,
        status: 503,
        error: `TRADE DERIV circuit breaker open until ${cb.openUntil}. Retry shortly.`,
      };
    }

    const rawBody = params.body === undefined ? '' : JSON.stringify(params.body);
    let lastError = 'TRADE DERIV S2S request failed.';
    let lastStatus = 502;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const res = await fetch(url.toString(), {
          method: params.method,
          headers: this.buildSignedHeaders(params.method, url.pathname, rawBody, {
            secretOverride: effectiveSecret,
            idempotencyKey: params.idempotencyKey,
          }),
          body: params.method === 'POST' ? rawBody : undefined,
          signal: AbortSignal.timeout(8000),
        });

        const text = await res.text();
        let parsed: any = null;
        if (text) {
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = null;
          }
        }

        if (!res.ok) {
          const msg =
            (parsed && typeof parsed.error === 'string' && parsed.error) ||
            (parsed && typeof parsed.message === 'string' && parsed.message) ||
            `TRADE DERIV returned HTTP ${res.status}.`;
          lastStatus = res.status;
          lastError = msg.slice(0, 220);
          const isTransient = res.status === 502 || res.status === 503 || res.status === 504;
          if (isTransient) {
            this.recordUpstreamFailure(res.status, lastError);
            if (attempt + 1 < maxAttempts) {
              runtimeMetrics.recordBrokerRetry();
              await new Promise((r) => setTimeout(r, this.computeJitteredDelayMs(attempt)));
              continue;
            }
          } else if (res.status >= 500) {
            this.recordUpstreamFailure(res.status, lastError);
          }
          return { ok: false, configured: true, status: res.status, error: lastError };
        }

        this.recordUpstreamSuccess();
        return { ok: true, configured: true, status: res.status, data: (parsed ?? {}) as T };
      } catch (err: any) {
        lastStatus = 502;
        lastError = err?.message
          ? `TRADE DERIV S2S request failed: ${String(err.message).slice(0, 140)}`
          : 'TRADE DERIV S2S request failed.';
        this.recordUpstreamFailure(502, lastError);
        if (attempt + 1 < maxAttempts) {
          runtimeMetrics.recordBrokerRetry();
          await new Promise((r) => setTimeout(r, this.computeJitteredDelayMs(attempt)));
          continue;
        }
      }
    }

    return { ok: false, configured: true, status: lastStatus, error: lastError };
  }

  /**
   * Canonical SSO redemption: POST /api/metat5/sso/redeem
   * Uses METAT5_SSO_SHARED_SECRET (falling back to TRADE_DERIV_S2S_SECRET if needed).
   * Strictly validates issuer, audience, state, expiry, and user identity fields.
   */
  public async redeemSsoCode(params: {
    ssoCode: string;
    state?: string | null;
  }): Promise<RedeemedSsoCodeResult | { ok: false; status: number; error: string }> {
    const sso = resolveSsoConfig();
    const s2sSecret = process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
    const secret = sso.sharedSecret || s2sSecret;
    const result = await this.request<Record<string, any>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.ssoRedeem,
      body: {
        sso_code: params.ssoCode,
        ...(params.state ? { state: params.state } : {}),
        audience: sso.audience ?? undefined,
        issuer: sso.issuer ?? undefined,
      },
      secretOverride: secret,
      requireSsoSecret: true,
    });

    if (!result.ok) {
      return { ok: false, status: result.status, error: result.error };
    }

    const d = result.data;
    const userObj = d.user && typeof d.user === 'object' ? d.user : d;
    const externalUserId = String(
      userObj.externalUserId ?? userObj.external_user_id ?? userObj.userId ?? userObj.user_id ?? userObj.sub ?? userObj.id ?? ''
    ).trim();
    const email = String(userObj.email ?? d.email ?? '').trim().toLowerCase();
    if (!externalUserId || !email) {
      return {
        ok: false,
        status: 502,
        error: 'TRADE DERIV SSO redemption response missing required user identifier or email.',
      };
    }

    const claimIssuer = typeof (d.iss ?? d.issuer) === 'string' ? String(d.iss ?? d.issuer).trim() : null;
    if (sso.strictMode && sso.issuer) {
      if (!claimIssuer || !safeEqualStrings(claimIssuer, sso.issuer)) {
        return { ok: false, status: 401, error: 'TRADE DERIV SSO redemption issuer mismatch.' };
      }
    }

    const rawAud = d.aud ?? d.audience;
    const audList = Array.isArray(rawAud)
      ? rawAud.filter((v): v is string => typeof v === 'string').map((v) => v.trim())
      : typeof rawAud === 'string' && rawAud.trim()
        ? [rawAud.trim()]
        : [];
    if (sso.strictMode && sso.audience) {
      if (!audList.some((a) => safeEqualStrings(a, sso.audience!))) {
        return { ok: false, status: 401, error: 'TRADE DERIV SSO redemption audience mismatch.' };
      }
    }

    const stateEcho = typeof d.state === 'string' ? d.state.trim() : null;
    if (params.state && stateEcho && !safeEqualStrings(stateEcho, params.state)) {
      return { ok: false, status: 401, error: 'TRADE DERIV SSO state verification failed.' };
    }

    const rawExp = d.expiresAt ?? d.expires_at ?? d.exp;
    let expiresAtIso = new Date(Date.now() + sso.ticketTtlSeconds * 1000).toISOString();
    if (typeof rawExp === 'number' && Number.isFinite(rawExp)) {
      const expMs = rawExp > 1e12 ? rawExp : rawExp * 1000;
      if (expMs <= Date.now()) {
        return { ok: false, status: 401, error: 'TRADE DERIV SSO code has expired.' };
      }
      expiresAtIso = new Date(expMs).toISOString();
    } else if (typeof rawExp === 'string' && rawExp.trim()) {
      const expMs = Date.parse(rawExp);
      if (Number.isFinite(expMs) && expMs <= Date.now()) {
        return { ok: false, status: 401, error: 'TRADE DERIV SSO code has expired.' };
      }
      if (Number.isFinite(expMs)) expiresAtIso = new Date(expMs).toISOString();
    }

    const fullName =
      String(userObj.fullName ?? userObj.full_name ?? userObj.name ?? '').trim() ||
      email.split('@')[0] ||
      'TRADE DERIV Trader';

    const rawLeverage = Number(d.leverage ?? userObj.leverage);
    const currencyRaw = d.currency ?? userObj.currency;

    return {
      ok: true,
      externalUserId,
      email,
      fullName,
      currency: typeof currencyRaw === 'string' ? currencyRaw.trim().toUpperCase().slice(0, 8) : undefined,
      leverage: Number.isFinite(rawLeverage) && rawLeverage > 0 ? Math.min(2000, Math.floor(rawLeverage)) : undefined,
      cfdAccountId:
        typeof (d.cfdAccountId ?? d.cfd_account_id ?? d.accountId) === 'string'
          ? String(d.cfdAccountId ?? d.cfd_account_id ?? d.accountId).trim()
          : undefined,
      issuer: claimIssuer,
      audience: audList.length > 0 ? audList.join(',') : null,
      expiresAt: expiresAtIso,
      stateEcho,
    };
  }

  /**
   * Canonical GET /api/metat5/internal/account (or configured TRADE_DERIV_WALLET_BALANCE_PATH).
   * Never fabricates a balance.
   */
  public async fetchAuthoritativeCfdAccount(externalUserId: string): Promise<
    | { ok: true; configured: true; snapshot: AuthoritativeCfdAccountSnapshot }
    | { ok: false; configured: boolean; status: number; error: string }
  > {
    const cfg = getTradeDerivS2SConfig();
    const usesTemplate = cfg.balancePath.includes('{externalUserId}');
    const path = usesTemplate
      ? cfg.balancePath.replace('{externalUserId}', encodeURIComponent(externalUserId))
      : cfg.balancePath;

    const result = await this.request<Record<string, any>>({
      method: 'GET',
      path,
      query: usesTemplate ? undefined : { externalUserId, external_user_id: externalUserId },
    });

    if (!result.ok) {
      return { ok: false, configured: result.configured, status: result.status, error: result.error };
    }

    const data = result.data.account && typeof result.data.account === 'object' ? result.data.account : result.data;
    const rawBal =
      data.allocatedBalance ??
      data.allocated_balance ??
      data.cfdBalance ??
      data.cfd_balance ??
      data.balance ??
      data.walletBalance ??
      data.wallet_balance;
    const numericBal = Number(rawBal);
    if (!Number.isFinite(numericBal) || numericBal < 0) {
      return {
        ok: false,
        configured: true,
        status: 502,
        error: 'TRADE DERIV response missing valid numeric CFD balance.',
      };
    }

    const numOpt = (v: unknown): number | undefined => {
      const n = Number(v);
      return Number.isFinite(n) ? Number(n.toFixed(2)) : undefined;
    };

    return {
      ok: true,
      configured: true,
      snapshot: {
        externalUserId: String(data.externalUserId ?? data.external_user_id ?? externalUserId),
        cfdAccountId:
          typeof (data.cfdAccountId ?? data.cfd_account_id ?? data.accountId) === 'string'
            ? String(data.cfdAccountId ?? data.cfd_account_id ?? data.accountId)
            : undefined,
        currency: String(data.currency ?? 'USD').toUpperCase().slice(0, 8),
        allocatedBalance: Number(numericBal.toFixed(2)),
        availableBalance: numOpt(data.availableBalance ?? data.available_balance),
        reservedMargin: numOpt(data.reservedMargin ?? data.reserved_margin),
        usedMargin: numOpt(data.usedMargin ?? data.used_margin ?? data.margin),
        freeMargin: numOpt(data.freeMargin ?? data.free_margin),
        equity: numOpt(data.equity),
        floatingPnl: numOpt(data.floatingPnl ?? data.floating_pnl),
        realizedPnl: numOpt(data.realizedPnl ?? data.realized_pnl),
        email: typeof data.email === 'string' ? data.email : undefined,
        fullName: typeof (data.fullName ?? data.full_name) === 'string' ? String(data.fullName ?? data.full_name) : undefined,
        leverage:
          typeof data.leverage === 'number' && Number.isFinite(data.leverage)
            ? Math.max(1, Math.min(2000, Math.floor(data.leverage)))
            : undefined,
        updatedAt: typeof (data.updatedAt ?? data.updated_at) === 'string' ? String(data.updatedAt ?? data.updated_at) : undefined,
      },
    };
  }

  /** Canonical GET /api/metat5/internal/positions */
  public async fetchPositions(externalUserId: string) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.internalPositions,
      query: { externalUserId, external_user_id: externalUserId },
    });
  }

  /** Canonical GET /api/metat5/internal/orders */
  public async fetchOrders(externalUserId: string) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.internalOrders,
      query: { externalUserId, external_user_id: externalUserId },
    });
  }

  /** Canonical GET /api/metat5/internal/ledger */
  public async fetchLedger(externalUserId: string) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.internalLedger,
      query: { externalUserId, external_user_id: externalUserId },
    });
  }

  /** Canonical POST /api/metat5/internal/positions/open */
  public async openPosition(payload: Record<string, unknown>, idempotencyKey: string) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.internalPositionOpen,
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** Canonical POST /api/metat5/internal/positions/:positionUid/modify */
  public async modifyPosition(positionUid: string, payload: Record<string, unknown>, idempotencyKey: string) {
    const path = CANONICAL_TRADE_DERIV_PATHS.internalPositionModify.replace(
      '{positionUid}',
      encodeURIComponent(positionUid)
    );
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path,
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** Canonical POST /api/metat5/internal/positions/:positionUid/close */
  public async closePosition(positionUid: string, payload: Record<string, unknown>, idempotencyKey: string) {
    const path = CANONICAL_TRADE_DERIV_PATHS.internalPositionClose.replace(
      '{positionUid}',
      encodeURIComponent(positionUid)
    );
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path,
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** Canonical POST /api/metat5/internal/orders */
  public async createOrder(payload: Record<string, unknown>, idempotencyKey: string) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.internalOrders,
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** Cancel pending order on TRADE DERIV (uses TRADE_DERIV_ORDER_CANCEL_PATH or canonical path) */
  public async cancelOrder(orderUid: string, payload: Record<string, unknown>, idempotencyKey: string) {
    const path = getTradeDerivS2SConfig().orderCancelPath.replace(
      '{orderUid}',
      encodeURIComponent(orderUid)
    );
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path,
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /**
   * Incremental sequence-based broker event sync.
   * Requires explicit TRADE_DERIV_EVENTS_PATH (never invents an unverified endpoint path).
   */
  public async fetchEventsSince(externalUserId: string, afterSeq: number, limit = 100) {
    const cfg = getTradeDerivS2SConfig();
    if (!cfg.configured || !cfg.eventsPath) {
      return {
        ok: false as const,
        configured: false,
        status: 503,
        error: 'Incremental broker events path (TRADE_DERIV_EVENTS_PATH) is not configured.',
      };
    }
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: cfg.eventsPath,
      query: {
        externalUserId,
        afterSeq: Math.max(0, Math.floor(afterSeq)),
        limit: Math.min(200, Math.max(1, Math.floor(limit))),
      },
    });
  }

  /** Canonical POST /api/metat5/internal/funds/transfer */
  public async requestFundsTransfer(payload: {
    externalUserId: string;
    direction: 'allocation_in' | 'withdrawal_out';
    amount: number;
    currency: string;
    idempotencyKey: string;
    notes?: string;
  }) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: getTradeDerivS2SConfig().withdrawVerifyPath,
      body: payload,
      idempotencyKey: payload.idempotencyKey,
    });
  }

  /** Canonical POST /api/metat5/internal/reconcile */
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
    const result = await this.request<Record<string, unknown>>({
      method: 'POST',
      path: getTradeDerivS2SConfig().settlePath,
      body: payload,
      idempotencyKey: payload.idempotencyKey,
    });
    if (!result.ok) {
      return { ok: false, configured: result.configured, error: result.error };
    }
    return { ok: true, configured: true };
  }
}

export const tradeDerivClient = new TradeDerivS2SClient();
