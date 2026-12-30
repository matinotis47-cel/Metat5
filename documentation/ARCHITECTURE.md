# System Architecture (Vercel + Neon + Persistent Strategy Worker + MetaApi)

## Overview
- **Frontend & API Control Plane (Vercel)**: React + Vite SPA and Express serverless API (`api/index.ts`), plus daily Hobby maintenance/reconciliation crons (`/api/cron/worker-health`, `/api/cron/strategy-reconcile`).
- **Database (Neon PostgreSQL)**: Pooled connection management (`db/neon.ts`), migrations `0001` through `0009`, encrypted credentials, strategy evaluations, 48-hour demo timer state, and append-only audit logs.
- **Persistent Strategy Worker (`server/strategyWorker.ts`)**: Runs continuous `strategyEngine` ticks, MetaApi Cloud execution, and 15-minute `strategyEvaluator` deterioration/48h timer integrity checks outside Vercel serverless limits.
- **Strategy Intelligence Centre**: Screens strategies with `>= 200` historical backtest trades, chronological 70/30 in-sample/out-of-sample testing, realistic spreads/commissions/slippage, PF `> 1.30`, max drawdown `< 15%`, positive net expectancy, and **48 consecutive hours (2 days)** of verified forward demo trading before explicit admin live approval.
- **Windows VPS Terminals**: Dedicated MT4/MT5 terminals running uploaded `.ex4`/`.ex5` binaries or `XMT_Configurable_EA.mq5` with signed HMAC authorization checks.
