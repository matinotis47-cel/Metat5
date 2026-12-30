import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { processLiveTickForSymbol } from '../brokers/registry.ts';
import { verifyToken } from '../services/crypto.ts';
import { marketData, type LiveQuote } from '../services/marketData.ts';
import { store } from '../services/store.ts';

interface ClientSocket {
  ws: WebSocket;
  userId: string | null;
  isAdmin: boolean;
  isAlive: boolean;
}

class TerminalWebSocketHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ClientSocket>();
  private tickListenerAttached = false;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private seq = 0;

  private nextEnvelope(payload: Record<string, unknown>): Record<string, unknown> {
    this.seq += 1;
    return { ...payload, seq: this.seq, serverTime: new Date().toISOString() };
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

  public attach(server: HttpServer): void {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', async (ws, req) => {
      const client: ClientSocket = { ws, userId: null, isAdmin: false, isAlive: true };
      this.clients.add(client);

      ws.on('pong', () => {
        client.isAlive = true;
      });

      try {
        const url = new URL(req.url ?? '/ws', 'http://localhost');
        const token = url.searchParams.get('token');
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

      // Send initial snapshot of all quotes (annotated with stale status) + resync signal for auth clients
      const adminSettings = await store.getAdminSettings();
      this.sendSafe(
        ws,
        this.nextEnvelope({
          type: 'init',
          quotes: marketData.getQuotes().map((q) => this.annotateQuote(q)),
          accountClassificationVisibility: adminSettings.accountClassificationVisibility,
        })
      );
      if (client.userId) {
        this.sendSafe(
          ws,
          this.nextEnvelope({ type: 'trade:resync_required', reason: 'ws_connected' })
        );
      }

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };
          if (msg.type === 'ping') {
            client.isAlive = true;
            this.sendSafe(ws, { type: 'pong' });
            return;
          }
          if (msg.type === 'auth' && msg.token) {
            const auth = await this.authenticateToken(msg.token);
            if (auth) {
              client.userId = auth.userId;
              client.isAdmin = auth.isAdmin;
            } else {
              client.userId = null;
              client.isAdmin = false;
            }
          }
        } catch {
          // ignore malformed messages
        }
      });

      ws.on('close', () => {
        this.clients.delete(client);
      });
      ws.on('error', () => {
        this.clients.delete(client);
      });
    });

    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        for (const client of this.clients) {
          if (!client.isAlive || client.ws.readyState !== WebSocket.OPEN) {
            this.clients.delete(client);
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
          }
        }
      }, 30_000);
    }

    if (!this.tickListenerAttached) {
      this.tickListenerAttached = true;
      marketData.on('tick', (quote: LiveQuote) => {
        if (this.clients.size > 0) {
          this.broadcastAll({ type: 'tick', quote: this.annotateQuote(quote) });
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
    if (this.clients.size === 0) return;
    let encoded: string | null = null;
    const envelope =
      payload && typeof payload === 'object'
        ? this.nextEnvelope(payload as Record<string, unknown>)
        : payload;
    for (const c of this.clients) {
      if (c.userId === userId && c.ws.readyState === WebSocket.OPEN) {
        if (encoded === null) encoded = JSON.stringify(envelope);
        c.ws.send(encoded);
      }
    }
  }
}

export const wsHub = new TerminalWebSocketHub();
