import { WebSocket } from 'ws';
import { z } from 'zod';
import { store } from './store.ts';
import { tradeDerivClient, validateMetat5AccountRef } from './tradeDerivClient.ts';
import { validateExternalWssUrl } from './oauthHelpers.ts';
import { wsHub } from '../ws/socketServer.ts';

const brokerEventBaseSchema = z.object({
  type: z.string().min(1).max(64),
  seq: z.number().int().nonnegative().optional(),
  eventId: z.string().min(1).max(160).optional(),
  timestamp: z.string().max(64).optional(),
  externalUserId: z.string().min(1).max(128).optional(),
  external_user_id: z.string().min(1).max(128).optional(),
  userId: z.string().min(1).max(128).optional(),
});

const accountUpdatePayloadSchema = z.object({
  metat5AccountRef: z.string().min(1).max(160).optional(),
  metat5_account_ref: z.string().min(1).max(160).optional(),
  accountRef: z.string().min(1).max(160).optional(),
  account_ref: z.string().min(1).max(160).optional(),
  cfdAccountId: z.string().min(1).max(160).optional(),
  cfd_account_id: z.string().min(1).max(160).optional(),
  accountNumber: z.string().min(1).max(64).optional(),
  account_number: z.string().min(1).max(64).optional(),
  serverName: z.string().min(1).max(160).optional(),
  server_name: z.string().min(1).max(160).optional(),
  serverRegion: z.string().min(1).max(120).optional(),
  server_region: z.string().min(1).max(120).optional(),
  marginMode: z.string().min(1).max(64).optional(),
  margin_mode: z.string().min(1).max(64).optional(),
  connectionStatus: z.enum(['connected', 'disconnected', 'error', 'connecting']).optional(),
  connection_status: z.enum(['connected', 'disconnected', 'error', 'connecting']).optional(),
  allocatedBalance: z.number().finite().nonnegative().optional(),
  allocated_balance: z.number().finite().nonnegative().optional(),
  balance: z.number().finite().nonnegative().optional(),
  equity: z.number().finite().optional(),
  margin: z.number().finite().nonnegative().optional(),
  usedMargin: z.number().finite().nonnegative().optional(),
  used_margin: z.number().finite().nonnegative().optional(),
  freeMargin: z.number().finite().optional(),
  free_margin: z.number().finite().optional(),
  marginLevel: z.number().finite().optional(),
  margin_level: z.number().finite().optional(),
  reservedMargin: z.number().finite().nonnegative().optional(),
  reserved_margin: z.number().finite().nonnegative().optional(),
  withdrawableAmount: z.number().finite().nonnegative().optional(),
  withdrawable_amount: z.number().finite().nonnegative().optional(),
  leverage: z.number().int().min(1).max(2000).optional(),
  currency: z.string().min(3).max(8).optional(),
});

const ALLOWED_ACCOUNT_EVENT_TYPES = new Set([
  'account:update',
  'balance:update',
  'position:opened',
  'position:updated',
  'position:closed',
  'order:updated',
  'order:cancelled',
  'trade:settlement',
  'allocation:completed',
  'withdrawal:completed',
]);

export interface TradeDerivWsStatus {
  authProtocol: 'stream_jwt_first_frame';
  configured: boolean;
  connected: boolean;
  connecting: boolean;
  activeUserStreams: number;
  authenticatedUserStreams: number;
  url: string | null;
  lastConnectedAt: string | null;
  lastEventAt: string | null;
  lastError: string | null;
  reconnectAttempts: number;
  receivedEventsCount: number;
  rejectedEventsCount: number;
  lastEventSeq: number;
  idlePaused: boolean;
}

interface UserStreamState {
  externalUserId: string;
  accountRef?: string;
  cfdAccountId?: string;
  accountNumber?: string;
  wsUrl: string;
  token: string | null;
  tokenExpiresAtMs: number | null;
  ws: WebSocket | null;
  running: boolean;
  connecting: boolean;
  authenticated: boolean;
  isAlive: boolean;
  reconnectAttempts: number;
  lastEventSeq: number;
  reconnectTimer: NodeJS.Timeout | null;
  heartbeatTimer: NodeJS.Timeout | null;
  refreshTimer: NodeJS.Timeout | null;
  allowInsecureLocal: boolean;
}

function resolveSafeWsUrl(rawOverride?: string, allowInsecureLocal = false): string | null {
  const candidate = rawOverride?.trim() || process.env.TRADEDERIV_WS_URL?.trim() || '';
  if (!candidate) return null;
  const allowLocal = allowInsecureLocal && process.env.NODE_ENV !== 'production';
  try {
    const parsed = new URL(candidate);
    // Never allow tokens or secrets in query string URLs
    if (parsed.search && /(token|secret|signature|sig|key|password|jwt)=/i.test(parsed.search)) {
      return null;
    }
    const isLoopback =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1';
    if (parsed.protocol === 'wss:') {
      return allowLocal && isLoopback
        ? `${parsed.protocol}//${parsed.host}${parsed.pathname}`
        : validateExternalWssUrl(`${parsed.protocol}//${parsed.host}${parsed.pathname}`);
    }
    if (parsed.protocol === 'ws:' && allowLocal && isLoopback) {
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    }
    return null;
  } catch {
    return null;
  }
}

