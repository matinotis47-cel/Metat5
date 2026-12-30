# Deployment & Operations Guide (Neon PostgreSQL + Vercel + Persistent Strategy Worker)

## 1. Architecture Split (Vercel Hobby Compatible)

- **Vercel (Frontend + Serverless APIs)**: Serves the React SPA (`dist/`) and `/api/*` REST APIs via `api/index.ts`. `vercel.json` retains only **daily** Hobby-compatible crons:
  - `/api/cron/worker-health` (`0 0 * * *`): marks stale workers offline and prunes expired/old revoked sessions.
  - `/api/cron/strategy-reconcile` (`0 1 * * *`): runs daily strategy monitoring & 48-hour demo validation integrity reconciliation.
- **Neon PostgreSQL (Persistent Storage)**: Stores accounts, encrypted credentials, history, strategy evaluations, deterioration alerts, and worker heartbeats.
- **Persistent Background Worker (`server/strategyWorker.ts`)**: Runs continuous automated strategy evaluation, 48-hour forward demo tracking, and MetaApi execution outside Vercel serverless limits.
  - Most economical hosting options:
    - **Fly.io** (`fly.worker.toml` + `Dockerfile.worker`, `shared-cpu-1x` 512MB)
    - **Railway / Render** (always-on Node/Docker service running `npm run worker:strategy`)
    - **Existing VPS** (Node 22 + PM2/systemd running `npm run worker:strategy`)

---

## 2. Environment Variables

Configure the following environment variables in **Vercel** and your **Persistent Worker host** (never commit `.env` or expose secrets):

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Production | Neon PostgreSQL pooled connection string (`postgresql://...?sslmode=require`) |
| `DIRECT_URL` | Migrations | Direct Neon connection string for `npm run migrate` |
| `AUTH_SECRET` / `JWT_SECRET` | Production | Random 64-character hex string used to sign trader and admin JWTs |
| `ENCRYPTION_KEY` / `CREDENTIALS_ENCRYPTION_KEY` | Production | 64-character hex key (32 bytes) for AES-256-GCM broker credential encryption |
| `CRON_SECRET` | Production | Secret bearer token protecting `/api/cron/*` endpoints |
| `WORKER_API_SECRET` | Production | HMAC-SHA256 secret shared with external MT4/MT5 VPS workers & remote worker calls |
| `METAAPI_TOKEN` | Broker Execution | MetaApi Cloud token for external MT4/MT5 broker connectivity & execution |
| `ADMIN_EMAIL` | Recommended | Pre-configured Super Administrator email address |
| `ADMIN_PASSWORD` | Recommended | Pre-configured Super Administrator password |
| `STRATEGY_WORKER_ID` | Optional | Worker identifier (defaults to `backend-strategy-worker-01`) |
| `STRATEGY_TICK_INTERVAL_MS` | Optional | Strategy tick cadence in ms (defaults to `15000`) |
| `HEARTBEAT_INTERVAL_MS` | Optional | Worker heartbeat cadence in ms (defaults to `30000`) |
| `TWELVEDATA_API_KEY` | Optional | External FX/commodity historical OHLC candles key |

---

## 3. Neon PostgreSQL Setup & Migrations

1. Create a Neon project at https://neon.tech and copy both the pooled (`DATABASE_URL`) and direct (`DIRECT_URL`) strings (`?sslmode=require`).
2. Apply migrations (`0001_initial.sql` through `0009_48h_demo_validation_and_worker.sql`):
   ```bash
   DATABASE_URL="postgresql://..." npm run migrate
   ```

---

## 4. Persistent Strategy Worker Deployment (Fly.io / Railway / VPS)

Deploy the worker with the exact same `DATABASE_URL`, `ENCRYPTION_KEY` / `CREDENTIALS_ENCRYPTION_KEY`, `AUTH_SECRET` / `JWT_SECRET`, and `METAAPI_TOKEN`:

- **Fly.io (recommended low-cost shared-cpu-1x)**:
  ```bash
  fly launch --config fly.worker.toml --no-deploy
  fly secrets set DATABASE_URL="..." ENCRYPTION_KEY="..." AUTH_SECRET="..." METAAPI_TOKEN="..." --config fly.worker.toml
  fly deploy --config fly.worker.toml
  ```
- **Node VPS / Railway / Render**:
  Build/install dependencies and start:
  ```bash
  npm run worker:strategy
  ```

---

## 5. Strategy Intelligence Centre Governance (48-Hour Forward Demo Gate)

Every automated strategy must satisfy all server-side gates before an administrator can grant `liveApproved`:
1. `>= 200` completed historical backtest trades (`70%` in-sample) with realistic spread, commission, and slippage.
2. Chronological `30%` out-of-sample split with positive net performance.
3. Profit factor `> 1.30`, maximum drawdown `< 15%`, and positive net expectancy after costs (no arbitrary win-rate minimum).
4. **48 consecutive hours (2 days)** and `>= 10` verified forward demo trades backed by valid broker/MetaApi execution records and actual market data. If required data or execution evidence becomes invalid/incomplete, or parameters change, the 48-hour timer resets automatically server-side.
5. Explicit administrator approval (`liveApproved`) after `ELIGIBLE` classification.
