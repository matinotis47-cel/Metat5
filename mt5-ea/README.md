# XMT Configurable MT5 Expert Advisor (`mt5-ea/`)

Native MQL5 modular Expert Advisor implementation extending the MT5 trading platform while preserving the existing Vercel + Neon + Windows VPS architecture.

## Confirmed Deployment Rules
- **One dedicated MT5 terminal per trading account** (isolated `/portable` data directory on Windows VPS).
- **One EA instance per terminal/account**, bound strictly to `InpInstanceId`, `InpExpectedServer`, and `InpExpectedLogin`.
- **Admin-only configuration & strategy selection**: users can monitor balance, equity, margin, runtime state, and trade events, but cannot alter EA parameters or risk limits.
- **Explicit Live Trading Approval**: real accounts require explicit `g_live_approved` server authorization in addition to general admin authorization (`g_admin_approved`).
- **Fail-closed safety**: attaching `XMT_Configurable_EA.mq5` to a chart never self-authorizes trading (`InpEnableTrading` and server authorization remain disabled until verified).

## Directory Structure
- `Experts/XMT_Configurable_EA.mq5` — Primary native MT5 Expert Advisor entrypoint
- `Include/XMT/Core/` — Identity, controller, server authorization, config, and state machine
- `Include/XMT/Market/` — Symbol discovery, normalized market data, and spread/session filters
- `Include/XMT/Strategies/` — `IStrategy` interface + Trend, Breakout, Mean Reversion, Momentum modules
- `Include/XMT/Trading/` — Signal evaluation, per-account risk guard, position sizer, `CTrade` execution, and position manager
- `Include/XMT/Integration/` — HTTPS signed API client, terminal heartbeat, and `OnTradeTransaction` event reporter
- `Include/XMT/Utilities/` — Structured logger and parameter validators
- `Presets/` — `.set` presets (`Demo_Conservative.set`, `Demo_Balanced.set`)
- `Tests/` — Strategy, risk, and authorization gate MQL5 verification scripts
