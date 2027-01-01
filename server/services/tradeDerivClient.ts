import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  DEFAULT_TRADE_DERIV_AUTH_LOGIN_PATH,
  DEFAULT_TRADE_DERIV_STREAM_TOKEN_PATH,
  resolveSsoConfig,
} from './configValidation.ts';
import { runtimeMetrics } from './metrics.ts';
import {
  safeEqualStrings,
  validateExternalHttpsUrl,
  validateExternalWssUrl,
} from './oauthHelpers.ts';

export const TRADE_DERIV_API_PREFIX = '/api/integrations/metat5';
export const S2S_MAX_CLOCK_SKEW_SECONDS = 300;
export const S2S_NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
export const S2S_SIGNATURE_PATTERN = /^v1=([0-9a-f]{64})$/;

// Authoritative TradeDeriv v2 stream JWT contract constants (verification/validation only)
export const STREAM_JWT_ISSUER = 'trade-deriv-broker';
export const STREAM_JWT_AUDIENCE = 'metat5-stream';
export const STREAM_JWT_SCOPE = 'metat5_stream';
export const STREAM_JWT_TTL_SECONDS = 300;
export const STREAM_JWT_KEY_DERIVATION_LABEL = 'metat5-broker-stream-v2';

export const METAT5_ACCOUNT_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;
export const GENERATED_PLACEHOLDER_ACCOUNT_REF_PATTERN = /^TD\d+$/i;

export function validateMetat5AccountRef(
  raw: unknown,
  options?: { externalUserId?: string | null }
): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'missing metat5_account_ref' };
  }
  const value = raw.trim();
  if (!value) {
    return { ok: false, reason: 'empty metat5_account_ref' };
  }
  const extId = options?.externalUserId?.trim();
  if (extId && value === extId) {
    return { ok: false, reason: 'metat5_account_ref cannot equal external_user_id' };
  }
  if (GENERATED_PLACEHOLDER_ACCOUNT_REF_PATTERN.test(value)) {
    return { ok: false, reason: 'generated TD####### identifier is not a valid metat5_account_ref' };
  }
  if (value.includes('..') || !METAT5_ACCOUNT_REF_PATTERN.test(value)) {
    return { ok: false, reason: 'invalid metat5_account_ref format' };
  }
  return { ok: true, value };
}

const seenS2SNonces = new Map<string, number>();

function pruneExpiredNonces(nowMs: number): void {
  if (seenS2SNonces.size < 200) return;
  for (const [nonce, expMs] of seenS2SNonces.entries()) {
    if (expMs <= nowMs) seenS2SNonces.delete(nonce);
  }
}

export interface CanonicalTradeDerivPaths {
  authVerifyCredentials: string;
  status: string;
  config: string;
  accounts: string;
  ssoTickets: string;
  ssoTicketRevoke: string;
  ssoRedeem: string;
  ssoRevoke: string;
  streamToken: string;
  accountStreamToken: string;
  instruments: string;
  instrumentBySymbol: string;
  quotes: string;
  candles: string;
  accountByRef: string;
  accountByUser: string;
  accountSnapshot: string;
  accountPositions: string;
  accountOrders: string;
  accountOrderById: string;
  accountOrderCancel: string;
  accountPositionById: string;
  accountPositionClose: string;
  accountDeals: string;
  accountEvents: string;
  accountRiskCheck: string;
  rolloverSwap: string;
  allocations: string;
  withdrawals: string;
  marginSync: string;
  reconcile: string;
  ledger: string;
  reconciliationReports: string;
}

/**
 * Exact authoritative TradeDeriv v2 endpoints under /api/integrations/metat5.
 * Never double-prefix these paths.
 */
