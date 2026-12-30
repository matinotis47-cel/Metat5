# XMT Scalper EA v3.0 — Windows VPS MT4 Execution Worker

This standalone Node.js/TypeScript worker service runs directly on a Windows Server VPS alongside MetaTrader 4 (`terminal.exe`). Vercel Serverless Functions handle authentication, admin EA management, risk gates, and MetaApi cloud-g1 orchestration, while this worker supervises isolated MT4 terminals for broker accounts routed to `WINDOWS_VPS`.

## Security & Integrity Guarantees
- Downloads the untouched original `XMT Scalper EA v3.0.ex4` binary from `/api/worker/ex4/XMT_SCALPER_V3` and verifies SHA-256 `ea961728e8933cb7ee3793c3f7574387c7fbe5ba0a40641f557d4722673bad8a` and the `EX-` header before writing to `MQL4/Experts/`.
- Authenticates all requests with HMAC-SHA256 (`x-worker-id`, `x-worker-timestamp`, `x-worker-signature`).
- Prevents duplicate terminal launches per account via `.locks/xmt_<account>.lock`.
- Keeps EA inactive until explicit administrator activation via the hidden Admin EA Console.

## Setup on Windows Server (2019 / 2022)
1. Install Node.js 20+ LTS and MetaTrader 4 terminal (`C:\Program Files (x86)\MetaTrader 4\terminal.exe`).
2. Copy `.env.example` to `.env` inside `/worker/` and configure:
   - `CONTROL_PLANE_URL=https://your-production-domain.vercel.app`
   - `WORKER_API_SECRET=<exact match of Vercel WORKER_API_SECRET>`
   - `WORKER_ID=win-vps-01`
   - `MT4_TERMINAL_PATH=C:\Program Files (x86)\MetaTrader 4\terminal.exe`
   - `MT4_DATA_DIR=C:\MT4Data`
3. Install dependencies and start:
   ```powershell
   cd worker
   npm install
   npm run build
   npm start
   ```
4. For production daemon supervision on Windows VPS, use `pm2` or `nssm`:
   ```powershell
   npm install -g pm2
   pm2 start dist/index.js --name xmt-mt4-worker
   pm2 save
   ```
