# MetaTrader 5 Mobile Terminal — Production Build

A full-stack MetaTrader 5 trading terminal built with **React**, **TypeScript**, **Tailwind CSS**, **Express**, **WebSockets**, **MetaApi Cloud**, and **Neon PostgreSQL**, featuring authentic MT5 screens, multi-broker connectivity, an always-on **Persistent Strategy Worker**, and an **Admin Strategy Intelligence Centre** with strict **48-hour (2-day)** forward demo validation.

## Project Folder Structure

```
├── api/index.ts                    # Vercel serverless Express entrypoint
├── db/
│   ├── migrations/0001..0009       # Neon PostgreSQL schema, RLS & 48h strategy validation
│   ├── migrate.ts                  # Neon PostgreSQL migration runner
│   ├── neon.ts                     # Neon pg.Pool connection helper
│   └── schema.ts                   # Shared TypeScript database entities
├── docs/DEPLOYMENT.md              # Full Neon, Worker, MetaApi & Vercel Hobby guide
├── server/
│   ├── app.ts                      # Express app (Helmet, rate limits, daily crons, routes)
│   ├── strategyWorker.ts           # Standalone persistent background strategy & MetaApi worker
│   ├── brokers/                    # MetaApi, OANDA v20, Alpaca v2 & Paper adapters
│   ├── middleware/                 # Auth, Admin RBAC, Zod validation
│   ├── routes/                     # /api/auth, /brokers, /market, /trading, /admin, /worker
│   ├── services/                   # Crypto, MarketData, StrategyEngine, StrategyEvaluator, Store
│   └── ws/socketServer.ts          # WebSocket real-time hub
├── src/
│   ├── components/admin/           # Hidden Admin Console & Strategy Intelligence Centre
│   ├── components/auth/            # Trader Auth, Account Manager, Broker Login
│   ├── components/mt5/             # Quotes, Charts, Trade, History, Settings, Drawer
│   ├── context/TerminalContext.tsx # Global terminal state & WebSocket/polling client
│   └── App.tsx                     # Responsive mobile 5-tab & desktop multi-pane shell
├── tests/trading.test.ts           # Automated test suite
├── Dockerfile.worker               # Lightweight container for persistent strategy worker
├── fly.worker.toml                 # Economical Fly.io shared-cpu-1x worker config
├── server.ts                       # Full-stack Node HTTP + WS + Vite server
└── vercel.json                     # Vercel routing & Hobby-compliant daily crons
```

## Quick Start

```bash
npm install
cp .env.example .env
# Optional: set DATABASE_URL to your Neon PostgreSQL URL and run:
npm run migrate
# Start full-stack server on http://localhost:3000:
npm run dev
# Or run the standalone persistent background strategy worker:
npm run worker:strategy
```

## Verification & Testing

```bash
npm run lint          # TypeScript check
npm test              # Automated strategy, 48h demo gate, cron & security tests
npm run build         # Production Vite build
```

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full Vercel Hobby, Fly.io/VPS worker, Neon PostgreSQL, and MetaApi configuration instructions.