function parseTokenExpiryMs(expiresAt?: string, expiresInSec?: number): number | null {
  if (expiresAt) {
    const ms = Date.parse(expiresAt);
    if (Number.isFinite(ms)) return ms;
  }
  if (typeof expiresInSec === 'number' && Number.isFinite(expiresInSec) && expiresInSec > 0) {
    return Date.now() + expiresInSec * 1000;
  }
  return null;
}

class TradeDerivWsClient {
  private streams = new Map<string, UserStreamState>();
  private lastConnectedAt: string | null = null;
  private lastEventAt: string | null = null;
  private lastError: string | null = null;
  private totalReconnectAttempts = 0;
  private receivedEventsCount = 0;
  private rejectedEventsCount = 0;
  private lastEventSeq = 0;
  private seenEventIds = new Map<string, number>();

  public getStatus(): TradeDerivWsStatus {
    const envUrl = resolveSafeWsUrl();
    const hasHmac = (process.env.METAT5_HMAC_SECRET?.trim() || '').length >= 16;
    let connected = false;
    let connecting = false;
    let authenticatedUserStreams = 0;
    let activeUrl: string | null = envUrl;
    for (const s of this.streams.values()) {
      activeUrl = s.wsUrl;
      if (s.ws && s.ws.readyState === WebSocket.OPEN) connected = true;
      if (s.connecting) connecting = true;
      if (s.authenticated) authenticatedUserStreams += 1;
    }
    return {
      authProtocol: 'stream_jwt_first_frame',
      configured: Boolean(activeUrl && (hasHmac || this.streams.size > 0)),
      connected,
      connecting,
      activeUserStreams: this.streams.size,
      authenticatedUserStreams,
      url: activeUrl ? this.redactUrl(activeUrl) : null,
      lastConnectedAt: this.lastConnectedAt,
      lastEventAt: this.lastEventAt,
      lastError: this.lastError,
      reconnectAttempts: this.totalReconnectAttempts,
      receivedEventsCount: this.receivedEventsCount,
      rejectedEventsCount: this.rejectedEventsCount,
      lastEventSeq: this.lastEventSeq,
      idlePaused: this.streams.size === 0,
    };
  }

  private redactUrl(rawUrl: string): string {
    try {
      const parsed = new URL(rawUrl);
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    } catch {
      return rawUrl.split('?')[0];
    }
  }

