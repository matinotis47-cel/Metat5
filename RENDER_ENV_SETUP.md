# METAT5 Render Environment Setup Guide

Configure these variables in **Render Dashboard → METAT5 Web Service → Environment**.

Only active, canonical variable names verified against the METAT5 codebase are listed below. Duplicate aliases and unused names are intentionally omitted.

> **Security notice:** Never paste real secrets into Git, chat, screenshots, or `.env.example`.

---

## 1. Secret Ownership & Copy vs. Generate Rules

| Type | Variables | Where to get the real value |
|---|---|---|
| **Copy identically from TRADE DERIV's Render config** | `METAT5_SSO_SHARED_SECRET`, `TRADE_DERIV_S2S_SECRET`, `TRADE_DERIV_S2S_KEY_ID` | Must match TRADE DERIV character-for-character. Mismatches cause `401` SSO/HMAC rejections. |
| **Generate independently for METAT5 only** | `AUTH_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET`, `ADMIN_PASSWORD` | Generate with `openssl rand -hex 32`. **Do not rotate `ENCRYPTION_KEY`** if encrypted broker credentials already exist in your database. |
| **Copy from Neon PostgreSQL console** | `DATABASE_URL` (pooled), `DIRECT_URL` (direct/unpooled) | Neon Dashboard → Connection Details. Use the `-pooler.` URL for `DATABASE_URL` and the non-pooler URL for `DIRECT_URL`. |
| **Public URLs & flags (safe to pre-fill)** | `METAT5_URL`, `TRADE_DERIV_API_BASE_URL`, `METAT5_SSO_ISSUER`, `METAT5_SSO_AUDIENCE`, `DERIV_WS_URL`, booleans/modes | Use the exact values listed below. |

---

## 2. Exact Variables to Configure in Render

### Required — Core, Database & Security

| Variable | Status | Example / Value | Notes |
|---|---|---|---|
| `NODE_ENV` | Required | `production` | Enables production SPA serving and strict cookie/SSO checks. |
| `METAT5_URL` | Required | `https://metat5.onrender.com` | Canonical METAT5 origin (replaces legacy `APP_URL`). |
| `DATABASE_URL` | Required | `postgresql://USER:PASS@HOST-pooler.../DB?sslmode=require` | **Neon pooled URL** for runtime traffic (max 3 connections, 10s idle timeout). |
| `DIRECT_URL` | Required for migrations | `postgresql://USER:PASS@HOST.../DB?sslmode=require` | **Neon direct (unpooled) URL** used only by controlled `npm run migrate`. |
| `AUTH_SECRET` | Required | `REPLACE_WITH_INDEPENDENT_64_CHAR_HEX_AUTH_SECRET` | Independent METAT5 JWT/session key (`openssl rand -hex 32`, min 16 chars). Replaces legacy `JWT_SECRET`. |
| `ENCRYPTION_KEY` | Required | `REPLACE_WITH_INDEPENDENT_64_CHAR_HEX_ENCRYPTION_KEY` | Independent 64-char hex AES-256-GCM key (`openssl rand -hex 32`). Replaces legacy `CREDENTIALS_ENCRYPTION_KEY`. **Preserve if already set!** |

### Required — TRADE DERIV SSO & Server-to-Server Auth

