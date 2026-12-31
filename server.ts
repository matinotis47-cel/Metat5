import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { closeNeonPool } from './db/neon.ts';
import { createApp } from './server/app.ts';
import { logStartupConfigStatus } from './server/services/configValidation.ts';
import { marketData } from './server/services/marketData.ts';
import { strategyEngine } from './server/services/strategyEngine.ts';
import { tradeDerivWsClient } from './server/services/tradeDerivWsClient.ts';
import { wsHub } from './server/ws/socketServer.ts';

async function startServer() {
  logStartupConfigStatus();
  const app = createApp();
  const server = http.createServer(app);

  // Render Free + Neon Free optimization:
  // - Market data runs idle-aware by default (streams only while active terminal WebSocket consumers exist).
  // - Background 15s strategy DB-polling loop stays OFF unless ENABLE_BACKGROUND_STRATEGY_ENGINE=true
  //   so Neon PostgreSQL can autosuspend when idle. Use /api/cron/strategy-tick when scheduled execution is desired.
  const forceAlwaysOnMarket = process.env.FORCE_ALWAYS_ON_MARKET_DATA === 'true';
  marketData.start({ idleAware: !forceAlwaysOnMarket });

  if (process.env.ENABLE_BACKGROUND_STRATEGY_ENGINE === 'true') {
    strategyEngine.start(15_000);
  }
  wsHub.attach(server);
  // Broker /ws/metat5 streams are opened per authenticated user session using short-lived
  // account-scoped HS256 stream JWTs (first-frame auth) after SSO or direct login.

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const enableHmr = process.env.ENABLE_VITE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      plugins: enableHmr
        ? []
        : [
            {
              name: 'disable-vite-hmr-client-ws',
              enforce: 'post',
              transform(code, id) {
                // Vite 8 still serves /@vite/client in middlewareMode with hmrPort=24678
                // even when server.hmr=false and server.ws=false, which triggers an
                // unhandled WebSocket rejection in createWebSocketModuleRunnerTransport.
                if (
                  /[\\/]vite[\\/]dist[\\/]client[\\/]client\.mjs(?:\?|$)/.test(id) &&
                  code.includes('transport.connect(createHMRHandler(handleMessage));')
                ) {
                  return {
                    code: code.replace(
                      'transport.connect(createHMRHandler(handleMessage));',
                      '/* Vite HMR WebSocket transport disabled by server.ts */',
                    ),
                    map: null,
                  };
                }
                return null;
              },
            },
          ],
      server: {
        middlewareMode: true,
        hmr: enableHmr ? { server } : false,
        ws: enableHmr ? undefined : false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`MT5 Terminal server listening on http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    strategyEngine.stop();
    tradeDerivWsClient.stop();
    marketData.stop();
    wsHub.close();
    server.close(() => {
      void closeNeonPool().finally(() => process.exit(0));
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
