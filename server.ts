import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createApp } from './server/app.ts';
import { logStartupConfigStatus } from './server/services/configValidation.ts';
import { marketData } from './server/services/marketData.ts';
import { strategyEngine } from './server/services/strategyEngine.ts';
import { wsHub } from './server/ws/socketServer.ts';

async function startServer() {
  logStartupConfigStatus();
  const app = createApp();
  const server = http.createServer(app);

  // Start live market data polling, backend strategy engine, and attach WebSocket hub
  marketData.start();
  strategyEngine.start(15_000);
  wsHub.attach(server);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
    marketData.stop();
    wsHub.close();
    server.close(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