| Variable | Status | Example / Value | Notes |
|---|---|---|---|
| `STRICT_SSO_VALIDATION` | Required | `true` | Enforces `iss`, `aud`, `state`, expiry, and single-use ticket replay guards. |
| `AUTO_GRANT_DEMO_CAPITAL` | Required | `false` | Ensures TRADE DERIV CFD accounts start at `0.00` (no synthetic capital). |
| `METAT5_SSO_ISSUER` | Required | `https://app.dqianalyser.site` | Must match TRADE DERIV's SSO issuer identically. |
| `METAT5_SSO_AUDIENCE` | Required | `https://metat5.onrender.com` | Must match TRADE DERIV's SSO audience identically. |
| `METAT5_SSO_SHARED_SECRET` | Required | `REPLACE_WITH_THE_EXACT_TRADE_DERIV_SSO_SHARED_SECRET` | **Copy from TRADE DERIV** (min 16 chars). Replaces legacy `TRADE_DERIV_SSO_JWT_SECRET`. |
| `METAT5_SSO_TICKET_TTL_SEC` | Required | `120` | Enforced max SSO ticket lifetime in seconds. |
| `TRADE_DERIV_API_BASE_URL` | Required | `https://app.dqianalyser.site` | Canonical TRADE DERIV API base URL. |
| `TRADE_DERIV_S2S_SECRET` | Required | `REPLACE_WITH_THE_EXACT_TRADE_DERIV_S2S_HMAC_SECRET` | **Copy from TRADE DERIV** (min 16 chars). Used for `X-TradeDeriv-Signature` HMAC-SHA256 signing/verification. |
| `TRADE_DERIV_S2S_KEY_ID` | Optional | `metat5-primary` | Sent in `X-TradeDeriv-Key-Id` header. Default is `metat5-primary`. |
| `TRADE_DERIV_EXECUTION_MODE` | Required | `broker_authoritative` | Forwards orders, SL/TP modify, partial/full close, and cancels directly to TRADE DERIV with zero silent local fallback. |
| `TRADE_DERIV_REJECT_STALE_QUOTES` | Required | `true` | Rejects market orders if quote timestamp is older than 60 seconds. |

### Required — Public Deriv Market Data (Prices & Charts Only)

| Variable | Status | Example / Value | Notes |
|---|---|---|---|
| `DERIV_WS_URL` | Required | `wss://api.derivws.com/trading/v1/options/ws/public` | **Update this on Render!** Live health currently shows deprecated `wss://red.derivws.com/websockets/v3?app_id=1089` returning HTTP `530`. |
| `ALLOW_LEGACY_DERIV_WS` | Optional | `false` | Keep `false` so legacy `red.derivws.com` URLs are overridden to the v1 public endpoint. |

### Optional — Admin, Cron, Free-Tier Efficiency & Data Enrichment

| Variable | Status | Example / Value | Notes |
|---|---|---|---|
| `ENABLE_BACKGROUND_STRATEGY_ENGINE` | Recommended (`false`) | `false` | Prevents 15-second DB polling loops so Neon Free can autosuspend when idle. |
| `FORCE_ALWAYS_ON_MARKET_DATA` | Recommended (`false`) | `false` | Lets market-data polling/Deriv WS pause 30s after the last WebSocket disconnects so Render Free can sleep cleanly. |
| `CRON_SECRET` | Optional | `REPLACE_WITH_INDEPENDENT_CRON_SECRET` | Protects `/api/cron/worker-health`, `/api/cron/strategy-reconcile`, and `/api/cron/strategy-tick`. |
| `ADMIN_EMAIL` | Optional | `REPLACE_WITH_METAT5_ADMIN_EMAIL` | Platform super-admin email for initial bootstrap. |
| `ADMIN_PASSWORD` | Optional | `REPLACE_WITH_STRONG_METAT5_ADMIN_PASSWORD` | Platform super-admin password (overrides one-time claim setup when set). |
| `TWELVEDATA_API_KEY` | Optional | *(leave blank unless you have a key)* | Optional historical OHLC enrichment for FX/Metals/Indices. |

---

## 3. Unresolved Contract Variables (Do NOT Guess)

Leave these blank in Render until confirmed against the deployed TRADE DERIV v2 broker contract:

| Variable | Status | Why it is currently blank |
|---|---|---|
| `TRADE_DERIV_AUTH_LOGIN_PATH` | Unresolved | No contract document is present in this workspace and live probe returned `404` for probed login paths on `https://app.dqianalyser.site`. Supply the exact path (and confirm `email`/`password` JSON schema + `401`/`403` statuses) to enable direct credential login federation in `POST /api/auth/login`. |
| `TRADE_DERIV_EVENTS_PATH` | Unresolved | Incremental sequence-based broker event recovery endpoint is not published on live `https://app.dqianalyser.site`. |
| `TRADE_DERIV_WALLET_BALANCE_PATH` | Optional override | Defaults to `/api/metat5/internal/account`. Set only if TRADE DERIV uses a different path. |
| `TRADE_DERIV_WALLET_SETTLE_PATH` | Optional override | Defaults to `/api/metat5/internal/reconcile`. Set only if TRADE DERIV uses a different path. |
| `TRADE_DERIV_WALLET_WITHDRAW_VERIFY_PATH` | Optional override | Defaults to `/api/metat5/internal/funds/transfer`. Set only if TRADE DERIV uses a different path. |
| `TRADE_DERIV_ORDER_CANCEL_PATH` | Optional override | Defaults to `/api/metat5/internal/orders/{orderUid}/cancel`. Set only if TRADE DERIV uses a different path. |

