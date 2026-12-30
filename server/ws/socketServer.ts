import type { Server as HttpServer } from 'node:http';
import crypto from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { processLiveTickForSymbol } from '../brokers/registry.ts';
import { verifyToken } from '../services/crypto.ts';
import { marketData, type LiveQuote } from '../services/marketData.ts';
import { store } from '../services/store.ts';

interface ClientSocket {
  id: string;
  ws: WebSocket;
  userId: string | null;
  isAdmin: boolean;
  isAlive: boolean;
  subscribedSymbols: Set<string>; // empty = receives all ticks (backward compatible)
}

interface BufferedUserEvent {
  seq: number;
  envelope: Record<string, unknown>;
}

const MAX_EVENTS_PER_USER = 100;
const MAX_TRACKED_USERS = 100;

class TerminalWebSocketHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ClientSocket>();
  private tickListenerAttached = false;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private seq = 0;
  private userEventBuffers = new Map<string, BufferedUserEvent[]>();

  private nextEnvelope(payload: Record<string, unknown>): Record<string, unknown> {
    this.seq += 1;
    return { ...payload, seq: this.seq, serverTime: new Date().toISOString() };
  }

  private bufferUserEvent(userId: string, seq: number, envelope: Record<string, unknown>): void {
    let list = this.userEventBuffers.get(userId);
    if (!list) {
      if (this.userEventBuffers.size >= MAX_TRACKED_USERS) {
        const oldestUser = this.userEventBuffers.keys().next().value;
        if (oldestUser !== undefined) this.userEventBuffers.delete(oldestUser);
      }
      list = [];
      this.userEventBuffers.set(userId, list);
    }
    list.push({ seq, envelope });
    if (list.length > MAX_EVENTS_PER_USER) {
      list.splice(0, list.length - MAX_EVENTS_PER_USER);
    }
  }

  private replayEventsSince(client: ClientSocket, sinceSeq: number): void {
    if (!client.userId) return;
    const list = this.userEventBuffers.get(client.userId);
    if (!list || list.length === 0) {
      this.sendSafe(
        client.ws,
        this.nextEnvelope({ type: 'trade:resync_required', reason: 'no_buffered_history', sinceSeq })
      );
      return;
    }
    const oldestSeq = list[0].seq;
    if (sinceSeq < oldestSeq - 1) {
      // Gap exceeds bounded ring buffer — request incremental snapshot sync
      this.sendSafe(
        client.ws,
        this.nextEnvelope({ type: 'trade:resync_required', reason: 'seq_gap', sinceSeq, oldestBufferedSeq: oldestSeq })
      );
      return;
    }
    for (const item of list) {
      if (item.seq > sinceSeq) {
        this.sendSafe(client.ws, item.envelope);
      }
    }
  }

  private annotateQuote(quote: LiveQuote): LiveQuote & { stale: boolean } {
    const quoteTsMs = quote.timestamp ? Date.parse(quote.timestamp) : NaN;
    const stale =
      quote.isLive === false ||
      (Number.isFinite(quoteTsMs) && Date.now() - quoteTsMs > 60_000);
    return { ...quote, stale };
  }

  private async authenticateToken(token: string): Promise<{ userId: string; isAdmin: boolean } | null> {
    const payload = verifyToken(token);
    if (!payload) return null;
    const session = await store.getSessionByJti(payload.jti);
    if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
      return null;
    }
    const user = await store.getUserById(payload.sub);
    if (!user || user.status !== 'active') {
      return null;
    }
    return {
      userId: user.id,
      isAdmin: payload.isAdmin && session.isAdminSession,
    };
  }

  public getStats() {
    let authenticatedSockets = 0;
    let bufferedEvents = 0;
    for (const c of this.clients) {
      if (c.userId) authenticatedSockets += 1;
    }
    for (const list of this.userEventBuffers.values()) {
      bufferedEvents += list.length;
    }
    return {
      activeWebSockets: this.clients.size,
      authenticatedSockets,
      subscribedSymbols: marketData.getActiveSubscribedSymbols().length,
      bufferedEvents,
      currentSeq: this.seq,
    };
  }

  public attach(server: HttpServer): void {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', async (ws, req) => {
      const client: ClientSocket = {
        id: crypto.randomUUID(),
        ws,
        userId: null,
        isAdmin: false,
        isAlive: true,
        subscribedSymbols: new Set<string>(),
      };
      this.clients.add(client);
      marketData.registerConsumer(client.id);

      ws.on('pong', () => {
        client.isAlive = true;
      });

      let sinceSeqParam: number | null = null;
      try {
        const url = new URL(req.url ?? '/ws', 'http://localhost');
        const token = url.searchParams.get('token');
        const rawSince = url.searchParams.get('sinceSeq');
        if (rawSince !== null && rawSince.trim() !== '') {
          const parsed = Number(rawSince);
          if (Number.isFinite(parsed) && parsed >= 0) {
            sinceSeqParam = Math.floor(parsed);
          }
        }
        const symbolsParam = url.searchParams.get('symbols');
        if (symbolsParam) {
          const requested = symbolsParam.split(',').map((s) => s.trim()).filter(Boolean);
          for (const s of requested) {
            const canon = marketData.resolveSymbol(s);
            if (canon) client.subscribedSymbols.add(canon);
          }
          if (client.subscribedSymbols.size > 0) {
            marketData.updateConsumerSymbols(client.id, Array.from(client.subscribedSymbols));
          }
        }
        if (token) {
          const auth = await this.authenticateToken(token);
          if (auth) {
            client.userId = auth.userId;
            client.isAdmin = auth.isAdmin;
          }
        }
      } catch {
        // anonymous quote stream only
      }

      // Send initial snapshot of requested (or all) quotes annotated with stale status
      const adminSettings = await store.getAdminSettings();
      const initialQuotes =
        client.subscribedSymbols.size > 0
          ? marketData.getQuotes(Array.from(client.subscribedSymbols))
          : marketData.getQuotes();
      this.sendSafe(
        ws,
        this.nextEnvelope({
          type: 'init',
          quotes: initialQuotes.map((q) => this.annotateQuote(q)),
          accountClassificationVisibility: adminSettings.accountClassificationVisibility,
        })
      );

      if (client.userId) {
        if (sinceSeqParam !== null) {
          this.replayEventsSince(client, sinceSeqParam);
        } else {
          this.sendSafe(
            ws,
            this.nextEnvelope({ type: 'trade:resync_required', reason: 'ws_connected' })
          );
        }
      }

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            type?: string;
            token?: string;
            symbols?: string[];
            sinceSeq?: number;
          };
          if (msg.type === 'ping') {
            client.isAlive = true;
            this.sendSafe(ws, { type: 'pong' });
            return;
          }
          if (msg.type === 'subscribe' && Array.isArray(msg.symbols)) {
            client.subscribedSymbols.clear();
            for (const s of msg.symbols.slice(0, 80)) {
              if (typeof s !== 'string') continue;
              const canon = marketData.resolveSymbol(s);
              if (canon) client.subscribedSymbols.add(canon);
            }
            marketData.updateConsumerSymbols(client.id, Array.from(client.subscribedSymbols));
            this.sendSafe(ws, {
              type: 'subscribed',
              symbols: Array.from(client.subscribedSymbols),
            });
            return;
          }
          if (msg.type === 'resync' && typeof msg.sinceSeq === 'number' && Number.isFinite(msg.sinceSeq)) {
            this.replayEventsSince(client, Math.max(0, Math.floor(msg.sinceSeq)));
            return;
          }
          if (msg.type === 'auth' && msg.token) {
            const auth = await this.authenticateToken(msg.token);
            if (auth) {
              client.userId = auth.userId;
              client.isAdmin = auth.isAdmin;
              this.sendSafe(
                ws,
                this.nextEnvelope({ type: 'trade:resync_required', reason: 'ws_authenticated' })
              );
            } else {
              client.userId = null;
              client.isAdmin = false;
            }
          }
        } catch {
          // ignore malformed messages
        }
      });

      const cleanup = () => {
        if (this.clients.delete(client)) {
          marketData.unregisterConsumer(client.id);
        }
      };
      ws.on('close', cleanup);
      ws.on('error', cleanup);
    });

    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        for (const client of this.clients) {
          if (!client.isAlive || client.ws.readyState !== WebSocket.OPEN) {
            this.clients.delete(client);
            marketData.unregisterConsumer(client.id);
            try {
              client.ws.terminate();
            } catch {
              // ignore
            }
            continue;
          }
          client.isAlive = false;
          try {
            client.ws.ping();
          } catch {
            this.clients.delete(client);
            marketData.unregisterConsumer(client.id);
          }
        }
      }, 30_000);
    }

    if (!this.tickListenerAttached) {
      this.tickListenerAttached = true;
      marketData.on('tick', (quote: LiveQuote) => {
        if (this.clients.size > 0) {
          const annotated = this.annotateQuote(quote);
          const envelope = this.nextEnvelope({ type: 'tick', quote: annotated });
          let encoded: string | null = null;
          for (const c of this.clients) {
            if (c.ws.readyState !== WebSocket.OPEN) continue;
            if (c.subscribedSymbols.size > 0 && !c.subscribedSymbols.has(quote.symbol)) {
              continue;
            }
            if (encoded === null) encoded = JSON.stringify(envelope);
            c.ws.send(encoded);
          }
        }
        void processLiveTickForSymbol(quote, (userId, event) => {
          this.sendToUser(userId, event);
        });
      });
    }
  }

  public close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.wss) {
      for (const client of this.clients) {
        marketData.unregisterConsumer(client.id);
        try {
          client.ws.close();
        } catch {
          // ignore
        }
      }
      this.clients.clear();
      this.wss.close();
      this.wss = null;
    }
  }

  private sendSafe(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  public broadcastAll(payload: unknown): void {
    if (this.clients.size === 0) return;
    let encoded: string | null = null;
    const envelope =
      payload && typeof payload === 'object'
        ? this.nextEnvelope(payload as Record<string, unknown>)
        : payload;
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN) {
        if (encoded === null) encoded = JSON.stringify(envelope);
        c.ws.send(encoded);
      }
    }
  }

  public sendToUser(userId: string, payload: unknown): void {
    const envelope =
      payload && typeof payload === 'object'
        ? this.nextEnvelope(payload as Record<string, unknown>)
        : null;
    if (envelope && typeof envelope.seq === 'number') {
      this.bufferUserEvent(userId, envelope.seq, envelope);
    }
    if (this.clients.size === 0) return;
    let encoded: string | null = null;
    for (const c of this.clients) {
      if (c.userId === userId && c.ws.readyState === WebSocket.OPEN) {
        if (encoded === null) encoded = JSON.stringify(envelope ?? payload);
        c.ws.send(encoded);
      }
    }
  }
}

export const wsHub = new TerminalWebSocketHub();
