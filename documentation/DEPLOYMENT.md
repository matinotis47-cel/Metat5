# Deployment Guide (Vercel Hobby + Neon PostgreSQL + Persistent Worker + Windows VPS)

1. Apply all SQL migrations (`db/migrations/0001_initial.sql` through `0009_48h_demo_validation_and_worker.sql`) on Neon PostgreSQL (`npm run migrate`).
2. Configure `DATABASE_URL`, `AUTH_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET`, `WORKER_API_SECRET`, and `METAAPI_TOKEN` (plus optional `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `TWELVEDATA_API_KEY`) in Vercel Project Environment Variables for Production.
3. `vercel.json` uses **daily** Hobby-compatible crons (`0 0 * * *` for `/api/cron/worker-health` and `0 1 * * *` for `/api/cron/strategy-reconcile`) so Vercel Hobby deployments never fail on cron frequency limits.
4. Continuous automated MetaApi strategy evaluation, 48-hour forward demo validation monitoring, and execution run in the persistent background worker (`npm run worker:strategy` via `server/strategyWorker.ts`, deployable economically using `fly.worker.toml` / `Dockerfile.worker`, Railway, Render, or VPS).
5. On a Windows VPS (for uploaded `.ex4`/`.ex5` or native `.mq5` terminals), configure MetaTrader WebRequest allowed URLs to include your Vercel deployment URL and run the VPS supervisor daemon.
