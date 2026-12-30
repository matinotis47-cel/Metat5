import 'dotenv/config';
import os from 'node:os';
import { ensureDatabaseReady } from '../db/bootstrap.ts';
import { closeNeonPool, isNeonConfigured } from '../db/neon.ts';
import { metaApiAdapter } from './brokers/metaapiAdapter.ts';
import { marketData } from './services/marketData.ts';
import { store } from './services/store.ts';
import { strategyEngine } from './services/strategyEngine.ts';

const WORKER_KEY = (process.env.STRATEGY_WORKER_ID || 'backend-strategy-worker-01').trim();
const WORKER_REGION = (process.env.WORKER_REGION || 'Fly-iad').trim();
const TICK_INTERVAL_MS = Math.max(5_000, Number(process.env.STRATEGY_TICK_INTERVAL_MS || 15_000));
const HEARTBEAT_INTERVAL_MS = Math.max(10_000, Number(process.env.HEARTBEAT_INTERVAL_MS || 30_000));

async function sendWorkerHeartbeat(status: 'online' | 'degraded' | 'offline') {
  const activeAssignments = await store.listActiveBackendAssignments();
  const lastSummary = strategyEngine.getLastSummary();
  await store.upsertWorkerInstance({
    workerKey: WORKER_KEY,
    hostname: os.hostname(),
    region: WORKER_REGION,
    mt4TerminalPath: 'cloud-metaapi-strategy-worker',
    mt4DataDir: 'neon-postgresql',
    osVersion: `${os.platform()} ${os.release()} (Node ${process.version})`,
    status,
    activeTerminals: activeAssignments.length,
    capabilities: {
      engine: 'BACKEND_METAAPI',
      mode: 'persistent_worker',
      metaApiConfigured: metaApiAdapter.isConfigured(),
      neonConfigured: isNeonConfigured(),
      tickIntervalMs: TICK_INTERVAL_MS,
      lastTickAt: lastSummary?.ranAt ?? null,
      lastTickDurationMs: lastSummary?.durationMs ?? null,
      lastTradesExecuted: lastSummary?.tradesExecuted ?? 0,
    },
  });
}

async function run() {
  console.log(`[StrategyWorker] Booting persistent strategy worker '${WORKER_KEY}'...`);
  await ensureDatabaseReady();

  marketData.start();
  await marketData.ensureFreshQuotes();

  await sendWorkerHeartbeat('online');
  const initialTick = await strategyEngine.runTick();
  console.log(
    `[StrategyWorker] Initial tick complete: checked=${initialTick.checkedAssignments}, evaluated=${initialTick.evaluatedAccounts}, trades=${initialTick.tradesExecuted}, duration=${initialTick.durationMs}ms`
  );

  strategyEngine.start(TICK_INTERVAL_MS);

  const heartbeatTimer = setInterval(() => {
    void sendWorkerHeartbeat('online').catch((err) => {
      console.error('[StrategyWorker] Heartbeat failed:', err?.message || err);
    });
  }, HEARTBEAT_INTERVAL_MS);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[StrategyWorker] Received ${signal}, shutting down cleanly...`);
    clearInterval(heartbeatTimer);
    strategyEngine.stop();
    marketData.stop();
    try {
      await sendWorkerHeartbeat('offline');
    } catch {
      // Ignore network errors during shutdown
    }
    try {
      await closeNeonPool();
    } catch {
      // Ignore pool close errors
    }
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

run().catch((err) => {
  console.error('[StrategyWorker] Fatal startup error:', err);
  process.exit(1);
});