  private pruneSeenEventIds(): void {
    if (this.seenEventIds.size <= 500) return;
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [id, ts] of this.seenEventIds.entries()) {
      if (ts < cutoff) this.seenEventIds.delete(id);
    }
    if (this.seenEventIds.size > 500) {
      const keys = Array.from(this.seenEventIds.keys()).slice(0, this.seenEventIds.size - 250);
      for (const k of keys) this.seenEventIds.delete(k);
    }
  }

  /**
   * Starts or refreshes an account-scoped WebSocket stream using a short-lived HS256 stream JWT.
   * Sends the JWT exclusively in the first WebSocket control frame (never in the URL query string).
   */
  public ensureUserStream(params: {
    externalUserId: string;
    accountRef?: string;
    cfdAccountId?: string;
    accountNumber?: string;
    initialToken?: string;
    expiresAt?: string;
    expiresIn?: number;
    expiresInSeconds?: number;
    wsUrl?: string;
    allowInsecureLocal?: boolean;
  }): boolean {
    const extId = params.externalUserId.trim();
    if (!extId) return false;

    const wsUrl = resolveSafeWsUrl(params.wsUrl, params.allowInsecureLocal);
    if (!wsUrl) {
      this.lastError = 'TRADEDERIV_WS_URL is unset or invalid (must use wss:// with no query tokens).';
      return false;
    }

    const rawRef = params.accountRef?.trim() || '';
    const refCheck = rawRef
      ? validateMetat5AccountRef(rawRef, { externalUserId: extId })
      : null;
    const cleanAccountRef = refCheck && refCheck.ok ? refCheck.value : undefined;

    const ttlSec = params.expiresInSeconds ?? params.expiresIn;
    const existing = this.streams.get(extId);
    if (existing) {
      existing.wsUrl = wsUrl;
      existing.accountRef = cleanAccountRef ?? existing.accountRef;
      existing.cfdAccountId = params.cfdAccountId ?? existing.cfdAccountId;
      existing.accountNumber = params.accountNumber ?? existing.accountNumber;
      existing.allowInsecureLocal = Boolean(
        params.allowInsecureLocal && process.env.NODE_ENV !== 'production'
      );
      if (params.initialToken) {
        existing.token = params.initialToken.trim();
        existing.tokenExpiresAtMs = parseTokenExpiryMs(params.expiresAt, ttlSec);
        if (existing.ws && existing.ws.readyState === WebSocket.OPEN) {
          this.sendAuthFrame(existing);
          this.scheduleProactiveRefresh(existing);
          return true;
        }
      }
      if (!existing.ws && !existing.connecting && !existing.reconnectTimer) {
        void this.connectStream(existing);
      }
      return true;
    }

    const state: UserStreamState = {
      externalUserId: extId,
      accountRef: cleanAccountRef,
      cfdAccountId: params.cfdAccountId,
      accountNumber: params.accountNumber,
      wsUrl,
      token: params.initialToken?.trim() || null,
      tokenExpiresAtMs: parseTokenExpiryMs(params.expiresAt, ttlSec),
      ws: null,
      running: true,
      connecting: false,
      authenticated: false,
      isAlive: false,
      reconnectAttempts: 0,
      lastEventSeq: 0,
      reconnectTimer: null,
      heartbeatTimer: null,
      refreshTimer: null,
      allowInsecureLocal: Boolean(params.allowInsecureLocal && process.env.NODE_ENV !== 'production'),
    };
    this.streams.set(extId, state);
    void this.connectStream(state);
    return true;
  }

  public stopUserStream(externalUserId: string): void {
    const extId = externalUserId.trim();
    const s = this.streams.get(extId);
    if (!s) return;
    this.streams.delete(extId);
    this.teardownStreamState(s);
  }

  /**
   * Stops all active broker account streams (called on graceful server shutdown).
   */
  public stop(): void {
    for (const s of this.streams.values()) {
      this.teardownStreamState(s);
    }
    this.streams.clear();
  }

  private teardownStreamState(s: UserStreamState): void {
    s.running = false;
    s.connecting = false;
    s.authenticated = false;
    s.token = null;
    if (s.reconnectTimer) {
      clearTimeout(s.reconnectTimer);
      s.reconnectTimer = null;
    }
    if (s.heartbeatTimer) {
      clearInterval(s.heartbeatTimer);
      s.heartbeatTimer = null;
    }
    if (s.refreshTimer) {
      clearTimeout(s.refreshTimer);
      s.refreshTimer = null;
    }
    if (s.ws) {
      const sock = s.ws;
      s.ws = null;
      sock.removeAllListeners();
      try {
        sock.close(1000, 'shutdown');
      } catch {
        try {
          sock.terminate();
        } catch {
          // ignore
        }
      }
    }
  }

  private scheduleProactiveRefresh(s: UserStreamState): void {
    if (s.refreshTimer) {
      clearTimeout(s.refreshTimer);
      s.refreshTimer = null;
    }
    if (!s.running || !s.tokenExpiresAtMs) return;
    const msUntilExpiry = s.tokenExpiresAtMs - Date.now();
    // Refresh 30s before expiry (minimum 5s floor)
    const delayMs = Math.max(5_000, msUntilExpiry - 30_000);
    if (msUntilExpiry <= 0) return;
    s.refreshTimer = setTimeout(() => {
      s.refreshTimer = null;
      void this.refreshAndReauth(s);
    }, delayMs);
    if (typeof s.refreshTimer.unref === 'function') {
      s.refreshTimer.unref();
    }
  }

  private async refreshAndReauth(s: UserStreamState): Promise<void> {
    if (!s.running) return;
    const validAccountRef = await this.ensureValidAccountRef(s);
    const fresh = await tradeDerivClient.requestStreamToken({
      externalUserId: s.externalUserId,
      accountRef: validAccountRef,
      metat5AccountRef: validAccountRef,
      cfdAccountId: s.cfdAccountId,
      accountNumber: s.accountNumber,
    });
    if (!fresh.ok) {
      this.lastError = `Stream JWT refresh failed (${fresh.status}): ${fresh.error.slice(0, 140)}`;
      return;
    }
    if (!s.running) return;
    s.token = fresh.token;
    s.tokenExpiresAtMs = parseTokenExpiryMs(fresh.expiresAt, fresh.expiresInSeconds);
    if (s.ws && s.ws.readyState === WebSocket.OPEN) {
      this.sendAuthFrame(s);
    } else {
      void this.connectStream(s);
    }
    this.scheduleProactiveRefresh(s);
  }

  private scheduleReconnect(s: UserStreamState, authRejected = false): void {
    if (!s.running || s.reconnectTimer) return;
    s.reconnectAttempts += 1;
    this.totalReconnectAttempts += 1;
    const baseMs = authRejected
      ? Math.min(120_000, 10_000 * 2 ** Math.min(3, s.reconnectAttempts - 1))
      : Math.min(60_000, 1_500 * 2 ** Math.min(5, s.reconnectAttempts - 1));
    const jitterMs = Math.floor(Math.random() * Math.max(250, Math.round(baseMs * 0.25)));
    s.reconnectTimer = setTimeout(() => {
      s.reconnectTimer = null;
      void this.connectStream(s);
    }, baseMs + jitterMs);
    if (typeof s.reconnectTimer.unref === 'function') {
      s.reconnectTimer.unref();
    }
  }

  private sendAuthFrame(s: UserStreamState): void {
    if (!s.ws || s.ws.readyState !== WebSocket.OPEN || !s.token) return;
    try {
      // TradeDeriv v2 exact first-frame auth message (never put stream JWT in URL)
      s.ws.send(
        JSON.stringify({
          type: 'auth',
          token: s.token,
          sinceSeq: s.lastEventSeq,
        })
      );
    } catch {
      // ignore send errors on immediate close
    }
  }

  private async ensureValidAccountRef(s: UserStreamState): Promise<string | undefined> {
    if (s.accountRef) {
      const currentCheck = validateMetat5AccountRef(s.accountRef, {
        externalUserId: s.externalUserId,
      });
      if (currentCheck.ok) return currentCheck.value;
      s.accountRef = undefined;
    }
    const link = await store.getTradeDerivCfdLinkByExternalUserId(s.externalUserId);
    const storedRef = link?.metat5AccountRef?.trim();
    if (storedRef) {
      const storedCheck = validateMetat5AccountRef(storedRef, {
        externalUserId: s.externalUserId,
      });
      if (storedCheck.ok) {
        s.accountRef = storedCheck.value;
        if (link?.cfdAccountId && !s.cfdAccountId) s.cfdAccountId = link.cfdAccountId;
        return storedCheck.value;
      }
    }
    const resolved = await tradeDerivClient.resolveAuthoritativeAccountRefs({
      externalUserId: s.externalUserId,
      metat5AccountRef: null,
      cfdAccountId: s.cfdAccountId ?? link?.cfdAccountId ?? null,
      accountNumber: s.accountNumber ?? link?.accountNumber ?? null,
    });
    if (resolved.ok) {
      s.accountRef = resolved.metat5AccountRef;
      if (resolved.cfdAccountId) s.cfdAccountId = resolved.cfdAccountId;
      if (resolved.accountNumber) s.accountNumber = resolved.accountNumber;
      if (link) {
        await store
          .syncTradeDerivAccountSnapshot({
            accountId: link.accountId,
            externalUserId: s.externalUserId,
            metat5AccountRef: resolved.metat5AccountRef,
            cfdAccountId: resolved.cfdAccountId ?? null,
            accountNumber: resolved.accountNumber ?? null,
            fullName: resolved.snapshot?.fullName ?? null,
            serverName: resolved.snapshot?.serverName ?? null,
            serverRegion: resolved.snapshot?.serverRegion ?? null,
            marginMode: resolved.snapshot?.marginMode ?? null,
            accountEnv: resolved.snapshot?.accountEnv ?? link.accountEnv,
            currency: resolved.snapshot?.currency ?? link.currency,
          })
          .catch(() => {});
      }
      return resolved.metat5AccountRef;
    }
    return undefined;
  }

  private async connectStream(s: UserStreamState): Promise<void> {
    if (!s.running || s.connecting || s.ws) return;

    // Acquire short-lived stream JWT from TradeDeriv if missing or expiring soon
    const isExpired = s.tokenExpiresAtMs !== null && Date.now() >= s.tokenExpiresAtMs - 10_000;
    if (!s.token || isExpired) {
      const validAccountRef = await this.ensureValidAccountRef(s);
      const issued = await tradeDerivClient.requestStreamToken({
        externalUserId: s.externalUserId,
        accountRef: validAccountRef,
        metat5AccountRef: validAccountRef,
        cfdAccountId: s.cfdAccountId,
        accountNumber: s.accountNumber,
      });
      if (!issued.ok) {
        this.lastError = `Stream JWT issuance failed (${issued.status}): ${issued.error.slice(0, 140)}`;
        this.scheduleReconnect(s, issued.status === 401 || issued.status === 403);
        return;
      }
      if (!s.running) return;
      s.token = issued.token;
      s.tokenExpiresAtMs = parseTokenExpiryMs(issued.expiresAt, issued.expiresInSeconds);
      if (issued.wsUrl) {
        const safeIssuedUrl = resolveSafeWsUrl(issued.wsUrl, s.allowInsecureLocal);
        if (safeIssuedUrl) s.wsUrl = safeIssuedUrl;
      }
    }

    s.connecting = true;
    const configuredOrigin = (process.env.METAT5_URL || process.env.APP_URL || '').trim();
    const wsOptions: { handshakeTimeout: number; origin?: string } = { handshakeTimeout: 10_000 };
    if (configuredOrigin && /^https?:\/\//i.test(configuredOrigin)) {
      try {
        wsOptions.origin = new URL(configuredOrigin).origin;
      } catch {
        // ignore invalid origin env
      }
    }
    // Intentionally NO token, secret, or query string in the WebSocket URL
    const ws = new WebSocket(s.wsUrl, wsOptions);
    s.ws = ws;
    let sawAuthFailure = false;

    ws.on('open', () => {
      if (s.ws !== ws) return;
      s.connecting = false;
      s.isAlive = true;
      s.authenticated = false;
      s.reconnectAttempts = 0;
      this.lastConnectedAt = new Date().toISOString();
      this.lastError = null;

      // Step 1: authenticate via first control frame carrying short-lived HS256 stream JWT
      this.sendAuthFrame(s);
      this.scheduleProactiveRefresh(s);

      if (s.heartbeatTimer) clearInterval(s.heartbeatTimer);
      s.heartbeatTimer = setInterval(() => {
        if (s.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
        if (!s.isAlive) {
          ws.terminate();
          return;
        }
        s.isAlive = false;
        try {
          ws.ping();
        } catch {
          ws.terminate();
        }
      }, 30_000);
      if (typeof s.heartbeatTimer.unref === 'function') {
        s.heartbeatTimer.unref();
      }
    });

    ws.on('pong', () => {
      s.isAlive = true;
    });

    ws.on('unexpected-response', (_req, res) => {
      const code = res.statusCode ?? 0;
      if (code === 401 || code === 403) {
        sawAuthFailure = true;
        s.token = null; // Force fresh stream JWT on next attempt
        this.lastError = `TRADE DERIV /ws/metat5 rejected upgrade (HTTP ${code}).`;
      } else {
        this.lastError = `TRADE DERIV /ws/metat5 unexpected HTTP ${code} during upgrade.`;
      }
      s.connecting = false;
      if (s.ws === ws) s.ws = null;
      this.scheduleReconnect(s, sawAuthFailure);
    });

    ws.on('message', (raw) => {
      void this.handleRawMessage(raw.toString('utf8'), s.externalUserId, s);
    });

    ws.on('error', (err) => {
      this.lastError = err?.message
        ? `TRADE DERIV WS error: ${err.message.slice(0, 160)}`
        : 'TRADE DERIV WS connection error.';
      s.connecting = false;
    });

    ws.on('close', (code) => {
      if (s.heartbeatTimer) {
        clearInterval(s.heartbeatTimer);
        s.heartbeatTimer = null;
      }
      s.connecting = false;
      s.authenticated = false;
      if (s.ws === ws) s.ws = null;
      if (code === 4003) {
        // TradeDeriv 4003: Forbidden / account ownership violation — clear token & stop reconnect loop
        s.token = null;
        s.running = false;
        this.streams.delete(s.externalUserId);
        this.lastError = 'TRADE DERIV /ws/metat5 closed with code 4003 (forbidden / account ownership violation).';
        return;
      }
      if (code === 4001 || code === 1008) {
        // TradeDeriv 4001: Unauthorized / expired stream JWT — clear token and re-request on backoff
        sawAuthFailure = true;
        s.token = null;
        this.lastError = `TRADE DERIV /ws/metat5 closed with auth code ${code}.`;
      }
      this.scheduleReconnect(s, sawAuthFailure);
    });
  }

  /**
   * Public message handler enforcing strict per-account ownership checks.
   * Rejects cross-account or unlinked user events and never broadcasts account data globally.
   */
  public async handleRawMessage(
    rawText: string,
    boundExternalUserId?: string,
    streamState?: UserStreamState
  ): Promise<{ accepted: boolean; reason?: string }> {
    let parsedJson: Record<string, unknown>;
    try {
      const raw = JSON.parse(rawText);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        this.rejectedEventsCount += 1;
        return { accepted: false, reason: 'invalid_json_object' };
      }
      parsedJson = raw as Record<string, unknown>;
    } catch {
      this.rejectedEventsCount += 1;
      return { accepted: false, reason: 'malformed_json' };
    }

    const base = brokerEventBaseSchema.safeParse(parsedJson);
    if (!base.success) {
      this.rejectedEventsCount += 1;
      return { accepted: false, reason: 'invalid_event_envelope' };
    }

    const msgType = base.data.type.toLowerCase();
    if (msgType === 'ping') {
      if (streamState) {
        streamState.isAlive = true;
        if (streamState.ws && streamState.ws.readyState === WebSocket.OPEN) {
          streamState.ws.send(JSON.stringify({ type: 'pong' }));
        }
      }
      return { accepted: true };
    }
    if (msgType === 'pong') {
      if (streamState) streamState.isAlive = true;
      return { accepted: true };
    }
    if (
      msgType === 'authenticated' ||
      msgType === 'auth_ok' ||
      msgType === 'subscribed' ||
      msgType === 'ack' ||
      msgType === 'welcome'
    ) {
      if (streamState) {
        streamState.isAlive = true;
        const wasAuth = streamState.authenticated;
        streamState.authenticated = true;
        // Request incremental event sequence recovery upon authentication
        if (
          !wasAuth &&
          streamState.lastEventSeq > 0 &&
          streamState.ws &&
          streamState.ws.readyState === WebSocket.OPEN
        ) {
          streamState.ws.send(
            JSON.stringify({ type: 'resync', sinceSeq: streamState.lastEventSeq })
          );
        }
      }
      return { accepted: true };
    }
    if (msgType === 'error' || msgType === 'auth_error') {
      const errMsg =
        typeof parsedJson.error === 'string'
          ? parsedJson.error
          : typeof parsedJson.message === 'string'
            ? parsedJson.message
            : 'Broker WebSocket error';
      const errCode = typeof parsedJson.code === 'string' ? parsedJson.code.trim().toUpperCase() : '';
      this.lastError = errMsg.slice(0, 160);
      if (streamState) {
        const isForbidden =
          errCode === 'FORBIDDEN' ||
          errCode === 'ACCOUNT_OWNERSHIP_VIOLATION' ||
          errCode === 'ACCOUNT_ACCESS_DENIED';
        const isAuthError =
          msgType === 'auth_error' ||
          errCode === 'INVALID_STREAM_TOKEN' ||
          errCode === 'EXPIRED_STREAM_TOKEN' ||
          errCode === 'UNAUTHORIZED' ||
          errCode === 'AUTH_REQUIRED';
        if (isForbidden) {
          streamState.authenticated = false;
          streamState.token = null;
          streamState.running = false;
          this.streams.delete(streamState.externalUserId);
          if (streamState.ws && streamState.ws.readyState === WebSocket.OPEN) {
            streamState.ws.close(4003, errCode || 'forbidden');
          }
        } else if (isAuthError) {
          streamState.authenticated = false;
          streamState.token = null; // Trigger fresh stream JWT on reconnect
          if (streamState.ws && streamState.ws.readyState === WebSocket.OPEN) {
            streamState.ws.close(4001, errCode || 'auth_error');
          }
        }
      }
      return { accepted: false, reason: 'broker_error' };
    }

    if (!ALLOWED_ACCOUNT_EVENT_TYPES.has(msgType)) {
      this.rejectedEventsCount += 1;
      return { accepted: false, reason: 'unsupported_event_type' };
    }

    const eventId = base.data.eventId;
    if (eventId) {
      if (this.seenEventIds.has(eventId)) {
        return { accepted: true, reason: 'duplicate_ignored' };
      }
      this.seenEventIds.set(eventId, Date.now());
      this.pruneSeenEventIds();
    }

    const nestedAccount =
      parsedJson.account && typeof parsedJson.account === 'object'
        ? (parsedJson.account as Record<string, unknown>)
        : parsedJson.data && typeof parsedJson.data === 'object'
          ? (parsedJson.data as Record<string, unknown>)
          : null;

    const eventExternalUserId = String(
      base.data.externalUserId ??
        base.data.external_user_id ??
        base.data.userId ??
        nestedAccount?.externalUserId ??
        nestedAccount?.external_user_id ??
        nestedAccount?.userId ??
        boundExternalUserId ??
        ''
    ).trim();

    if (!eventExternalUserId) {
      this.rejectedEventsCount += 1;
      return { accepted: false, reason: 'missing_external_user_id' };
    }

    // Strict ownership enforcement: reject cross-account events on an account-scoped stream
    if (boundExternalUserId && eventExternalUserId !== boundExternalUserId) {
      this.rejectedEventsCount += 1;
      return { accepted: false, reason: 'cross_account_event_rejected' };
    }

    const link = await store.getTradeDerivCfdLinkByExternalUserId(eventExternalUserId);
    if (!link) {
      this.rejectedEventsCount += 1;
      return { accepted: false, reason: 'unlinked_external_user' };
    }

    const userAccounts = await store.listAccountsByUser(link.userId);
    const eventAccountRefRaw = String(
      parsedJson.metat5AccountRef ??
        parsedJson.metat5_account_ref ??
        parsedJson.accountRef ??
        parsedJson.account_ref ??
        nestedAccount?.metat5AccountRef ??
        nestedAccount?.metat5_account_ref ??
        nestedAccount?.accountRef ??
        nestedAccount?.account_ref ??
        ''
    ).trim();
    const refBelongsToUser =
      !eventAccountRefRaw ||
      !link.metat5AccountRef ||
      eventAccountRefRaw === link.metat5AccountRef ||
      userAccounts.some(
        (acc) =>
          acc.adapterType === 'trade_deriv_cfd' && acc.metat5AccountRef === eventAccountRefRaw
      );
    if (!refBelongsToUser) {
      this.rejectedEventsCount += 1;
      return { accepted: false, reason: 'cross_account_ref_mismatch' };
    }

    // Deduplicate stale / replayed sequence numbers on an active account stream
    if (
      typeof base.data.seq === 'number' &&
      base.data.seq > 0 &&
      streamState &&
      base.data.seq <= streamState.lastEventSeq
    ) {
      return { accepted: true, reason: 'stale_seq_ignored' };
    }

    this.receivedEventsCount += 1;
    this.lastEventAt = new Date().toISOString();
    if (typeof base.data.seq === 'number' && base.data.seq > 0) {
      if (base.data.seq > this.lastEventSeq) this.lastEventSeq = base.data.seq;
      if (streamState && base.data.seq > streamState.lastEventSeq) {
        streamState.lastEventSeq = base.data.seq;
      }
      if (base.data.seq > Number(link.lastBrokerEventSeq ?? 0)) {
        await store.recordBrokerEventCursor(eventExternalUserId, base.data.seq).catch(() => {});
      }
    }

    if (
      msgType === 'account:update' ||
      msgType === 'balance:update' ||
      msgType === 'allocation:completed' ||
      msgType === 'withdrawal:completed'
    ) {
      const accountSource = nestedAccount ?? parsedJson;
      const acctParsed = accountUpdatePayloadSchema.safeParse(accountSource);
      if (acctParsed.success) {
        const a = acctParsed.data;
        if (a.currency && a.currency.toUpperCase() !== link.currency.toUpperCase()) {
          this.rejectedEventsCount += 1;
          return { accepted: false, reason: 'currency_mismatch' };
        }
        const balance = a.allocatedBalance ?? a.allocated_balance ?? a.balance;
        const usedMargin = a.usedMargin ?? a.used_margin ?? a.margin;
        const freeMargin = a.freeMargin ?? a.free_margin;
        const marginLevel = a.marginLevel ?? a.margin_level;
        const reservedMargin = a.reservedMargin ?? a.reserved_margin;
        const withdrawableAmount = a.withdrawableAmount ?? a.withdrawable_amount;
        const incomingRef = a.metat5AccountRef ?? a.metat5_account_ref ?? a.accountRef ?? a.account_ref;
        const incomingCfdId = a.cfdAccountId ?? a.cfd_account_id;
        const incomingAcctNum = a.accountNumber ?? a.account_number;
        const compatible = (acc: (typeof userAccounts)[number]) =>
          acc.userId === link.userId &&
          (!acc.tradeDerivUserId || acc.tradeDerivUserId === eventExternalUserId);
        const matchedAccount =
          (incomingRef ? userAccounts.find((acc) => compatible(acc) && acc.metat5AccountRef === incomingRef) : undefined) ??
          (incomingCfdId
            ? userAccounts.find(
                (acc) =>
                  compatible(acc) &&
                  acc.cfdAccountId === incomingCfdId &&
                  (!incomingRef || !acc.metat5AccountRef || acc.metat5AccountRef === incomingRef)
              )
            : undefined) ??
          (incomingAcctNum
            ? userAccounts.find(
                (acc) =>
                  compatible(acc) &&
                  acc.accountNumber === incomingAcctNum &&
                  (!incomingRef || !acc.metat5AccountRef || acc.metat5AccountRef === incomingRef) &&
                  (!incomingCfdId || !acc.cfdAccountId || acc.cfdAccountId === incomingCfdId)
              )
            : undefined);

        const rawEventTs =
          (accountSource as Record<string, unknown>)?.updatedAt ??
          (accountSource as Record<string, unknown>)?.updated_at ??
          parsedJson.timestamp ??
          parsedJson.occurredAt;
        const eventUpdatedAt = typeof rawEventTs === 'string' && rawEventTs.trim() ? rawEventTs : null;
        const targetsPrimaryLink = !matchedAccount || matchedAccount.id === link.accountId;
        if (targetsPrimaryLink) {
          await store.syncTradeDerivAccountSnapshot({
            userId: link.userId,
            accountId: link.accountId,
            externalUserId: eventExternalUserId,
            metat5AccountRef: incomingRef ?? undefined,
            cfdAccountId: incomingCfdId ?? undefined,
            accountNumber: incomingAcctNum ?? undefined,
            serverName: a.serverName ?? a.server_name ?? undefined,
            serverRegion: a.serverRegion ?? a.server_region ?? undefined,
            marginMode: a.marginMode ?? a.margin_mode ?? undefined,
            currency: a.currency ?? undefined,
            leverage: a.leverage ?? undefined,
            balance: balance !== undefined ? Number(balance.toFixed(2)) : undefined,
            equity: a.equity !== undefined ? Number(a.equity.toFixed(2)) : undefined,
            margin: usedMargin !== undefined ? Number(usedMargin.toFixed(2)) : undefined,
            freeMargin: freeMargin !== undefined ? Number(freeMargin.toFixed(2)) : undefined,
            marginLevel: marginLevel !== undefined ? Number(marginLevel.toFixed(2)) : undefined,
            marginReserved: reservedMargin !== undefined ? Number(reservedMargin.toFixed(2)) : undefined,
            withdrawableAmount:
              withdrawableAmount !== undefined ? Number(withdrawableAmount.toFixed(2)) : undefined,
            connectionStatus: a.connectionStatus ?? a.connection_status ?? 'connected',
            sourceUpdatedAt: eventUpdatedAt,
          });
        } else if (matchedAccount && matchedAccount.userId === link.userId) {
          const existingMs = matchedAccount.walletSyncedAt ? Date.parse(matchedAccount.walletSyncedAt) : NaN;
          const incomingMs = eventUpdatedAt ? Date.parse(eventUpdatedAt) : NaN;
          const isStaleEvent =
            Number.isFinite(existingMs) && Number.isFinite(incomingMs) && incomingMs < existingMs;
          if (!isStaleEvent) {
            const nowIso = new Date().toISOString();
            await store.updateAccount(matchedAccount.id, {
              ...(incomingRef ? { metat5AccountRef: incomingRef, externalAccountRef: incomingRef } : {}),
              ...(incomingCfdId ? { cfdAccountId: incomingCfdId } : {}),
              ...(incomingAcctNum ? { accountNumber: incomingAcctNum } : {}),
              ...(a.serverName || a.server_name ? { serverName: a.serverName ?? a.server_name } : {}),
              ...(a.serverRegion || a.server_region ? { serverRegion: a.serverRegion ?? a.server_region } : {}),
              ...(a.marginMode || a.margin_mode ? { marginMode: a.marginMode ?? a.margin_mode } : {}),
              ...(a.currency ? { currency: a.currency.toUpperCase().slice(0, 8) } : {}),
              ...(a.leverage !== undefined ? { leverage: a.leverage } : {}),
              ...(balance !== undefined ? { balance: Number(balance.toFixed(2)) } : {}),
              ...(a.equity !== undefined ? { equity: Number(a.equity.toFixed(2)) } : {}),
              ...(usedMargin !== undefined ? { margin: Number(usedMargin.toFixed(2)) } : {}),
              ...(freeMargin !== undefined ? { freeMargin: Number(freeMargin.toFixed(2)) } : {}),
              ...(marginLevel !== undefined ? { marginLevel: Number(marginLevel.toFixed(2)) } : {}),
              ...(reservedMargin !== undefined ? { marginReserved: Number(reservedMargin.toFixed(2)) } : {}),
              ...(withdrawableAmount !== undefined
                ? { withdrawableAmount: Number(withdrawableAmount.toFixed(2)) }
                : {}),
              connectionStatus: a.connectionStatus ?? a.connection_status ?? 'connected',
              walletSyncedAt: nowIso,
              lastSyncedAt: nowIso,
            });
          }
        }
      }
      if (
        (msgType === 'allocation:completed' || msgType === 'withdrawal:completed') &&
        tradeDerivClient.isConfigured()
      ) {
        void tradeDerivClient
          .fetchAuthoritativeCfdAccount(eventExternalUserId, link.metat5AccountRef ?? undefined)
          .then(async (remote) => {
            if (!remote.ok) return;
            const snap = remote.snapshot;
            await store.syncTradeDerivAccountSnapshot({
              userId: link.userId,
              accountId: link.accountId,
              externalUserId: eventExternalUserId,
              metat5AccountRef: snap.metat5AccountRef ?? snap.accountRef,
              cfdAccountId: snap.cfdAccountId,
              accountNumber: snap.accountNumber,
              fullName: snap.fullName,
              serverName: snap.serverName,
              serverRegion: snap.serverRegion,
              marginMode: snap.marginMode,
              accountEnv: snap.accountEnv,
              currency: snap.currency,
              leverage: snap.leverage,
              balance: snap.allocatedBalance,
              equity: snap.equity,
              margin: snap.usedMargin ?? snap.reservedMargin,
              freeMargin: snap.freeMargin ?? snap.availableBalance,
              marginLevel: snap.marginLevel,
              withdrawableAmount: snap.availableBalance ?? snap.freeMargin,
              marginReserved: snap.reservedMargin ?? snap.usedMargin,
              connectionStatus: 'connected',
              sourceUpdatedAt: snap.updatedAt ?? null,
            });
          })
          .catch(() => {});
      }
    }

    // Forward ONLY to authenticated browser WebSocket sockets owned by this exact user
    wsHub.sendToUser(link.userId, {
      type: 'trade:update',
      source: 'trade_deriv_ws',
      eventType: msgType,
      accountId: link.accountId,
      brokerSeq: base.data.seq ?? null,
    });

    return { accepted: true };
  }

  /**
   * Pulls incremental events from TradeDeriv REST events endpoint and processes them
   * strictly in ascending sequence order, skipping duplicates and stale events.
   */
  public async syncEventsFromRest(params: {
    externalUserId: string;
    accountRef?: string;
    afterSeq?: number;
    limit?: number;
  }): Promise<{
    ok: boolean;
    processed: number;
    ignored: number;
    lastSeq: number;
    error?: string;
  }> {
    const link = await store.getTradeDerivCfdLinkByExternalUserId(params.externalUserId);
    if (!link) {
      return { ok: false, processed: 0, ignored: 0, lastSeq: 0, error: 'unlinked_external_user' };
    }
    const candidateRef = params.accountRef ?? link.metat5AccountRef ?? '';
    const refCheck = validateMetat5AccountRef(candidateRef, {
      externalUserId: params.externalUserId,
    });
    if (!refCheck.ok) {
      return {
        ok: false,
        processed: 0,
        ignored: 0,
        lastSeq: Number(link.lastBrokerEventSeq ?? 0),
        error: refCheck.reason,
      };
    }

    const startSeq =
      typeof params.afterSeq === 'number' && Number.isFinite(params.afterSeq)
        ? Math.max(0, Math.floor(params.afterSeq))
        : Number(link.lastBrokerEventSeq ?? 0);

    const res = await tradeDerivClient.fetchEventsSince(refCheck.value, startSeq, params.limit ?? 100);
    if (!res.ok) {
      return { ok: false, processed: 0, ignored: 0, lastSeq: startSeq, error: res.error };
    }

    const rawEvents = Array.isArray((res.data as any)?.events)
      ? ((res.data as any).events as Array<Record<string, unknown>>)
      : Array.isArray((res.data as any)?.data)
        ? ((res.data as any).data as Array<Record<string, unknown>>)
        : [];

    const ordered = [...rawEvents].sort((a, b) => {
      const sa = Number(a?.seq ?? 0);
      const sb = Number(b?.seq ?? 0);
      return (Number.isFinite(sa) ? sa : 0) - (Number.isFinite(sb) ? sb : 0);
    });

    const persistedCursor = Number(link.lastBrokerEventSeq ?? 0);
    const streamState =
      this.streams.get(params.externalUserId) ??
      ({ lastEventSeq: Math.max(startSeq, persistedCursor) } as UserStreamState);
    const effectiveFloor = Math.max(startSeq, persistedCursor);
    if (effectiveFloor > streamState.lastEventSeq) {
      streamState.lastEventSeq = effectiveFloor;
    }

    let processed = 0;
    let ignored = 0;
    let highestSeq = startSeq;

    for (const evt of ordered) {
      if (!evt || typeof evt !== 'object') {
        ignored += 1;
        continue;
      }
      const outcome = await this.handleRawMessage(
        JSON.stringify(evt),
        params.externalUserId,
        streamState
      );
      if (
        !outcome.accepted ||
        outcome.reason === 'duplicate_ignored' ||
        outcome.reason === 'stale_seq_ignored'
      ) {
        ignored += 1;
        continue;
      }
      processed += 1;
      const seqNum = Number(evt.seq ?? 0);
      if (Number.isFinite(seqNum) && seqNum > highestSeq) {
        highestSeq = seqNum;
      }
    }

    if (highestSeq > startSeq) {
      await store.recordBrokerEventCursor(params.externalUserId, highestSeq).catch(() => {});
    }

    return { ok: true, processed, ignored, lastSeq: highestSeq };
  }
}

export const tradeDerivWsClient = new TradeDerivWsClient();
