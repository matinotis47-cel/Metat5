import crypto from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { ensureDatabaseReady, isDatabaseInitialized } from '../db/bootstrap.ts';
import { adminRouter } from './routes/admin.ts';
import { authRouter } from './routes/auth.ts';
import { brokersRouter } from './routes/brokers.ts';
import { marketRouter } from './routes/market.ts';
import { handleOAuthCallback, ssoRouter } from './routes/sso.ts';
import { tradeDerivRouter } from './routes/tradeDeriv.ts';
import { tradingRouter } from './routes/trading.ts';
import { workerRouter } from './routes/worker.ts';
import { validateIntegrationConfig } from './services/configValidation.ts';
import { verifyToken } from './services/crypto.ts';
import { marketData } from './services/marketData.ts';
import { store } from './services/store.ts';
import { strategyEngine } from './services/strategyEngine.ts';
import { strategyEvaluator } from './services/strategyEvaluator.ts';
import { getTradeDerivS2SConfig } from './services/tradeDerivClient.ts';

function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function isAuthorizedCronCaller(req: express.Request): Promise<boolean> {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const headerSecret = String(req.headers['x-cron-secret'] || '').trim();

  if (cronSecret) {
    if (authHeader.startsWith('Bearer ') && safeStringEqual(authHeader.slice(7).trim(), cronSecret)) {
      return true;
    }
    if (headerSecret && safeStringEqual(headerSecret, cronSecret)) {
      return true;
    }
  }

  if (authHeader.startsWith('Bearer ')) {
    const payload = verifyToken(authHeader.slice(7).trim());
    if (payload?.isAdmin && payload.role === 'super_admin') {
      const session = await store.getSessionByJti(payload.jti);
      if (
        session &&
        session.isAdminSession &&
        !session.revokedAt &&
        new Date(session.expiresAt).getTime() > Date.now()
      ) {
        return true;
      }
    }
  }

  return false;
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      frameguard: false, // Required for iframe preview embedding
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(
    express.json({
      limit: '8mb',
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf.toString('utf8');
      },
    })
  );

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again shortly.' },
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.use('/api/auth', authLimiter);
  app.use('/api/admin/auth', authLimiter);
  app.use('/api', apiLimiter);

  app.get('/api/health', async (_req, res) => {
    let dbError: string | null = null;
    try {
      await ensureDatabaseReady();
    } catch (err: any) {
      dbError = err?.message ? String(err.message).slice(0, 180) : 'Database initialization failed';
    }
    res.json({
      status: dbError ? 'degraded' : 'ok',
      runtime: process.env.VERCEL ? 'vercel_serverless' : 'node_server',
      database: store.isPostgresActive() ? 'neon_postgresql' : 'local_store',
      databaseInitialized: isDatabaseInitialized(),
      databaseError: dbError,
      config: {
        databaseConfigured: store.isPostgresActive(),
        authSecretConfigured: Boolean((process.env.AUTH_SECRET || process.env.JWT_SECRET)?.trim()),
        encryptionKeyConfigured: Boolean(
          (process.env.ENCRYPTION_KEY || process.env.CREDENTIALS_ENCRYPTION_KEY)?.trim()
        ),
      },
      quotesLoaded: marketData.getQuotes().length,
      deriv: marketData.getDerivStatus(),
      brokerAuthority: 'trade_deriv',
      officialDerivAccountAuthEnabled: false,
      marketDataOnlyDeriv: true,
      autoGrantDefaultCapital: false,
      tradeDerivS2SInboundConfigured: getTradeDerivS2SConfig().secretConfigured,
      tradeDerivS2SOutboundConfigured: getTradeDerivS2SConfig().configured,
      integrationConfig: validateIntegrationConfig(),
      timestamp: new Date().toISOString(),
    });
  });

  // Ensure database schema & seed data are initialized before any API route executes
  app.use('/api', async (_req, res, next) => {
    try {
      await ensureDatabaseReady();
      next();
    } catch (err: any) {
      console.error('[DBBootstrap] Initialization error:', err);
      res.status(503).json({
        error: `Database initialization failed: ${err?.message || 'Unable to connect to PostgreSQL.'}`,
      });
    }
  });

  // Vercel Cron / External Health Check endpoint for stale Windows VPS workers
  app.get('/api/cron/worker-health', async (req, res) => {
    if (!(await isAuthorizedCronCaller(req))) {
      res.status(401).json({ error: 'Unauthorized cron caller' });
      return;
    }

    const workers = await store.listWorkerInstances();
    const now = Date.now();
    const staleThresholdMs = 3 * 60 * 1000;
    const markedOffline: string[] = [];

    for (const w of workers) {
      if (w.status === 'online' && w.lastHeartbeatAt) {
        const ageMs = now - new Date(w.lastHeartbeatAt).getTime();
        if (ageMs > staleThresholdMs) {
          await store.upsertWorkerInstance({
            workerKey: w.workerKey,
            hostname: w.hostname,
            region: w.region,
            mt4TerminalPath: w.mt4TerminalPath,
            mt4DataDir: w.mt4DataDir,
            osVersion: w.osVersion,
            status: 'offline',
            activeTerminals: 0,
            capabilities: w.capabilities,
          });
          markedOffline.push(w.workerKey);
        }
      }
    }

    const [purgedSessions, purgedSsoTickets] = await Promise.all([
      store.purgeExpiredSessions(),
      store.purgeExpiredSsoTickets(),
    ]);

    res.json({
      ok: true,
      checkedWorkers: workers.length,
      markedOffline,
      purgedSessions,
      purgedSsoTickets,
      timestamp: new Date().toISOString(),
    });
  });

  // Daily Vercel Hobby Cron: Strategy monitoring, 48h demo timer integrity & stale worker reconciliation
  app.get('/api/cron/strategy-reconcile', async (req, res) => {
    if (!(await isAuthorizedCronCaller(req))) {
      res.status(401).json({ error: 'Unauthorized cron caller' });
      return;
    }

    const [monitorResult, workers] = await Promise.all([
      strategyEvaluator.runLightweightMonitorIfDue(true),
      store.listWorkerInstances(),
    ]);

    const now = Date.now();
    const staleThresholdMs = 3 * 60 * 1000;
    const staleWorkers: string[] = [];
    for (const w of workers) {
      if (w.status === 'online' && w.lastHeartbeatAt) {
        if (now - new Date(w.lastHeartbeatAt).getTime() > staleThresholdMs) {
          await store.upsertWorkerInstance({
            workerKey: w.workerKey,
            hostname: w.hostname,
            region: w.region,
            mt4TerminalPath: w.mt4TerminalPath,
            mt4DataDir: w.mt4DataDir,
            osVersion: w.osVersion,
            status: 'offline',
            activeTerminals: 0,
            capabilities: w.capabilities,
          });
          staleWorkers.push(w.workerKey);
        }
      }
    }

    res.json({
      ok: true,
      ...monitorResult,
      staleWorkers,
      timestamp: new Date().toISOString(),
    });
  });

  // Authenticated manual/external invocation endpoint for Backend Automated Strategy Engine (not scheduled on Vercel Hobby cron)
  app.get('/api/cron/strategy-tick', async (req, res) => {
    if (!(await isAuthorizedCronCaller(req))) {
      res.status(401).json({ error: 'Unauthorized cron caller' });
      return;
    }

    await marketData.ensureFreshQuotes();
    const summary = await strategyEngine.runTick();
    res.json({ ok: true, ...summary });
  });

  app.use('/api/auth/sso', ssoRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/trade-deriv', tradeDerivRouter);
  app.use('/api/brokers', brokersRouter);
  app.use('/api/market', marketRouter);
  app.use('/api/trading', tradingRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/worker', workerRouter);

  // OAuth callback routes (both with and without trailing slash)
  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    try {
      await ensureDatabaseReady();
    } catch (err: any) {
      console.error('[SSO Callback] DB init error:', err?.message || err);
    }
    await handleOAuthCallback(req, res);
  });

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[ServerError]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