export const CANONICAL_TRADE_DERIV_PATHS: CanonicalTradeDerivPaths = {
  authVerifyCredentials: DEFAULT_TRADE_DERIV_AUTH_LOGIN_PATH,
  status: `${TRADE_DERIV_API_PREFIX}/status`,
  config: `${TRADE_DERIV_API_PREFIX}/config`,
  accounts: `${TRADE_DERIV_API_PREFIX}/accounts`,
  ssoTickets: `${TRADE_DERIV_API_PREFIX}/sso/tickets`,
  ssoTicketRevoke: `${TRADE_DERIV_API_PREFIX}/sso/tickets/{ticketId}/revoke`,
  ssoRedeem: `${TRADE_DERIV_API_PREFIX}/sso/redeem`,
  ssoRevoke: `${TRADE_DERIV_API_PREFIX}/sso/revoke`,
  streamToken: DEFAULT_TRADE_DERIV_STREAM_TOKEN_PATH,
  accountStreamToken: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/stream-token`,
  instruments: `${TRADE_DERIV_API_PREFIX}/instruments`,
  instrumentBySymbol: `${TRADE_DERIV_API_PREFIX}/instruments/{symbol}`,
  quotes: `${TRADE_DERIV_API_PREFIX}/quotes`,
  candles: `${TRADE_DERIV_API_PREFIX}/candles`,
  accountByRef: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}`,
  accountByUser: `${TRADE_DERIV_API_PREFIX}/accounts/by-user/{externalUserId}`,
  accountSnapshot: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/snapshot`,
  accountPositions: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/positions`,
  accountOrders: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/orders`,
  accountOrderById: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/orders/{orderId}`,
  accountOrderCancel: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/orders/{orderId}/cancel`,
  accountPositionById: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/positions/{positionId}`,
  accountPositionClose: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/positions/{positionId}/close`,
  accountDeals: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/deals`,
  accountEvents: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/events`,
  accountRiskCheck: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/risk-check`,
  rolloverSwap: `${TRADE_DERIV_API_PREFIX}/rollover/swap`,
  allocations: `${TRADE_DERIV_API_PREFIX}/allocations`,
  withdrawals: `${TRADE_DERIV_API_PREFIX}/withdrawals`,
  marginSync: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/margin-sync`,
  reconcile: `${TRADE_DERIV_API_PREFIX}/accounts/{accountRef}/reconcile`,
  ledger: `${TRADE_DERIV_API_PREFIX}/ledger`,
  reconciliationReports: `${TRADE_DERIV_API_PREFIX}/reconciliation/reports`,
};

export interface MappedTradeDerivAccount {
  accountRef?: string;
  metat5AccountRef?: string;
  cfdAccountId?: string;
  accountNumber?: string;
  isVirtual?: boolean;
  currency?: string;
  leverage?: number;
  balance?: number;
  allocatedBalance?: number;
  equity?: number;
  margin?: number;
  freeMargin?: number;
  marginLevel?: number;
  status?: string;
  group?: string;
  server?: string;
  serverRegion?: string;
  marginMode?: string;
}

export interface MappedTradeDerivStreamGrant {
  token: string;
  wsUrl?: string;
  expiresAt?: string;
  expiresInSeconds?: number;
}

export interface MappedTradeDerivLoginResult {
  ok: true;
  externalUserId: string;
  email: string;
  fullName: string;
  country?: string;
  status: string;
  emailVerified?: boolean;
  currency?: string;
  leverage?: number;
  accountRef?: string;
  cfdAccountId?: string;
  accountNumber?: string;
  allocatedBalance?: number;
  accounts: MappedTradeDerivAccount[];
  primaryAccount: MappedTradeDerivAccount | null;
  stream: MappedTradeDerivStreamGrant | null;
}

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readOptionalFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

/**
 * Explicit validated adapter mapping a TradeDeriv v2 account object to METAT5's representation.
 * Never assumes cfdAccountId exists unless the returned object explicitly contains it.
 */
export function normalizeTradeDerivAccount(raw: unknown): MappedTradeDerivAccount | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  const metat5AccountRef =
    readOptionalString(a.metat5AccountRef) ?? readOptionalString(a.metat5_account_ref);
  const accountRef =
    metat5AccountRef ??
    readOptionalString(a.accountRef) ??
    readOptionalString(a.account_ref) ??
    readOptionalString(a.accountNumber) ??
    readOptionalString(a.account_number);
  const cfdAccountId = readOptionalString(a.cfdAccountId) ?? readOptionalString(a.cfd_account_id);
  const accountNumber =
    readOptionalString(a.accountNumber) ??
    readOptionalString(a.account_number) ??
    (accountRef && /^\d+$/.test(accountRef) ? accountRef : undefined);
  const currencyRaw = readOptionalString(a.currency);
  const levRaw = readOptionalFiniteNumber(a.leverage);
  const balRaw = readOptionalFiniteNumber(a.balance ?? a.allocatedBalance ?? a.allocated_balance);
  const allocRaw = readOptionalFiniteNumber(a.allocatedBalance ?? a.allocated_balance ?? a.balance);
  const eqRaw = readOptionalFiniteNumber(a.equity);
  const marginRaw = readOptionalFiniteNumber(a.usedMargin ?? a.used_margin ?? a.margin);
  const fmRaw = readOptionalFiniteNumber(a.freeMargin ?? a.free_margin);
  const mlRaw = readOptionalFiniteNumber(a.marginLevel ?? a.margin_level);
  const serverName =
    readOptionalString(a.serverName) ??
    readOptionalString(a.server_name) ??
    readOptionalString(a.server);
  const serverRegion =
    readOptionalString(a.serverRegion) ??
    readOptionalString(a.server_region) ??
    readOptionalString(a.accessServer) ??
    readOptionalString(a.access_server) ??
    readOptionalString(a.region);
  const marginMode =
    readOptionalString(a.marginMode) ?? readOptionalString(a.margin_mode);

  return {
    ...(accountRef ? { accountRef } : {}),
    ...(metat5AccountRef ? { metat5AccountRef } : {}),
    ...(cfdAccountId ? { cfdAccountId } : {}),
    ...(accountNumber ? { accountNumber } : {}),
    ...(typeof a.isVirtual === 'boolean' ? { isVirtual: a.isVirtual } : {}),
    ...(currencyRaw ? { currency: currencyRaw.toUpperCase().slice(0, 8) } : {}),
    ...(levRaw !== undefined && levRaw > 0 ? { leverage: Math.min(2000, Math.floor(levRaw)) } : {}),
    ...(balRaw !== undefined && balRaw >= 0 ? { balance: Number(balRaw.toFixed(2)) } : {}),
    ...(allocRaw !== undefined && allocRaw >= 0 ? { allocatedBalance: Number(allocRaw.toFixed(2)) } : {}),
    ...(eqRaw !== undefined ? { equity: Number(eqRaw.toFixed(2)) } : {}),
    ...(marginRaw !== undefined && marginRaw >= 0 ? { margin: Number(marginRaw.toFixed(2)) } : {}),
    ...(fmRaw !== undefined ? { freeMargin: Number(fmRaw.toFixed(2)) } : {}),
    ...(mlRaw !== undefined ? { marginLevel: Number(mlRaw.toFixed(2)) } : {}),
    ...(readOptionalString(a.status) ? { status: readOptionalString(a.status)!.toLowerCase() } : {}),
    ...(readOptionalString(a.group) ? { group: readOptionalString(a.group) } : {}),
    ...(serverName ? { server: serverName } : {}),
    ...(serverRegion ? { serverRegion } : {}),
    ...(marginMode ? { marginMode } : {}),
  };
}

/**
 * Maps the exact TradeDeriv v2 verify-credentials response:
 * {
 *   ok: true,
 *   user: { userId, email, fullName, country, status, emailVerified },
 *   accounts: [],
 *   primaryAccount: {},
 *   stream: { token, expiresAt, expiresInSeconds }
 * }
 * Never fabricates user IDs, cfdAccountId, or synthetic balances.
 */
export function mapTradeDerivLoginResponse(
  raw: Record<string, unknown>,
  fallbackEmail?: string
): { ok: true; data: MappedTradeDerivLoginResult } | { ok: false; status: number; error: string } {
  if (raw.ok === false) {
    const errMsg = readOptionalString(raw.error) ?? readOptionalString(raw.message) ?? 'TRADE DERIV rejected login.';
    return { ok: false, status: 401, error: errMsg };
  }

  const userObj =
    raw.user && typeof raw.user === 'object' && !Array.isArray(raw.user)
      ? (raw.user as Record<string, unknown>)
      : null;

  if (!userObj) {
    return {
      ok: false,
      status: 502,
      error: 'TRADE DERIV authentication response missing required user object.',
    };
  }

  const externalUserId = String(
    userObj.userId ??
      userObj.externalUserId ??
      userObj.user_id ??
      userObj.external_user_id ??
      ''
  ).trim();
  const email = String(userObj.email ?? fallbackEmail ?? '').trim().toLowerCase();
  if (!externalUserId || !email) {
    return {
      ok: false,
      status: 502,
      error: 'TRADE DERIV authentication response missing required user.userId or user.email.',
    };
  }

  const status = String(userObj.status ?? 'active').trim().toLowerCase();
  if (status !== 'active' && status !== 'enabled' && status !== 'verified') {
    return {
      ok: false,
      status: 403,
      error: `TRADE DERIV account is ${status}. Contact support.`,
    };
  }

  const fullName =
    readOptionalString(userObj.fullName) ??
    readOptionalString(userObj.full_name) ??
    readOptionalString(userObj.name) ??
    (email.split('@')[0] || 'TRADE DERIV Trader');
  const country = readOptionalString(userObj.country);
  const emailVerified = typeof userObj.emailVerified === 'boolean' ? userObj.emailVerified : undefined;

  const accounts: MappedTradeDerivAccount[] = Array.isArray(raw.accounts)
    ? raw.accounts
        .map((item) => normalizeTradeDerivAccount(item))
        .filter((item): item is MappedTradeDerivAccount => item !== null)
    : [];

  const primaryAccountObj =
    raw.primaryAccount && typeof raw.primaryAccount === 'object' && !Array.isArray(raw.primaryAccount)
      ? raw.primaryAccount
      : raw.primary_account && typeof raw.primary_account === 'object' && !Array.isArray(raw.primary_account)
        ? raw.primary_account
        : null;
  const primaryAccount =
    (primaryAccountObj && Object.keys(primaryAccountObj).length > 0
      ? normalizeTradeDerivAccount(primaryAccountObj)
      : null) ??
    accounts[0] ??
    null;

  let stream: MappedTradeDerivStreamGrant | null = null;
  if (raw.stream && typeof raw.stream === 'object' && !Array.isArray(raw.stream)) {
    const s = raw.stream as Record<string, unknown>;
    const token = readOptionalString(s.token);
    if (token) {
      const expiresInSec = readOptionalFiniteNumber(s.expiresInSeconds ?? s.expiresIn ?? s.expires_in);
      stream = {
        token,
        wsUrl: readOptionalString(s.wsUrl),
        expiresAt: readOptionalString(s.expiresAt),
        expiresInSeconds:
          expiresInSec !== undefined && expiresInSec > 0 ? Math.floor(expiresInSec) : undefined,
      };
    }
  }

  return {
    ok: true,
    data: {
      ok: true,
      externalUserId,
      email,
      fullName,
      ...(country ? { country } : {}),
      status,
      ...(emailVerified !== undefined ? { emailVerified } : {}),
      currency: primaryAccount?.currency,
      leverage: primaryAccount?.leverage,
      accountRef: primaryAccount?.accountRef,
      cfdAccountId: primaryAccount?.cfdAccountId,
      accountNumber: primaryAccount?.accountNumber,
      allocatedBalance: primaryAccount?.allocatedBalance ?? primaryAccount?.balance,
      accounts,
      primaryAccount,
      stream,
    },
  };
}

/**
 * Derives the exact TradeDeriv v2 WebSocket stream JWT HMAC key:
 * HMAC-SHA256(METAT5_HMAC_SECRET, "metat5-broker-stream-v2")
 * Used strictly for verification/validation — METAT5 never mints production stream tokens.
 */
export function deriveTradeDerivStreamKey(hmacSecret: string): Buffer {
  return crypto
    .createHmac('sha256', hmacSecret)
    .update(STREAM_JWT_KEY_DERIVATION_LABEL, 'utf8')
    .digest();
}

export interface VerifiedStreamJwtClaims {
  iss: string;
  aud: string;
  scope: string;
  sub?: string;
  externalUserId?: string;
  accountRef?: string;
  iat: number;
  exp: number;
  jti?: string;
}

/**
 * Strictly validates a TradeDeriv v2 HS256 stream JWT against:
 * - Derived key HMAC-SHA256(METAT5_HMAC_SECRET, "metat5-broker-stream-v2")
 * - alg === "HS256"
 * - iss === "trade-deriv-broker"
 * - aud === "metat5-stream"
 * - scope === "metat5_stream" (or space-delimited scopes containing metat5_stream)
 * - unexpired exp & lifetime <= 300s (with 15s clock skew tolerance)
 * - optional expected externalUserId / accountRef ownership match
 */
export function verifyTradeDerivStreamJwt(
  token: string,
  hmacSecret: string,
  expected?: { externalUserId?: string; accountRef?: string; nowSec?: number }
): { valid: true; claims: VerifiedStreamJwtClaims } | { valid: false; code: 4001 | 4003; reason: string } {
  if (!hmacSecret || hmacSecret.length < 16) {
    return { valid: false, code: 4001, reason: 'METAT5_HMAC_SECRET not configured for stream JWT verification.' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { valid: false, code: 4001, reason: 'Malformed stream JWT.' };
  }
  const [headerB64, bodyB64, sigB64] = parts;
  let header: { alg?: string; typ?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, code: 4001, reason: 'Invalid stream JWT encoding.' };
  }
  if (header.alg !== 'HS256') {
    return { valid: false, code: 4001, reason: 'Stream JWT must use HS256.' };
  }

  const derivedKey = deriveTradeDerivStreamKey(hmacSecret);
  const expectedSig = crypto
    .createHmac('sha256', derivedKey)
    .update(`${headerB64}.${bodyB64}`, 'utf8')
    .digest('base64url');
  if (!safeEqualStrings(sigB64, expectedSig)) {
    return { valid: false, code: 4001, reason: 'Invalid stream JWT signature.' };
  }

  const iss = readOptionalString(payload.iss);
  const audRaw = payload.aud;
  const audMatches =
    audRaw === STREAM_JWT_AUDIENCE ||
    (Array.isArray(audRaw) && audRaw.includes(STREAM_JWT_AUDIENCE));
  const scopeRaw = readOptionalString(payload.scope) ?? '';
  const scopes = scopeRaw.split(/\s+/).filter(Boolean);
  const hasScope = scopes.includes(STREAM_JWT_SCOPE);

  if (iss !== STREAM_JWT_ISSUER) {
    return { valid: false, code: 4001, reason: 'Stream JWT issuer mismatch.' };
  }
  if (!audMatches) {
    return { valid: false, code: 4001, reason: 'Stream JWT audience mismatch.' };
  }
  if (!hasScope) {
    return { valid: false, code: 4003, reason: 'Stream JWT missing required metat5_stream scope.' };
  }

  const nowSec = expected?.nowSec ?? Math.floor(Date.now() / 1000);
  const iat = readOptionalFiniteNumber(payload.iat);
  const exp = readOptionalFiniteNumber(payload.exp);
  if (iat === undefined || exp === undefined) {
    return { valid: false, code: 4001, reason: 'Stream JWT missing iat or exp claim.' };
  }
  if (exp <= nowSec) {
    return { valid: false, code: 4001, reason: 'Stream JWT has expired.' };
  }
  if (iat > nowSec + 15) {
    return { valid: false, code: 4001, reason: 'Stream JWT issued in the future.' };
  }
  if (exp - iat <= 0 || exp - iat > STREAM_JWT_TTL_SECONDS) {
    return { valid: false, code: 4001, reason: 'Stream JWT exceeds maximum 300s lifetime.' };
  }

  const sub = readOptionalString(payload.sub);
  const externalUserId =
    readOptionalString(payload.externalUserId) ??
    readOptionalString(payload.userId) ??
    sub;
  const accountRef = readOptionalString(payload.accountRef) ?? readOptionalString(payload.account_ref);

  if (expected?.externalUserId && externalUserId && externalUserId !== expected.externalUserId) {
    return { valid: false, code: 4003, reason: 'Stream JWT does not belong to the requested customer.' };
  }
  if (expected?.accountRef && accountRef && accountRef !== expected.accountRef) {
    return { valid: false, code: 4003, reason: 'Stream JWT does not belong to the requested account.' };
  }

  return {
    valid: true,
    claims: {
      iss,
      aud: STREAM_JWT_AUDIENCE,
      scope: scopeRaw,
      sub,
      externalUserId,
      accountRef,
      iat,
      exp,
      jti: readOptionalString(payload.jti),
    },
  };
}

export type TradeDerivExecutionMode = 'broker_authoritative' | 'local_internal';

export interface TradeDerivS2SConfig {
  configured: boolean;
  baseUrl: string | null;
  wsUrl: string | null;
  wsConfigured: boolean;
  hmacSecretConfigured: boolean;
  s2sSecretConfigured: boolean;
  secretConfigured: boolean;
  keyId: string;
  authLoginPath: string | null;
  streamTokenPath: string;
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

function resolveOutboundHmacSecret(): string {
  const hmacSecret = process.env.METAT5_HMAC_SECRET?.trim() || '';
  if (hmacSecret.length >= 16) return hmacSecret;
  return '';
}

function resolveTradeDerivBaseUrl(): string | null {
  const primary = process.env.TRADEDERIV_BASE_URL?.trim();
  const legacy = process.env.TRADE_DERIV_API_BASE_URL?.trim();
  return validateExternalHttpsUrl(primary || legacy);
}

/**
 * Reads explicit server-to-server configuration for TradeDeriv v2.
 * Uses TRADEDERIV_BASE_URL, TRADEDERIV_WS_URL, TRADEDERIV_AUTH_LOGIN_PATH,
 * TRADEDERIV_STREAM_TOKEN_PATH, METAT5_SERVICE_KEY_ID, and METAT5_HMAC_SECRET.
 * Never silently substitutes METAT5_SSO_SHARED_SECRET or TRADE_DERIV_S2S_SECRET for METAT5_HMAC_SECRET.
 */
export function getTradeDerivS2SConfig(): TradeDerivS2SConfig {
  const baseUrl = resolveTradeDerivBaseUrl();
  const wsUrl = validateExternalWssUrl(process.env.TRADEDERIV_WS_URL);
  const hmacSecret = process.env.METAT5_HMAC_SECRET?.trim() || '';
  const s2sSecret = process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
  const hmacSecretConfigured = hmacSecret.length >= 16;
  const s2sSecretConfigured = s2sSecret.length >= 16;
  const secretConfigured = hmacSecretConfigured || s2sSecretConfigured;
  const keyId = process.env.METAT5_SERVICE_KEY_ID?.trim() || 'metat5-primary';

  const balancePath = normalizePath(
    process.env.TRADE_DERIV_WALLET_BALANCE_PATH,
    CANONICAL_TRADE_DERIV_PATHS.accountByUser
  );
  const settlePath = normalizePath(
    process.env.TRADE_DERIV_WALLET_SETTLE_PATH,
    CANONICAL_TRADE_DERIV_PATHS.reconcile
  );
  const withdrawVerifyPath = normalizePath(
    process.env.TRADE_DERIV_WALLET_WITHDRAW_VERIFY_PATH,
    CANONICAL_TRADE_DERIV_PATHS.withdrawals
  );
  const orderCancelPath = normalizePath(
    process.env.TRADE_DERIV_ORDER_CANCEL_PATH,
    CANONICAL_TRADE_DERIV_PATHS.accountOrderCancel
  );

  const rawAuthLoginOverride =
    process.env.TRADEDERIV_AUTH_LOGIN_PATH?.trim() ||
    process.env.TRADE_DERIV_AUTH_LOGIN_PATH?.trim() ||
    '';
  const authLoginPath = rawAuthLoginOverride
    ? normalizeOptionalPath(rawAuthLoginOverride)
    : CANONICAL_TRADE_DERIV_PATHS.authVerifyCredentials;

  const streamTokenPath = normalizePath(
    process.env.TRADEDERIV_STREAM_TOKEN_PATH,
    CANONICAL_TRADE_DERIV_PATHS.streamToken
  );

  const eventsPath = normalizeOptionalPath(
    process.env.TRADE_DERIV_EVENTS_PATH || CANONICAL_TRADE_DERIV_PATHS.accountEvents
  );
  const executionMode: TradeDerivExecutionMode =
    process.env.TRADE_DERIV_EXECUTION_MODE?.trim().toLowerCase() === 'local_internal' &&
    process.env.NODE_ENV !== 'production'
      ? 'local_internal'
      : 'broker_authoritative';

  return {
    configured: Boolean(baseUrl && hmacSecretConfigured),
    baseUrl,
    wsUrl,
    wsConfigured: Boolean(wsUrl && hmacSecretConfigured),
    hmacSecretConfigured,
    s2sSecretConfigured,
    secretConfigured,
    keyId,
    authLoginPath,
    streamTokenPath,
    directLoginConfigured: Boolean(baseUrl && hmacSecretConfigured && authLoginPath),
    eventsPath,
    executionMode,
    balancePath,
    settlePath,
    withdrawVerifyPath,
    orderCancelPath,
    paths: CANONICAL_TRADE_DERIV_PATHS,
  };
}

/** Lowercase hex SHA-256 digest of the UTF-8 raw HTTP request body. */
export function hashRawBodySha256(rawBody: string): string {
  return crypto.createHash('sha256').update(rawBody, 'utf8').digest('hex');
}

/**
 * Constructs the exact TradeDeriv v2 canonical signing string:
 * `${METHOD}\n${EXACT_PATH_WITH_QUERY}\n${timestamp}\n${nonce}\n${sha256Hex(rawBody)}`
 * Preserves the exact pathname and query string (ordering and encoding) as transmitted.
 */
export function buildTradeDerivCanonicalString(params: {
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  rawBody: string;
}): string {
  const method = params.method.trim().toUpperCase();
  const rawPath = params.path || '/';
  const exactPathWithQuery = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const bodyHash = hashRawBodySha256(params.rawBody);
  return `${method}\n${exactPathWithQuery}\n${params.timestamp.trim()}\n${params.nonce.trim()}\n${bodyHash}`;
}

/**
 * Computes the TradeDeriv v2 HTTP HMAC signature:
 * `v1=<lowercase hexadecimal HMAC-SHA256>`
 */
export function signTradeDerivS2SPayload(params: {
  secret: string;
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  rawBody: string;
}): string {
  const canonical = buildTradeDerivCanonicalString(params);
  const digest = crypto.createHmac('sha256', params.secret).update(canonical, 'utf8').digest('hex');
  return `v1=${digest}`;
}

/** Generates a cryptographically random 24-character nonce matching [A-Za-z0-9_-]{16,128}. */
export function generateS2SNonce(): string {
  return crypto.randomBytes(18).toString('base64url');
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
  const tsStr = params.timestamp.trim();
  if (!/^\d+$/.test(tsStr)) {
    return { valid: false, reason: 'Invalid X-MetaT5-Timestamp header.' };
  }
  const tsNum = Number(tsStr);
  if (!Number.isSafeInteger(tsNum) || tsNum <= 0) {
    return { valid: false, reason: 'Invalid X-MetaT5-Timestamp header.' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > S2S_MAX_CLOCK_SKEW_SECONDS) {
    return { valid: false, reason: 'S2S request timestamp outside allowed ±300s replay window.' };
  }
  const cleanNonce = params.nonce.trim();
  if (!S2S_NONCE_PATTERN.test(cleanNonce)) {
    return {
      valid: false,
      reason: 'Invalid X-MetaT5-Nonce header (must be 16–128 chars matching [A-Za-z0-9_-]).',
    };
  }
  const providedSig = params.providedSignature.trim();
  if (!S2S_SIGNATURE_PATTERN.test(providedSig)) {
    return {
      valid: false,
      reason: 'Invalid X-MetaT5-Signature format (expected v1=<64 lowercase hex>).',
    };
  }
  const nowMs = Date.now();
  pruneExpiredNonces(nowMs);
  if (seenS2SNonces.has(cleanNonce)) {
    return { valid: false, reason: 'S2S request nonce already used (replay detected).' };
  }
  const expected = signTradeDerivS2SPayload({
    secret: params.secret,
    timestamp: tsStr,
    nonce: cleanNonce,
    method: params.method,
    path: params.path,
    rawBody: params.rawBody,
  });
  if (!safeEqualStrings(providedSig, expected)) {
    return { valid: false, reason: 'Invalid S2S HMAC signature.' };
  }
  seenS2SNonces.set(cleanNonce, nowMs + S2S_MAX_CLOCK_SKEW_SECONDS * 2000);
  return { valid: true };
}

/**
 * Extracts ONLY the authoritative TradeDeriv v2 HMAC header set:
 * X-MetaT5-Key-Id, X-MetaT5-Timestamp, X-MetaT5-Nonce, X-MetaT5-Signature.
 * Rejects deprecated X-TradeDeriv-* headers and duplicate competing auth headers.
 */
export function extractCanonicalHmacHeaders(headers: Record<string, unknown>):
  | {
      ok: true;
      keyId: string;
      timestamp: string;
      nonce: string;
      signature: string;
    }
  | { ok: false; error: string } {
  const get = (name: string) => {
    const val = headers[name.toLowerCase()];
    return typeof val === 'string' ? val.trim() : '';
  };

  const hasLegacyCompeting = Boolean(
    get('x-tradederiv-key-id') ||
      get('x-tradederiv-timestamp') ||
      get('x-tradederiv-nonce') ||
      get('x-tradederiv-signature') ||
      get('x-metat5-service-key-id')
  );
  if (hasLegacyCompeting) {
    return {
      ok: false,
      error:
        'Deprecated or competing HMAC headers rejected. Use only X-MetaT5-Key-Id, X-MetaT5-Timestamp, X-MetaT5-Nonce, and X-MetaT5-Signature.',
    };
  }

  const keyId = get('x-metat5-key-id');
  const timestamp = get('x-metat5-timestamp');
  const nonce = get('x-metat5-nonce');
  const signature = get('x-metat5-signature');

  if (!keyId || !timestamp || !nonce || !signature) {
    return {
      ok: false,
      error:
        'Missing required HMAC headers (X-MetaT5-Key-Id, X-MetaT5-Timestamp, X-MetaT5-Nonce, X-MetaT5-Signature).',
    };
  }

  return { ok: true, keyId, timestamp, nonce, signature };
}

/**
 * Express middleware protecting inbound server-to-server calls from TRADE DERIV.
 * Validates the exact X-MetaT5-* header set and v1=<hex> HMAC-SHA256 signature.
 */
export function requireTradeDerivS2S(req: Request, res: Response, next: NextFunction): void {
  const hmacSecret = process.env.METAT5_HMAC_SECRET?.trim() || '';
  const s2sSecret = process.env.TRADE_DERIV_S2S_SECRET?.trim() || '';
  const candidateSecrets: string[] = [];
  if (hmacSecret.length >= 16) candidateSecrets.push(hmacSecret);
  if (s2sSecret.length >= 16 && s2sSecret !== hmacSecret) candidateSecrets.push(s2sSecret);

  if (candidateSecrets.length === 0) {
    res.status(503).json({
      error: 'METAT5_HMAC_SECRET is not configured for TradeDeriv S2S verification.',
    });
    return;
  }

  const extracted = extractCanonicalHmacHeaders(req.headers as Record<string, unknown>);
  if (!extracted.ok) {
    res.status(401).json({ error: extracted.error });
    return;
  }

  const rawBody = typeof (req as any).rawBody === 'string' ? (req as any).rawBody : '';
  const exactPathWithQuery = req.originalUrl || req.url || '/';

  let lastReason = 'Unauthorized S2S request.';
  for (const secret of candidateSecrets) {
    const check = verifyTradeDerivS2SSignature({
      secret,
      timestamp: extracted.timestamp,
      nonce: extracted.nonce,
      method: req.method,
      path: exactPathWithQuery,
      rawBody,
      providedSignature: extracted.signature,
    });
    if (check.valid) {
      next();
      return;
    }
    if (check.reason) lastReason = check.reason;
    if (
      lastReason.includes('replay') ||
      lastReason.includes('timestamp') ||
      lastReason.includes('Nonce') ||
      lastReason.includes('format')
    ) {
      break;
    }
  }

  res.status(401).json({ error: lastReason });
}

export interface AuthoritativeCfdAccountSnapshot {
  externalUserId: string;
  customerRef?: string;
  accountRef?: string;
  metat5AccountRef?: string;
  cfdAccountId?: string;
  accountNumber?: string;
  walletAccountRef?: string;
  walletBalance?: number;
  currency: string;
  allocatedBalance: number;
  availableBalance?: number;
  reservedMargin?: number;
  usedMargin?: number;
  freeMargin?: number;
  equity?: number;
  marginLevel?: number;
  floatingPnl?: number;
  realizedPnl?: number;
  email?: string;
  fullName?: string;
  accountName?: string;
  label?: string;
  serverName?: string;
  serverRegion?: string;
  marginMode?: string;
  isVirtual?: boolean;
  accountEnv?: 'real' | 'demo';
  status?: string;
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
  accountRef?: string;
  metat5AccountRef?: string;
  cfdAccountId?: string;
  accountNumber?: string;
  accountName?: string;
  serverName?: string;
  serverRegion?: string;
  marginMode?: string;
  isVirtual?: boolean;
  accountEnv?: 'real' | 'demo';
  allocatedBalance?: number;
  equity?: number;
  margin?: number;
  freeMargin?: number;
  marginLevel?: number;
  withdrawableAmount?: number;
  marginReserved?: number;
  accounts?: AuthoritativeCfdAccountSnapshot[];
  issuer: string | null;
  audience: string | null;
  expiresAt: string;
  stateEcho?: string | null;
}

function parseSingleAccountSnapshot(
  data: Record<string, any>,
  root: Record<string, any>,
  fallbackExternalUserId: string
): AuthoritativeCfdAccountSnapshot | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const rawBal =
    data.allocatedBalance ??
    data.allocated_balance ??
    data.cfdBalance ??
    data.cfd_balance ??
    data.balance;
  const numericBal = Number(rawBal);
  if (rawBal === undefined || rawBal === null || rawBal === '' || !Number.isFinite(numericBal) || numericBal < 0) {
    return null;
  }

  const numOpt = (v: unknown): number | undefined => {
    const n = readOptionalFiniteNumber(v);
    return n !== undefined ? Number(n.toFixed(2)) : undefined;
  };

  const wallet =
    root.wallet && typeof root.wallet === 'object' && !Array.isArray(root.wallet)
      ? root.wallet
      : data.wallet && typeof data.wallet === 'object' && !Array.isArray(data.wallet)
        ? data.wallet
        : undefined;

  const resolvedExtUserId = String(
    data.externalUserId ??
      data.external_user_id ??
      data.userId ??
      data.user_id ??
      root.externalUserId ??
      root.external_user_id ??
      fallbackExternalUserId
  ).trim();

  const rawAccountRefCandidate = readOptionalString(
    data.metat5AccountRef ??
      data.metat5_account_ref ??
      data.accountRef ??
      data.account_ref ??
      (data === root ? root.metat5AccountRef ?? root.metat5_account_ref ?? root.accountRef ?? root.account_ref : undefined)
  );
  const accountRefCheck = rawAccountRefCandidate
    ? validateMetat5AccountRef(rawAccountRefCandidate, { externalUserId: resolvedExtUserId })
    : null;
  const rawAccountRef = accountRefCheck && accountRefCheck.ok ? accountRefCheck.value : undefined;

  const rawEnvText = String(
    data.accountEnv ?? data.account_env ?? data.accountType ?? data.account_type ?? ''
  )
    .trim()
    .toLowerCase();
  const rawIsVirtual =
    typeof data.isVirtual === 'boolean'
      ? data.isVirtual
      : typeof data.is_virtual === 'boolean'
        ? data.is_virtual
        : rawEnvText === 'demo' || rawEnvText === 'virtual'
          ? true
          : rawEnvText === 'real' || rawEnvText === 'live'
            ? false
            : undefined;
  const accountEnv: 'real' | 'demo' | undefined =
    rawIsVirtual === true ? 'demo' : rawIsVirtual === false ? 'real' : undefined;

  const rawLeverage = numOpt(data.leverage ?? root.leverage);
  const accountLabel = readOptionalString(
    data.accountName ??
      data.account_name ??
      data.label ??
      data.displayName ??
      data.display_name ??
      data.title ??
      data.name
  );

  return {
    externalUserId: resolvedExtUserId || fallbackExternalUserId,
    customerRef: readOptionalString(
      data.customerRef ??
        data.customer_ref ??
        root.customerRef ??
        root.customer_ref ??
        data.externalUserId ??
        data.external_user_id ??
        fallbackExternalUserId
    ),
    accountRef: rawAccountRef,
    metat5AccountRef: rawAccountRef,
    cfdAccountId: readOptionalString(
      data.cfdAccountId ??
        data.cfd_account_id ??
        (data === root ? root.cfdAccountId ?? root.cfd_account_id : undefined)
    ),
    accountNumber: readOptionalString(
      data.accountNumber ??
        data.account_number ??
        data.login ??
        (data === root ? root.accountNumber ?? root.account_number : undefined)
    ),
    walletAccountRef: readOptionalString(
      wallet?.accountRef ??
        wallet?.account_ref ??
        wallet?.id ??
        data.walletAccountRef ??
        data.wallet_account_ref ??
        root.walletAccountRef ??
        root.wallet_account_ref
    ),
    walletBalance: numOpt(
      wallet?.availableBalance ??
        wallet?.available_balance ??
        wallet?.balance ??
        data.walletBalance ??
        data.wallet_balance ??
        root.walletBalance ??
        root.wallet_balance
    ),
    currency: String(data.currency ?? root.currency ?? 'USD').toUpperCase().slice(0, 8),
    allocatedBalance: Number(numericBal.toFixed(2)),
    availableBalance: numOpt(data.availableBalance ?? data.available_balance),
    reservedMargin: numOpt(data.reservedMargin ?? data.reserved_margin),
    usedMargin: numOpt(data.usedMargin ?? data.used_margin ?? data.margin),
    freeMargin: numOpt(data.freeMargin ?? data.free_margin),
    equity: numOpt(data.equity),
    marginLevel: numOpt(data.marginLevel ?? data.margin_level),
    floatingPnl: numOpt(data.floatingPnl ?? data.floating_pnl),
    realizedPnl: numOpt(data.realizedPnl ?? data.realized_pnl),
    email: readOptionalString(data.email ?? root.email),
    fullName: readOptionalString(data.fullName ?? data.full_name ?? root.fullName ?? root.full_name),
    accountName: accountLabel,
    label: accountLabel,
    serverName: readOptionalString(
      data.serverName ??
        data.server_name ??
        data.server ??
        (data === root ? root.serverName ?? root.server_name ?? root.server : undefined)
    ),
    serverRegion: readOptionalString(
      data.serverRegion ??
        data.server_region ??
        data.accessServer ??
        data.access_server ??
        data.region ??
        root.serverRegion ??
        root.server_region ??
        root.region
    ),
    marginMode: readOptionalString(data.marginMode ?? data.margin_mode ?? root.marginMode ?? root.margin_mode),
    isVirtual: rawIsVirtual,
    accountEnv,
    status: readOptionalString(data.status ?? root.status),
    leverage:
      rawLeverage !== undefined && rawLeverage > 0
        ? Math.max(1, Math.min(2000, Math.floor(rawLeverage)))
        : undefined,
    updatedAt: readOptionalString(data.updatedAt ?? data.updated_at ?? root.updatedAt ?? root.updated_at),
  };
}

function extractAccountSnapshotsFromPayload(
  root: Record<string, any>,
  fallbackExternalUserId: string
): AuthoritativeCfdAccountSnapshot[] {
  if (!root || typeof root !== 'object') return [];
  const rawList: Array<Record<string, any>> = [];
  const pushArray = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        rawList.push(item as Record<string, any>);
      }
    }
  };
  pushArray(root.accounts);
  pushArray(root.cfdAccounts);
  pushArray(root.cfd_accounts);
  if (root.data && typeof root.data === 'object' && !Array.isArray(root.data)) {
    pushArray(root.data.accounts);
    pushArray(root.data.cfdAccounts);
    pushArray(root.data.cfd_accounts);
  }
  const singleCandidates = [
    root.snapshot,
    root.primaryAccount,
    root.primary_account,
    root.account,
    root,
  ];
  for (const cand of singleCandidates) {
    if (cand && typeof cand === 'object' && !Array.isArray(cand)) {
      rawList.push(cand as Record<string, any>);
    }
  }

  const parsed: AuthoritativeCfdAccountSnapshot[] = [];
  const byKey = new Map<string, number>();

  for (const candidate of rawList) {
    const snap = parseSingleAccountSnapshot(candidate, root, fallbackExternalUserId);
    if (!snap) continue;
    const key = snap.metat5AccountRef
      ? `ref:${snap.metat5AccountRef}`
      : snap.cfdAccountId
        ? `cfd:${snap.cfdAccountId}`
        : snap.accountNumber
          ? `num:${snap.accountNumber}`
          : null;
    if (key && byKey.has(key)) {
      const idx = byKey.get(key)!;
      const prev = parsed[idx];
      parsed[idx] = {
        ...prev,
        ...Object.fromEntries(Object.entries(snap).filter(([, v]) => v !== undefined)),
      };
      continue;
    }
    if (key) byKey.set(key, parsed.length);
    parsed.push(snap);
  }

  return parsed;
}

export interface AccountSnapshotPreference {
  preferredAccountRef?: string | null;
  isVirtual?: boolean;
  accountEnv?: 'real' | 'demo';
  serverName?: string | null;
}

export function pickBestAccountSnapshot(
  snapshots: AuthoritativeCfdAccountSnapshot[],
  preferred?: string | null | AccountSnapshotPreference
): AuthoritativeCfdAccountSnapshot | null {
  if (snapshots.length === 0) return null;
  const prefOpts: AccountSnapshotPreference =
    typeof preferred === 'string' || preferred === null || preferred === undefined
      ? { preferredAccountRef: preferred }
      : preferred;
  const pref = (prefOpts.preferredAccountRef || '').trim();
  if (pref) {
    const matched = snapshots.find(
      (s) =>
        s.metat5AccountRef === pref ||
        s.accountRef === pref ||
        s.cfdAccountId === pref ||
        s.accountNumber === pref
    );
    if (matched) return matched;
  }
  const desiredDemo =
    prefOpts.accountEnv === 'demo'
      ? true
      : prefOpts.accountEnv === 'real'
        ? false
        : typeof prefOpts.isVirtual === 'boolean'
          ? prefOpts.isVirtual
          : undefined;
  const desiredServer = (prefOpts.serverName || '').trim().toLowerCase();

  const matchesEnv = (s: AuthoritativeCfdAccountSnapshot, wantDemo: boolean) => {
    const isDemo = s.isVirtual === true || s.accountEnv === 'demo' || /demo/i.test(s.serverName || '');
    return isDemo === wantDemo;
  };

  if (desiredDemo !== undefined) {
    const envMatches = snapshots.filter((s) => matchesEnv(s, desiredDemo));
    if (envMatches.length > 0) {
      if (desiredServer) {
        const srvMatch = envMatches.find((s) => (s.serverName || '').trim().toLowerCase() === desiredServer);
        if (srvMatch) return srvMatch;
      }
      return [...envMatches].sort((a, b) => {
        const aFunded = a.allocatedBalance > 0 ? 1 : 0;
        const bFunded = b.allocatedBalance > 0 ? 1 : 0;
        if (aFunded !== bFunded) return bFunded - aFunded;
        const aRef = a.metat5AccountRef ? 1 : 0;
        const bRef = b.metat5AccountRef ? 1 : 0;
        if (aRef !== bRef) return bRef - aRef;
        return b.allocatedBalance - a.allocatedBalance;
      })[0];
    }
  }

  if (desiredServer) {
    const srvMatch = snapshots.find((s) => (s.serverName || '').trim().toLowerCase() === desiredServer);
    if (srvMatch) return srvMatch;
  }

  const ranked = [...snapshots].sort((a, b) => {
    const aReal = a.isVirtual === true || a.accountEnv === 'demo' ? 0 : 1;
    const bReal = b.isVirtual === true || b.accountEnv === 'demo' ? 0 : 1;
    if (aReal !== bReal) return bReal - aReal;
    const aFunded = a.allocatedBalance > 0 ? 1 : 0;
    const bFunded = b.allocatedBalance > 0 ? 1 : 0;
    if (aFunded !== bFunded) return bFunded - aFunded;
    const aRef = a.metat5AccountRef ? 1 : 0;
    const bRef = b.metat5AccountRef ? 1 : 0;
    if (aRef !== bRef) return bRef - aRef;
    return b.allocatedBalance - a.allocatedBalance;
  });
  return ranked[0] ?? null;
}

type S2SResult<T> =
  | { ok: true; configured: true; status: number; data: T }
  | { ok: false; configured: boolean; status: number; error: string };

const CIRCUIT_FAILURE_THRESHOLD = 5;
const CIRCUIT_OPEN_COOLDOWN_MS = 30_000;

export type CircuitBreakerState = 'closed' | 'open' | 'half_open';

function fillPath(template: string, params: Record<string, string>): string {
  let out = template;
  for (const [k, v] of Object.entries(params)) {
    out = out.replace(`{${k}}`, encodeURIComponent(v));
  }
  return out;
}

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

  /**
   * Emits ONLY the exact authoritative TradeDeriv v2 HMAC headers (no competing mirrors).
   */
  public buildSignedHeaders(
    method: string,
    exactPathWithQuery: string,
    rawBody: string,
    opts?: { secretOverride?: string; idempotencyKey?: string }
  ): Record<string, string> {
    const cfg = getTradeDerivS2SConfig();
    const secret = opts?.secretOverride?.trim() || resolveOutboundHmacSecret();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = generateS2SNonce();
    const signature = signTradeDerivS2SPayload({
      secret,
      timestamp,
      nonce,
      method,
      path: exactPathWithQuery,
      rawBody,
    });
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-MetaT5-Key-Id': cfg.keyId,
      'X-MetaT5-Timestamp': timestamp,
      'X-MetaT5-Nonce': nonce,
      'X-MetaT5-Signature': signature,
    };
    if (opts?.idempotencyKey) {
      headers['Idempotency-Key'] = opts.idempotencyKey;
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
    const baseUrl = resolveTradeDerivBaseUrl();
    const sso = resolveSsoConfig();
    if (sso.strictMode) {
      return Boolean(baseUrl && sso.sharedSecretConfigured);
    }
    return Boolean(baseUrl && sso.sharedSecretConfigured);
  }

  private async request<T>(params: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    query?: Record<string, string | number | boolean | undefined>;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
    secretOverride?: string;
    requireSsoSecret?: boolean;
  }): Promise<S2SResult<T>> {
    const cfg = getTradeDerivS2SConfig();
    const effectiveSecret =
      params.secretOverride !== undefined
        ? params.secretOverride.trim()
        : resolveOutboundHmacSecret();
    if (!cfg.baseUrl || effectiveSecret.length < 16) {
      return {
        ok: false,
        configured: false,
        status: 503,
        error: params.requireSsoSecret
          ? 'TRADEDERIV_BASE_URL and METAT5_SSO_SHARED_SECRET must be configured.'
          : 'TRADEDERIV_BASE_URL and METAT5_HMAC_SECRET must both be configured for live broker calls.',
      };
    }

    const baseOrigin = new URL(cfg.baseUrl).origin;
    const rawInputPath = params.path.startsWith('/') ? params.path : `/${params.path}`;
    const url = new URL(rawInputPath, cfg.baseUrl);
    if (url.origin !== baseOrigin) {
      return {
        ok: false,
        configured: true,
        status: 400,
        error: 'Refused cross-origin redirect path for TRADE DERIV S2S call.',
      };
    }

    let exactPathWithQuery: string;
    const hasQueryOverrides =
      params.query !== undefined &&
      Object.values(params.query).some((val) => val !== undefined && String(val).trim() !== '');
    if (hasQueryOverrides && params.query) {
      for (const [key, val] of Object.entries(params.query)) {
        if (val !== undefined && String(val).trim() !== '') {
          url.searchParams.set(key, String(val));
        }
      }
      exactPathWithQuery = `${url.pathname}${url.search}`;
    } else if (/^\/[^#]*$/.test(rawInputPath) && rawInputPath.includes('?')) {
      // Preserve exact query parameter ordering and encoding verbatim when already supplied in params.path
      exactPathWithQuery = rawInputPath;
    } else {
      exactPathWithQuery = `${url.pathname}${url.search}`;
    }
    const targetUrl = `${baseOrigin}${exactPathWithQuery}`;

    const isSafeToRetry = params.method === 'GET' || Boolean(params.idempotencyKey);
    const maxAttempts = isSafeToRetry ? 2 : 1;

    const cb = this.getCircuitState();
    if (cb.state === 'open') {
      return {
        ok: false,
        configured: true,
        status: 503,
        error: `TRADE DERIV circuit breaker open until ${cb.openUntil}. Retry shortly.`,
      };
    }

    const hasBody = params.method === 'POST' || params.method === 'PATCH';
    const rawBody = hasBody && params.body !== undefined ? JSON.stringify(params.body) : '';
    let lastError = 'TRADE DERIV S2S request failed.';
    let lastStatus = 502;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const res = await fetch(targetUrl, {
          method: params.method,
          headers: this.buildSignedHeaders(params.method, exactPathWithQuery, rawBody, {
            secretOverride: effectiveSecret,
            idempotencyKey: params.idempotencyKey,
          }),
          body: hasBody ? rawBody : undefined,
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

  // =========================================================================
  // Direct Customer Authentication & Stream Tokens
  // =========================================================================

  /**
   * POST /api/integrations/metat5/auth/verify-credentials
   * Sends exact TradeDeriv v2 payload: { email, password, accountRef?, isVirtual }.
   * Never logs or persists submitted plaintext passwords or exposes stream tokens to browsers.
   */
  public async verifyCustomerCredentials(params: {
    email: string;
    password: string;
    accountRef?: string;
    isVirtual?: boolean;
  }): Promise<
    | MappedTradeDerivLoginResult
    | { ok: false; configured: boolean; status: number; error: string }
  > {
    const cfg = getTradeDerivS2SConfig();
    if (!cfg.configured || !cfg.authLoginPath) {
      return {
        ok: false,
        configured: false,
        status: 503,
        error:
          'Direct TRADE DERIV credential login is not configured (set TRADEDERIV_BASE_URL and METAT5_HMAC_SECRET).',
      };
    }

    const result = await this.request<Record<string, any>>({
      method: 'POST',
      path: cfg.authLoginPath,
      body: {
        email: params.email.trim().toLowerCase(),
        password: params.password,
        ...(params.accountRef ? { accountRef: params.accountRef } : {}),
        isVirtual: params.isVirtual ?? false,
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

    const mapped = mapTradeDerivLoginResponse(result.data, params.email);
    if (!mapped.ok) {
      return { ok: false, configured: true, status: mapped.status, error: mapped.error };
    }

    return mapped.data;
  }

  private parseStreamTokenResponse(
    d: Record<string, any>
  ): ({ ok: true } & MappedTradeDerivStreamGrant) | { ok: false; configured: boolean; status: number; error: string } {
    const streamObj =
      d.stream && typeof d.stream === 'object' && !Array.isArray(d.stream)
        ? (d.stream as Record<string, unknown>)
        : d;
    const token = readOptionalString(streamObj.token ?? streamObj.streamToken);
    if (!token || token.length < 16) {
      return {
        ok: false,
        configured: true,
        status: 502,
        error: 'TRADE DERIV stream token response missing valid short-lived stream JWT.',
      };
    }
    const expiresInSec = readOptionalFiniteNumber(
      streamObj.expiresInSeconds ?? streamObj.expiresIn ?? streamObj.expires_in
    );
    return {
      ok: true,
      token,
      wsUrl: readOptionalString(streamObj.wsUrl),
      expiresAt: readOptionalString(streamObj.expiresAt),
      expiresInSeconds:
        expiresInSec !== undefined && expiresInSec > 0 ? Math.floor(expiresInSec) : STREAM_JWT_TTL_SECONDS,
    };
  }

  /**
   * POST /api/integrations/metat5/stream/token
   * Acquires a short-lived HS256 stream JWT from TradeDeriv (never mints locally).
   */
  public async requestStreamToken(params: {
    externalUserId: string;
    accountRef?: string;
    metat5AccountRef?: string;
    cfdAccountId?: string;
    accountNumber?: string;
  }) {
    const cfg = getTradeDerivS2SConfig();
    if (!cfg.configured) {
      return {
        ok: false as const,
        configured: false,
        status: 503,
        error: 'TRADEDERIV_BASE_URL and METAT5_HMAC_SECRET must be configured to request stream tokens.',
      };
    }

    const rawRef = params.metat5AccountRef || params.accountRef;
    const refCheck = rawRef
      ? validateMetat5AccountRef(rawRef, { externalUserId: params.externalUserId })
      : null;
    const validRef = refCheck && refCheck.ok ? refCheck.value : undefined;
    const result = await this.request<Record<string, any>>({
      method: 'POST',
      path: cfg.streamTokenPath,
      body: {
        externalUserId: params.externalUserId,
        userId: params.externalUserId,
        ...(validRef ? { accountRef: validRef, metat5AccountRef: validRef, metat5_account_ref: validRef } : {}),
        ...(params.cfdAccountId ? { cfdAccountId: params.cfdAccountId } : {}),
        ...(params.accountNumber ? { accountNumber: params.accountNumber } : {}),
      },
    });
    if (!result.ok) return result;
    return this.parseStreamTokenResponse(result.data);
  }

  /** POST /api/integrations/metat5/accounts/:accountRef/stream-token */
  public async requestAccountStreamToken(accountRef: string, payload?: Record<string, unknown>) {
    const result = await this.request<Record<string, any>>({
      method: 'POST',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountStreamToken, { accountRef }),
      body: payload ?? {},
    });
    if (!result.ok) return result;
    return this.parseStreamTokenResponse(result.data);
  }

  // =========================================================================
  // Service Status, Config & SSO Lifecycle
  // =========================================================================

  /** GET /api/integrations/metat5/status */
  public async getStatus() {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.status,
    });
  }

  /** POST /api/integrations/metat5/status */
  public async updateStatus(payload: Record<string, unknown>, idempotencyKey?: string) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.status,
      body: payload,
      idempotencyKey,
    });
  }

  /** GET /api/integrations/metat5/config */
  public async getConfig() {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.config,
    });
  }

  /** POST /api/integrations/metat5/sso/tickets */
  public async createSsoTicket(payload: Record<string, unknown>, idempotencyKey?: string) {
    const sso = resolveSsoConfig();
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.ssoTickets,
      body: payload,
      idempotencyKey,
      secretOverride: sso.sharedSecret || '',
      requireSsoSecret: true,
    });
  }

  /** POST /api/integrations/metat5/sso/tickets/:ticketId/revoke */
  public async revokeSsoTicket(ticketId: string, payload?: Record<string, unknown>, idempotencyKey?: string) {
    const sso = resolveSsoConfig();
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.ssoTicketRevoke, { ticketId }),
      body: payload ?? {},
      idempotencyKey,
      secretOverride: sso.sharedSecret || '',
      requireSsoSecret: true,
    });
  }

  /** POST /api/integrations/metat5/sso/revoke */
  public async revokeSsoSession(payload: Record<string, unknown>, idempotencyKey?: string) {
    const sso = resolveSsoConfig();
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.ssoRevoke,
      body: payload,
      idempotencyKey,
      secretOverride: sso.sharedSecret || '',
      requireSsoSecret: true,
    });
  }

  /**
   * POST /api/integrations/metat5/sso/redeem
   * Strictly requires METAT5_SSO_SHARED_SECRET (never silently substitutes METAT5_HMAC_SECRET or TRADE_DERIV_S2S_SECRET).
   */
  public async redeemSsoCode(params: {
    ssoCode: string;
    state?: string | null;
  }): Promise<RedeemedSsoCodeResult | { ok: false; status: number; error: string }> {
    const sso = resolveSsoConfig();
    const result = await this.request<Record<string, any>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.ssoRedeem,
      body: {
        sso_code: params.ssoCode,
        ...(params.state ? { state: params.state } : {}),
        audience: sso.audience ?? undefined,
        issuer: sso.issuer ?? undefined,
      },
      secretOverride: sso.sharedSecret || '',
      requireSsoSecret: true,
    });

    if (!result.ok) {
      return { ok: false, status: result.status, error: result.error };
    }

    const d = result.data;
    const userObj = d.user && typeof d.user === 'object' ? d.user : d;
    const externalUserId = String(
      userObj.userId ?? userObj.externalUserId ?? userObj.external_user_id ?? userObj.sub ?? userObj.id ?? ''
    ).trim();
    const email = String(userObj.email ?? d.email ?? '').trim().toLowerCase();
    if (!externalUserId || !email) {
      return {
        ok: false,
        status: 502,
        error: 'TRADE DERIV SSO redemption response missing required user identifier or email.',
      };
    }

    const claimIssuer = readOptionalString(d.iss ?? d.issuer) ?? null;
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

    const stateEcho = readOptionalString(d.state) ?? null;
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
      readOptionalString(userObj.fullName ?? userObj.full_name ?? userObj.name) ??
      (email.split('@')[0] || 'TRADE DERIV Trader');
    const acctObj =
      d.snapshot && typeof d.snapshot === 'object' && !Array.isArray(d.snapshot)
        ? (d.snapshot as Record<string, unknown>)
        : d.primaryAccount && typeof d.primaryAccount === 'object' && !Array.isArray(d.primaryAccount)
          ? (d.primaryAccount as Record<string, unknown>)
          : d.primary_account && typeof d.primary_account === 'object' && !Array.isArray(d.primary_account)
            ? (d.primary_account as Record<string, unknown>)
            : d.account && typeof d.account === 'object' && !Array.isArray(d.account)
              ? (d.account as Record<string, unknown>)
              : {};

    const rawLeverage = readOptionalFiniteNumber(acctObj.leverage ?? d.leverage ?? userObj.leverage);
    const currencyRaw = readOptionalString(acctObj.currency ?? d.currency ?? userObj.currency);
    const rawRefCandidate = readOptionalString(
      acctObj.metat5AccountRef ??
        acctObj.metat5_account_ref ??
        d.metat5AccountRef ??
        d.metat5_account_ref ??
        acctObj.accountRef ??
        acctObj.account_ref ??
        d.accountRef ??
        d.account_ref
    );
    const refCheck = rawRefCandidate
      ? validateMetat5AccountRef(rawRefCandidate, { externalUserId })
      : null;
    const validMetat5Ref = refCheck && refCheck.ok ? refCheck.value : undefined;
    const cfdAccountId = readOptionalString(
      acctObj.cfdAccountId ?? acctObj.cfd_account_id ?? d.cfdAccountId ?? d.cfd_account_id
    );
    const accountNumber = readOptionalString(
      acctObj.accountNumber ?? acctObj.account_number ?? acctObj.login ?? d.accountNumber ?? d.account_number
    );
    const serverName = readOptionalString(
      acctObj.serverName ?? acctObj.server_name ?? acctObj.server ?? d.serverName ?? d.server_name ?? d.server
    );
    const serverRegion = readOptionalString(
      acctObj.serverRegion ??
        acctObj.server_region ??
        acctObj.accessServer ??
        acctObj.access_server ??
        acctObj.region ??
        d.serverRegion ??
        d.server_region ??
        d.region
    );
    const marginMode = readOptionalString(
      acctObj.marginMode ?? acctObj.margin_mode ?? d.marginMode ?? d.margin_mode
    );
    const rawIsVirtual =
      typeof acctObj.isVirtual === 'boolean'
        ? acctObj.isVirtual
        : typeof acctObj.is_virtual === 'boolean'
          ? acctObj.is_virtual
          : typeof d.isVirtual === 'boolean'
            ? d.isVirtual
            : typeof d.is_virtual === 'boolean'
              ? d.is_virtual
              : undefined;
    const rawEnvStr = String(
      acctObj.accountEnv ?? acctObj.account_env ?? acctObj.accountType ?? acctObj.account_type ?? d.accountEnv ?? d.account_env ?? ''
    )
      .trim()
      .toLowerCase();
    const accountEnv: 'real' | 'demo' | undefined =
      rawIsVirtual === true || rawEnvStr === 'demo'
        ? 'demo'
        : rawIsVirtual === false || rawEnvStr === 'real'
          ? 'real'
          : undefined;
    const round2 = (val: unknown): number | undefined => {
      const n = readOptionalFiniteNumber(val);
      return n !== undefined ? Number(n.toFixed(2)) : undefined;
    };
    const allocatedBalance = round2(
      acctObj.allocatedBalance ??
        acctObj.allocated_balance ??
        acctObj.cfdBalance ??
        acctObj.cfd_balance ??
        acctObj.balance ??
        d.allocatedBalance ??
        d.allocated_balance ??
        d.balance
    );
    const equity = round2(acctObj.equity ?? d.equity);
    const margin = round2(
      acctObj.usedMargin ?? acctObj.used_margin ?? acctObj.margin ?? d.usedMargin ?? d.used_margin ?? d.margin
    );
    const marginReserved = round2(
      acctObj.reservedMargin ?? acctObj.reserved_margin ?? d.reservedMargin ?? d.reserved_margin ?? margin
    );
    const freeMargin = round2(
      acctObj.freeMargin ?? acctObj.free_margin ?? d.freeMargin ?? d.free_margin
    );
    const withdrawableAmount = round2(
      acctObj.withdrawableAmount ??
        acctObj.withdrawable_amount ??
        acctObj.availableBalance ??
        acctObj.available_balance ??
        d.withdrawableAmount ??
        d.withdrawable_amount ??
        d.availableBalance ??
        d.available_balance ??
        freeMargin
    );
    const marginLevel = round2(
      acctObj.marginLevel ?? acctObj.margin_level ?? d.marginLevel ?? d.margin_level
    );
    const parsedAccounts = extractAccountSnapshotsFromPayload(d, externalUserId);
    const explicitIdentityKey = validMetat5Ref ?? cfdAccountId ?? accountNumber;
    const explicitDemoRequested = rawIsVirtual === true || accountEnv === 'demo';
    const hasFundedRealInList = parsedAccounts.some(
      (s) => s.isVirtual !== true && s.accountEnv !== 'demo' && s.allocatedBalance > 0
    );
    const preferUnfundedRealPlaceholder =
      !explicitDemoRequested &&
      (allocatedBalance === undefined || allocatedBalance === 0) &&
      hasFundedRealInList;
    const primaryFromList = pickBestAccountSnapshot(parsedAccounts, {
      preferredAccountRef: preferUnfundedRealPlaceholder ? undefined : explicitIdentityKey,
      accountEnv: preferUnfundedRealPlaceholder ? 'real' : accountEnv,
      isVirtual: preferUnfundedRealPlaceholder ? false : rawIsVirtual,
      serverName: preferUnfundedRealPlaceholder ? undefined : serverName,
    });
    const listMatchedExactRef = Boolean(
      primaryFromList &&
        explicitIdentityKey &&
        !preferUnfundedRealPlaceholder &&
        (primaryFromList.metat5AccountRef === explicitIdentityKey ||
          primaryFromList.accountRef === explicitIdentityKey ||
          primaryFromList.cfdAccountId === explicitIdentityKey ||
          primaryFromList.accountNumber === explicitIdentityKey)
    );
    const primaryFromListIsDemo = Boolean(
      primaryFromList &&
        (primaryFromList.isVirtual === true ||
          primaryFromList.accountEnv === 'demo' ||
          /demo/i.test(primaryFromList.serverName || ''))
    );
    // Preserve an explicitly returned Demo account (even with 0.00 balance!) or funded exact ref match;
    // never let a funded Real account replace an explicit Demo handoff, while preferring funded Real
    // over an unfunded 0.00 Real placeholder.
    const usePrimaryFromList =
      Boolean(primaryFromList) &&
      (listMatchedExactRef ||
        (preferUnfundedRealPlaceholder && !primaryFromListIsDemo) ||
        (explicitDemoRequested && primaryFromListIsDemo && (allocatedBalance === undefined || !validMetat5Ref)) ||
        (!explicitDemoRequested &&
          !validMetat5Ref &&
          (Boolean(primaryFromList?.metat5AccountRef) || allocatedBalance === undefined)));
    const chosenList = usePrimaryFromList && primaryFromList ? primaryFromList : null;

    const resolvedPrimaryRef = chosenList
      ? chosenList.metat5AccountRef ?? validMetat5Ref
      : validMetat5Ref ?? (!explicitDemoRequested || primaryFromListIsDemo ? primaryFromList?.metat5AccountRef : undefined);
    const resolvedCfdAccountId = chosenList
      ? chosenList.cfdAccountId ?? cfdAccountId
      : cfdAccountId ?? primaryFromList?.cfdAccountId;
    const resolvedAccountNumber = chosenList
      ? chosenList.accountNumber ?? accountNumber
      : accountNumber ?? primaryFromList?.accountNumber;
    const resolvedAccountName = chosenList
      ? chosenList.accountName ?? readOptionalString(acctObj.accountName ?? acctObj.account_name ?? acctObj.label)
      : readOptionalString(acctObj.accountName ?? acctObj.account_name ?? acctObj.label) ?? primaryFromList?.accountName;
    const resolvedServerName = chosenList
      ? chosenList.serverName ?? serverName
      : serverName ?? primaryFromList?.serverName;
    const resolvedServerRegion = chosenList
      ? chosenList.serverRegion ?? serverRegion
      : serverRegion ?? primaryFromList?.serverRegion;
    const resolvedMarginMode = chosenList
      ? chosenList.marginMode ?? marginMode
      : marginMode ?? primaryFromList?.marginMode;
    const resolvedAccountEnv = chosenList
      ? chosenList.accountEnv ?? accountEnv
      : accountEnv ?? primaryFromList?.accountEnv;
    const resolvedIsVirtual = chosenList
      ? chosenList.isVirtual ?? rawIsVirtual
      : rawIsVirtual ?? primaryFromList?.isVirtual;
    const resolvedCurrency = chosenList
      ? chosenList.currency ?? (currencyRaw ? currencyRaw.toUpperCase().slice(0, 8) : undefined)
      : (currencyRaw ? currencyRaw.toUpperCase().slice(0, 8) : undefined) ?? primaryFromList?.currency;
    const resolvedLeverage = chosenList
      ? chosenList.leverage ?? (rawLeverage !== undefined && rawLeverage > 0 ? Math.min(2000, Math.floor(rawLeverage)) : undefined)
      : (rawLeverage !== undefined && rawLeverage > 0 ? Math.min(2000, Math.floor(rawLeverage)) : undefined) ?? primaryFromList?.leverage;
    const resolvedBalance = chosenList
      ? chosenList.allocatedBalance
      : allocatedBalance !== undefined && allocatedBalance >= 0
        ? allocatedBalance
        : primaryFromList?.allocatedBalance;
    const resolvedEquity = chosenList
      ? chosenList.equity ?? chosenList.allocatedBalance
      : equity ?? primaryFromList?.equity;
    const resolvedMargin = chosenList
      ? chosenList.usedMargin ?? chosenList.reservedMargin ?? (margin !== undefined && margin >= 0 ? margin : undefined)
      : margin !== undefined && margin >= 0 ? margin : primaryFromList?.usedMargin;
    const resolvedFreeMargin = chosenList
      ? chosenList.freeMargin ?? chosenList.availableBalance ?? freeMargin
      : freeMargin ?? primaryFromList?.freeMargin;
    const resolvedMarginLevel = chosenList
      ? chosenList.marginLevel ?? marginLevel
      : marginLevel ?? primaryFromList?.marginLevel;
    const resolvedWithdrawable = chosenList
      ? chosenList.availableBalance ?? chosenList.freeMargin ?? withdrawableAmount
      : withdrawableAmount !== undefined && withdrawableAmount >= 0
        ? withdrawableAmount
        : primaryFromList?.availableBalance;
    const resolvedMarginReserved = chosenList
      ? chosenList.reservedMargin ?? chosenList.usedMargin ?? marginReserved
      : marginReserved !== undefined && marginReserved >= 0
        ? marginReserved
        : primaryFromList?.reservedMargin;

    return {
      ok: true,
      externalUserId,
      email,
      fullName,
      currency: resolvedCurrency,
      leverage: resolvedLeverage,
      accountRef: resolvedPrimaryRef,
      metat5AccountRef: resolvedPrimaryRef,
      cfdAccountId: resolvedCfdAccountId,
      accountNumber: resolvedAccountNumber,
      accountName: resolvedAccountName,
      serverName: resolvedServerName,
      serverRegion: resolvedServerRegion,
      marginMode: resolvedMarginMode,
      isVirtual:
        resolvedIsVirtual ?? (resolvedAccountEnv === 'demo' ? true : resolvedAccountEnv === 'real' ? false : undefined),
      accountEnv: resolvedAccountEnv,
      allocatedBalance: resolvedBalance,
      equity: resolvedEquity,
      margin: resolvedMargin,
      freeMargin: resolvedFreeMargin,
      marginLevel: resolvedMarginLevel,
      withdrawableAmount: resolvedWithdrawable,
      marginReserved: resolvedMarginReserved,
      accounts: parsedAccounts.length > 0 ? parsedAccounts : undefined,
      issuer: claimIssuer,
      audience: audList.length > 0 ? audList.join(',') : null,
      expiresAt: expiresAtIso,
      stateEcho,
    };
  }

  // =========================================================================
  // Instruments, Quotes & Candles (Broker Catalog / Sync)
  // =========================================================================

  /** GET /api/integrations/metat5/instruments */
  public async getInstruments(query?: Record<string, string | number | boolean | undefined>) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.instruments,
      query,
    });
  }

  /** GET /api/integrations/metat5/instruments/:symbol */
  public async getInstrument(symbol: string) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.instrumentBySymbol, { symbol }),
    });
  }

  /** GET /api/integrations/metat5/quotes */
  public async getQuotes(query?: Record<string, string | number | boolean | undefined>) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.quotes,
      query,
    });
  }

  /** GET /api/integrations/metat5/candles */
  public async getCandles(query?: Record<string, string | number | boolean | undefined>) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.candles,
      query,
    });
  }

  // =========================================================================
  // Accounts & Snapshots
  // =========================================================================

  /** GET /api/integrations/metat5/accounts */
  public async listAccounts(query?: Record<string, string | number | boolean | undefined>) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.accounts,
      query,
    });
  }

  /** GET /api/integrations/metat5/accounts/:accountRef */
  public async getAccountByRef(accountRef: string) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountByRef, { accountRef }),
    });
  }

  /** GET /api/integrations/metat5/accounts/by-user/:externalUserId */
  public async getAccountByUser(externalUserId: string) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountByUser, { externalUserId }),
    });
  }

  /** GET /api/integrations/metat5/accounts/:accountRef/snapshot */
  public async getAccountSnapshot(accountRef: string) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountSnapshot, { accountRef }),
    });
  }

  /**
   * Fetches all authoritative CFD account snapshots for an externalUserId
   * (GET /api/integrations/metat5/accounts/by-user/:externalUserId).
   * Fails closed if no valid numeric CFD balance is present. Never fabricates balances.
   */
  public async fetchAuthoritativeCfdAccounts(
    externalUserId: string,
    preferredAccountRef?: string
  ): Promise<
    | {
        ok: true;
        configured: true;
        accounts: AuthoritativeCfdAccountSnapshot[];
        primary: AuthoritativeCfdAccountSnapshot;
      }
    | { ok: false; configured: boolean; status: number; error: string }
  > {
    const path = fillPath(getTradeDerivS2SConfig().balancePath, { externalUserId });
    const result = await this.request<Record<string, any>>({
      method: 'GET',
      path,
    });
    if (!result.ok) {
      return { ok: false, configured: result.configured, status: result.status, error: result.error };
    }
    const snapshots = extractAccountSnapshotsFromPayload(result.data, externalUserId);
    const primary = pickBestAccountSnapshot(snapshots, preferredAccountRef);
    if (!primary || snapshots.length === 0) {
      return {
        ok: false,
        configured: true,
        status: 502,
        error: 'TRADE DERIV response missing valid numeric CFD balance.',
      };
    }
    return { ok: true, configured: true, accounts: snapshots, primary };
  }

  /**
   * Fetches authoritative CFD account snapshot by externalUserId
   * (GET /api/integrations/metat5/accounts/by-user/:externalUserId)
   * or by accountRef snapshot when provided. Never fabricates balances.
   */
  public async fetchAuthoritativeCfdAccount(
    externalUserId: string,
    accountRef?: string
  ): Promise<
    | {
        ok: true;
        configured: true;
        snapshot: AuthoritativeCfdAccountSnapshot;
        accounts?: AuthoritativeCfdAccountSnapshot[];
      }
    | { ok: false; configured: boolean; status: number; error: string }
  > {
    const path = accountRef
      ? fillPath(CANONICAL_TRADE_DERIV_PATHS.accountSnapshot, { accountRef })
      : fillPath(getTradeDerivS2SConfig().balancePath, { externalUserId });

    const result = await this.request<Record<string, any>>({
      method: 'GET',
      path,
    });

    if (!result.ok) {
      return { ok: false, configured: result.configured, status: result.status, error: result.error };
    }

    const snapshots = extractAccountSnapshotsFromPayload(result.data, externalUserId);
    const selected = pickBestAccountSnapshot(snapshots, accountRef);
    if (!selected) {
      return {
        ok: false,
        configured: true,
        status: 502,
        error: 'TRADE DERIV response missing valid numeric CFD balance.',
      };
    }

    return {
      ok: true,
      configured: true,
      snapshot: selected,
      accounts: snapshots.length > 0 ? snapshots : undefined,
    };
  }

  // =========================================================================
  // Trading Operations (Broker-Authoritative with Idempotency-Key)
  // =========================================================================

  /** GET /api/integrations/metat5/accounts/:accountRef/positions */
  public async fetchPositions(accountRef: string) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountPositions, { accountRef }),
    });
  }

  /** GET /api/integrations/metat5/accounts/:accountRef/orders */
  public async fetchOrders(accountRef: string) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountOrders, { accountRef }),
    });
  }

  /** POST /api/integrations/metat5/accounts/:accountRef/orders */
  public async createOrder(
    accountRef: string,
    payload: Record<string, unknown>,
    idempotencyKey: string
  ) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountOrders, { accountRef }),
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** PATCH /api/integrations/metat5/accounts/:accountRef/orders/:orderId */
  public async modifyOrder(
    accountRef: string,
    orderId: string,
    payload: Record<string, unknown>,
    idempotencyKey: string
  ) {
    return this.request<Record<string, unknown>>({
      method: 'PATCH',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountOrderById, { accountRef, orderId }),
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** POST /api/integrations/metat5/accounts/:accountRef/orders/:orderId/cancel */
  public async cancelOrder(
    accountRef: string,
    orderId: string,
    payload: Record<string, unknown>,
    idempotencyKey: string
  ) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountOrderCancel, { accountRef, orderId }),
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** PATCH /api/integrations/metat5/accounts/:accountRef/positions/:positionId */
  public async modifyPosition(
    accountRef: string,
    positionId: string,
    payload: Record<string, unknown>,
    idempotencyKey: string
  ) {
    return this.request<Record<string, unknown>>({
      method: 'PATCH',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountPositionById, { accountRef, positionId }),
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** POST /api/integrations/metat5/accounts/:accountRef/positions/:positionId/close */
  public async closePosition(
    accountRef: string,
    positionId: string,
    payload: Record<string, unknown>,
    idempotencyKey: string
  ) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountPositionClose, { accountRef, positionId }),
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** GET /api/integrations/metat5/accounts/:accountRef/deals */
  public async fetchDeals(accountRef: string, query?: Record<string, string | number | undefined>) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountDeals, { accountRef }),
      query,
    });
  }

  /** GET /api/integrations/metat5/accounts/:accountRef/events (or TRADE_DERIV_EVENTS_PATH override) */
  public async fetchEventsSince(accountRef: string, afterSeq: number, limit = 100) {
    const refCheck = validateMetat5AccountRef(accountRef);
    if (!refCheck.ok) {
      return {
        ok: false as const,
        configured: true,
        status: 422,
        error: `Invalid accountRef for event synchronization: ${refCheck.reason}.`,
      };
    }
    const cfg = getTradeDerivS2SConfig();
    const template = cfg.eventsPath || CANONICAL_TRADE_DERIV_PATHS.accountEvents;
    const usesPathTemplate = template.includes('{accountRef}');
    const path = usesPathTemplate
      ? fillPath(template, { accountRef: refCheck.value })
      : template;
    const safeSeq = Math.max(0, Math.floor(Number.isFinite(afterSeq) ? afterSeq : 0));
    const safeLimit = Math.min(200, Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 100)));
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path,
      query: {
        ...(!usesPathTemplate ? { accountRef: refCheck.value } : {}),
        sinceSeq: safeSeq,
        afterSeq: safeSeq,
        limit: safeLimit,
      },
    });
  }

  /** POST /api/integrations/metat5/accounts/:accountRef/risk-check */
  public async riskCheck(accountRef: string, payload: Record<string, unknown>) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.accountRiskCheck, { accountRef }),
      body: payload,
    });
  }

  // =========================================================================
  // Rollover, Allocations, Withdrawals, Margin Sync, Reconcile & Ledger
  // =========================================================================

  /** POST /api/integrations/metat5/rollover/swap */
  public async triggerRolloverSwap(payload: Record<string, unknown>, idempotencyKey: string) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.rolloverSwap,
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** POST /api/integrations/metat5/allocations */
  public async createAllocation(payload: Record<string, unknown>, idempotencyKey: string) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.allocations,
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** POST /api/integrations/metat5/withdrawals */
  public async createWithdrawal(payload: Record<string, unknown>, idempotencyKey: string) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: CANONICAL_TRADE_DERIV_PATHS.withdrawals,
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** POST /api/integrations/metat5/accounts/:accountRef/margin-sync */
  public async syncMargin(
    accountRef: string,
    payload: Record<string, unknown>,
    idempotencyKey?: string
  ) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.marginSync, { accountRef }),
      body: payload,
      idempotencyKey,
    });
  }

  /** POST /api/integrations/metat5/accounts/:accountRef/reconcile */
  public async reconcile(
    accountRef: string,
    payload: Record<string, unknown>,
    idempotencyKey: string
  ) {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: fillPath(CANONICAL_TRADE_DERIV_PATHS.reconcile, { accountRef }),
      body: { ...payload, idempotencyKey },
      idempotencyKey,
    });
  }

  /** GET /api/integrations/metat5/ledger */
  public async fetchLedger(query?: Record<string, string | number | undefined>) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.ledger,
      query,
    });
  }

  /** GET /api/integrations/metat5/reconciliation/reports */
  public async fetchReconciliationReports(query?: Record<string, string | number | undefined>) {
    return this.request<Record<string, unknown>>({
      method: 'GET',
      path: CANONICAL_TRADE_DERIV_PATHS.reconciliationReports,
      query,
    });
  }

  /** Routes allocation/withdrawal transfers to exact /allocations or /withdrawals endpoints. */
  public async requestFundsTransfer(payload: {
    externalUserId: string;
    customerRef?: string;
    direction: 'allocation_in' | 'withdrawal_out';
    amount: number;
    currency: string;
    idempotencyKey: string;
    accountRef?: string;
    metat5AccountRef?: string;
    sourceAccountRef?: string;
    destinationAccountRef?: string;
    cfdAccountId?: string;
    accountNumber?: string;
    accountEnv?: 'real' | 'demo';
    notes?: string;
  }) {
    const resolvedMetat5Ref = (payload.metat5AccountRef || payload.accountRef || '').trim() || undefined;
    const wireBody: Record<string, unknown> = {
      externalUserId: payload.externalUserId,
      customerRef: payload.customerRef || payload.externalUserId,
      customer_ref: payload.customerRef || payload.externalUserId,
      direction: payload.direction,
      amount: payload.amount,
      currency: payload.currency,
      idempotencyKey: payload.idempotencyKey,
      ...(resolvedMetat5Ref
        ? {
            accountRef: resolvedMetat5Ref,
            account_ref: resolvedMetat5Ref,
            metat5AccountRef: resolvedMetat5Ref,
            metat5_account_ref: resolvedMetat5Ref,
          }
        : {}),
      ...(payload.sourceAccountRef
        ? { sourceAccountRef: payload.sourceAccountRef, source_account_ref: payload.sourceAccountRef }
        : {}),
      ...(payload.destinationAccountRef
        ? {
            destinationAccountRef: payload.destinationAccountRef,
            destination_account_ref: payload.destinationAccountRef,
          }
        : {}),
      ...(payload.cfdAccountId
        ? { cfdAccountId: payload.cfdAccountId, cfd_account_id: payload.cfdAccountId }
        : {}),
      ...(payload.accountNumber
        ? { accountNumber: payload.accountNumber, account_number: payload.accountNumber }
        : {}),
      ...(payload.accountEnv ? { accountEnv: payload.accountEnv, account_env: payload.accountEnv } : {}),
      ...(payload.notes ? { notes: payload.notes } : {}),
    };
    if (payload.direction === 'allocation_in') {
      return this.createAllocation(wireBody, payload.idempotencyKey);
    }
    return this.createWithdrawal(wireBody, payload.idempotencyKey);
  }

  /**
   * Resolves missing persistent account references through the authoritative TRADE DERIV
   * account synchronization API without guessing or inserting placeholders.
   */
  public async resolveAuthoritativeAccountRefs(params: {
    externalUserId: string;
    metat5AccountRef?: string | null;
    cfdAccountId?: string | null;
    accountNumber?: string | null;
    walletAccountRef?: string | null;
  }): Promise<
    | {
        ok: true;
        snapshot: AuthoritativeCfdAccountSnapshot | null;
        customerRef: string;
        metat5AccountRef: string;
        cfdAccountId?: string;
        accountNumber?: string;
        walletAccountRef?: string;
      }
    | { ok: false; configured: boolean; status: number; error: string }
  > {
    const cleanRefRaw = (params.metat5AccountRef || '').trim();
    const localRefCheck = cleanRefRaw
      ? validateMetat5AccountRef(cleanRefRaw, { externalUserId: params.externalUserId })
      : null;
    const cleanRef = localRefCheck && localRefCheck.ok ? localRefCheck.value : '';
    const cleanWalletRef = (params.walletAccountRef || '').trim();
    const fetched = await this.fetchAuthoritativeCfdAccount(
      params.externalUserId,
      cleanRef || undefined
    );

    if (!fetched.ok) {
      if (!fetched.configured) {
        return fetched;
      }
      if (cleanRef) {
        return {
          ok: true,
          snapshot: null,
          customerRef: params.externalUserId,
          metat5AccountRef: cleanRef,
          cfdAccountId: (params.cfdAccountId || '').trim() || undefined,
          accountNumber: (params.accountNumber || '').trim() || undefined,
          walletAccountRef: cleanWalletRef || undefined,
        };
      }
      return {
        ok: false,
        configured: fetched.configured,
        status: fetched.status,
        error: `Unable to resolve metat5_account_ref from TRADE DERIV: ${fetched.error}`,
      };
    }

    const snap = fetched.snapshot;
    const remoteRefCandidate = (snap.metat5AccountRef || snap.accountRef || cleanRef || '').trim();
    const remoteRefCheck = validateMetat5AccountRef(remoteRefCandidate, {
      externalUserId: params.externalUserId,
    });
    if (!remoteRefCheck.ok) {
      return {
        ok: false,
        configured: true,
        status: 422,
        error:
          `TRADE DERIV account synchronization returned invalid or missing metat5_account_ref (${remoteRefCheck.reason}). Sync required before transfer.`,
      };
    }
    const resolvedMetat5Ref = remoteRefCheck.value;

    return {
      ok: true,
      snapshot: snap,
      customerRef: (snap.customerRef || params.externalUserId).trim(),
      metat5AccountRef: resolvedMetat5Ref,
      cfdAccountId: (snap.cfdAccountId || params.cfdAccountId || '').trim() || undefined,
      accountNumber: (snap.accountNumber || params.accountNumber || '').trim() || undefined,
      walletAccountRef: (snap.walletAccountRef || cleanWalletRef || '').trim() || undefined,
    };
  }

  /**
   * Fail-closed authoritative transfer wrapper requiring resolved customerRef,
   * metat5AccountRef, sourceAccountRef, destinationAccountRef, amount, currency,
   * and idempotencyKey before submitting to TRADE DERIV.
   */
  public async executeAuthoritativeTransfer(params: {
    externalUserId: string;
    customerRef?: string;
    direction: 'allocation_in' | 'withdrawal_out';
    amount: number;
    currency: string;
    idempotencyKey: string;
    metat5AccountRef?: string | null;
    sourceAccountRef?: string | null;
    destinationAccountRef?: string | null;
    cfdAccountId?: string | null;
    accountNumber?: string | null;
    accountEnv?: 'real' | 'demo';
    notes?: string;
  }) {
    if (!Number.isFinite(params.amount) || params.amount <= 0) {
      return {
        ok: false as const,
        configured: true,
        status: 400,
        error: 'Transfer amount must be strictly positive.',
      };
    }
    const cleanCurrency = (params.currency || '').trim().toUpperCase();
    if (!cleanCurrency || cleanCurrency.length > 8) {
      return {
        ok: false as const,
        configured: true,
        status: 400,
        error: 'A valid currency code is required.',
      };
    }
    const cleanIdem = (params.idempotencyKey || '').trim();
    if (cleanIdem.length < 8) {
      return {
        ok: false as const,
        configured: true,
        status: 400,
        error: 'A valid Idempotency-Key (minimum 8 characters) is required.',
      };
    }
    const resolvedMetat5Ref = (params.metat5AccountRef || '').trim();
    const resolvedSourceRef = (params.sourceAccountRef || '').trim();
    const resolvedDestRef = (params.destinationAccountRef || '').trim();
    const resolvedCustomerRef = (params.customerRef || params.externalUserId || '').trim();

    if (!resolvedCustomerRef || !resolvedMetat5Ref || !resolvedSourceRef || !resolvedDestRef) {
      const missing: string[] = [];
      if (!resolvedCustomerRef) missing.push('customer_ref');
      if (!resolvedMetat5Ref) missing.push('metat5_account_ref');
      if (!resolvedSourceRef) missing.push('source_account_ref');
      if (!resolvedDestRef) missing.push('destination_account_ref');
      return {
        ok: false as const,
        configured: true,
        status: 422,
        error: `Transfer rejected: missing required persistent account reference(s): ${missing.join(', ')}.`,
      };
    }
    const refCheck = validateMetat5AccountRef(resolvedMetat5Ref, {
      externalUserId: params.externalUserId,
    });
    if (!refCheck.ok) {
      return {
        ok: false as const,
        configured: true,
        status: 422,
        error: `Transfer rejected: ${refCheck.reason}.`,
      };
    }

    return this.requestFundsTransfer({
      externalUserId: params.externalUserId,
      customerRef: resolvedCustomerRef,
      direction: params.direction,
      amount: Number(params.amount.toFixed(2)),
      currency: cleanCurrency,
      idempotencyKey: cleanIdem,
      accountRef: resolvedMetat5Ref,
      metat5AccountRef: resolvedMetat5Ref,
      sourceAccountRef: resolvedSourceRef,
      destinationAccountRef: resolvedDestRef,
      cfdAccountId: (params.cfdAccountId || '').trim() || undefined,
      accountNumber: (params.accountNumber || '').trim() || undefined,
      accountEnv: params.accountEnv,
      notes: params.notes,
    });
  }

  /** POST /api/integrations/metat5/accounts/:accountRef/reconcile */
  public async notifyTradeSettlement(payload: {
    idempotencyKey: string;
    externalUserId: string;
    accountNumber: string;
    accountRef?: string;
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
    const refCheck = validateMetat5AccountRef(payload.accountRef, {
      externalUserId: payload.externalUserId,
    });
    if (!refCheck.ok) {
      return {
        ok: false,
        configured: true,
        error: `Trade settlement notification skipped: ${refCheck.reason}.`,
      };
    }
    const result = await this.reconcile(refCheck.value, payload, payload.idempotencyKey);
    if (!result.ok) {
      return { ok: false, configured: result.configured, error: result.error };
    }
    return { ok: true, configured: true };
  }
}

export const tradeDerivClient = new TradeDerivS2SClient();