---

## 4. Candidate Variable Names Audited & Excluded

The following names from earlier reports were verified against the **entire active METAT5 codebase** and excluded so there are zero duplicates or unused variables:

- **Not read anywhere in METAT5 code:**
  - `TRADEDERIV_BASE_URL` → use `TRADE_DERIV_API_BASE_URL`
  - `TRADEDERIV_WS_URL` → not implemented; live upgrade probe to `https://app.dqianalyser.site/ws/metat5` returned `HTTP 200 text/html` (SPA page, not a WebSocket `101` upgrade)
  - `METAT5_HMAC_SECRET` → use `TRADE_DERIV_S2S_SECRET`
  - `METAT5_SERVICE_KEY_ID` → use `TRADE_DERIV_S2S_KEY_ID`
- **Legacy aliases intentionally replaced by canonical names:**
  - `APP_URL` → use `METAT5_URL`
  - `JWT_SECRET` → use `AUTH_SECRET`
  - `CREDENTIALS_ENCRYPTION_KEY` → use `ENCRYPTION_KEY`
  - `TRADE_DERIV_SSO_JWT_SECRET` → use `METAT5_SSO_SHARED_SECRET`
  - `TRADE_DERIV_SSO_ISSUER` → use `METAT5_SSO_ISSUER`
  - `TRADE_DERIV_SSO_AUDIENCE` → use `METAT5_SSO_AUDIENCE`
  - `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING`, `DATABASE_URL_UNPOOLED` → use `DATABASE_URL` (pooled) and `DIRECT_URL` (direct)
  - `DEFAULT_VIRTUAL_CAPITAL` → excluded (conflicts with `AUTO_GRANT_DEMO_CAPITAL=false`)
  - `DERIV_APP_ID` → legacy Deriv v3 only (not required by v1 public WS)

---

## 5. Free-Tier Architecture Notes & Live Blockers

- **Render Free & Neon Free behavior:** Services spin down and Neon autosuspends when idle. `/api/health` does not wake Neon, background 15s strategy polling is OFF, and market-data streaming pauses after 30s with zero active WebSockets. Because of cold starts and idle sleep, **all open CFD SL/TP, margin, and stop-out enforcement must run inside TRADE DERIV's broker-side risk engine.**
- **Current live probe blockers (2026-12-30):**
  1. `https://app.dqianalyser.site/api/health` reports `database.ok: false` (`DATABASE_SCHEMA_ERROR`) and its Deriv feed is disconnected on legacy `red.derivws.com`.
  2. Probed `/api/metat5/*` and `/api/metat5/v2/*` endpoints on `https://app.dqianalyser.site` currently return `404 {"error":"API endpoint not found"}`.
  3. `https://metat5.onrender.com/api/health` is missing `ENCRYPTION_KEY`, `METAT5_SSO_*`, `TRADE_DERIV_API_BASE_URL`, `TRADE_DERIV_S2S_SECRET`, and `TRADE_DERIV_AUTH_LOGIN_PATH`, and still has `DERIV_WS_URL` set to `red.derivws.com`.

---

## 6. Post-Configure Verification Checklist

1. Save variables in Render → **Manual Deploy** (Deploy latest commit).
2. Check `GET https://metat5.onrender.com/api/health`:
   - Confirm `integrationConfig.ok: true` (or only expected warnings for unset `TRADE_DERIV_AUTH_LOGIN_PATH` / `TRADE_DERIV_EVENTS_PATH`).
   - Confirm `deriv.endpointHost === "api.derivws.com"`.
   - Confirm `tradeDerivS2SInboundConfigured: true` and `tradeDerivS2SOutboundConfigured: true`.
   - Confirm `autoGrantDefaultCapital: false` and `officialDerivAccountAuthEnabled: false`.
3. Once TRADE DERIV resolves its `DATABASE_SCHEMA_ERROR` and publishes its `/api/metat5/*` endpoints, verify SSO redemption, direct login (after setting `TRADE_DERIV_AUTH_LOGIN_PATH`), and an idempotent test order/modify/close round-trip.
