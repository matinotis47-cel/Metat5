# METAT5 Render Environment Setup Guide

Configure these variables in **Render Dashboard → METAT5 Web Service → Environment**.

All variable names below are verified directly against active reads in the METAT5 codebase (`server/services/configValidation.ts`, `server/services/tradeDerivClient.ts`, `server/services/tradeDerivWsClient.ts`, and `db/bootstrap.ts`).

> **Security notice:** Never paste real secrets into Git, chat, screenshots, or `.env.example`. Do **not** rotate existing `AUTH_SECRET` or `ENCRYPTION_KEY` values.

---

## 1. Secret Ownership & Separation Matrix

Keep the three integration secrets **distinct**:

| Secret | Role | Where to get the real value |
|---|---|---|
| `METAT5_HMAC_SECRET` | `v1=` HMAC-SHA256 signing for outbound/inbound TradeDeriv v2 API requests and stream JWT verification (paired with `METAT5_SERVICE_KEY_ID`) | **Copy identically from TRADE DERIV** (min 16 chars; 64-char hex recommended). |
| `METAT5_SSO_SHARED_SECRET` | SSO ticket assertion validation & `POST /api/integrations/metat5/sso/redeem` | **Copy identically from TRADE DERIV** (distinct from `METAT5_HMAC_SECRET`). |
| `TRADE_DERIV_S2S_SECRET` | Optional separate secret for legacy inbound S2S webhooks (`POST /api/trade-deriv/allocations`, `/withdrawals`, etc.) | **Copy identically from TRADE DERIV** if TRADE DERIV uses a separate S2S webhook secret; otherwise leave blank when TRADE DERIV signs with `METAT5_HMAC_SECRET`. |
| `AUTH_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET`, `ADMIN_PASSWORD` | Independent METAT5-only security keys | Generate uniquely with `openssl rand -hex 32`. **Preserve existing `AUTH_SECRET` and `ENCRYPTION_KEY`.** |
| `DATABASE_URL`, `DIRECT_URL` | Neon PostgreSQL connection strings | Neon Dashboard → Connection Details (`-pooler.` for `DATABASE_URL`, unpooled for `DIRECT_URL`). |

Startup validation (`GET /api/health` → `integrationConfig.secretSeparation`) emits warnings if any two configured secrets share the same value.

---

## 2. Exact Definitive Variables for Render

### Required — Core, Database & Security

| Variable | Status | Example / Value | Notes |
|---|---|---|---|
| `NODE_ENV` | Required | `production` | Enforces `broker_authoritative`, strict SSO, and secure cookies. |
| `METAT5_URL` | Required | `https://metat5.onrender.com` | Canonical METAT5 origin (legacy alias: `APP_URL`). |
| `DATABASE_URL` | Required | `postgresql://USER:PASS@HOST-pooler.../DB?sslmode=require` | **Neon pooled URL** for runtime traffic. |
| `DIRECT_URL` | Required for migrations | `postgresql://USER:PASS@HOST.../DB?sslmode=require` | **Neon direct URL** used only by controlled `npm run migrate`. |
| `AUTH_SECRET` | Required | `REPLACE_WITH_INDEPENDENT_64_CHAR_HEX_AUTH_SECRET` | Independent JWT/session key (`openssl rand -hex 32`). Preserve if set. |
| `ENCRYPTION_KEY` | Required | `REPLACE_WITH_INDEPENDENT_64_CHAR_HEX_ENCRYPTION_KEY` | Independent AES-256-GCM key. **Preserve if set.** |

### Required — TRADE DERIV Broker API, WebSocket & Direct Login

| Variable | Status | Example / Value | Notes |
|---|---|---|---|
| `TRADEDERIV_BASE_URL` | Required | `https://app.dqianalyser.site` | Definitive TRADE DERIV API base URL (legacy alias: `TRADE_DERIV_API_BASE_URL`). |
| `TRADEDERIV_WS_URL` | Required for live events | `wss://app.dqianalyser.site/ws/metat5` | Authenticated broker event WebSocket URL (`wss://` only; authenticates via short-lived HS256 stream JWT in first frame, never in query string). |
| `TRADEDERIV_AUTH_LOGIN_PATH` | Optional (default set) | `/api/integrations/metat5/auth/verify-credentials` | Defaults to `/api/integrations/metat5/auth/verify-credentials` (legacy alias: `TRADE_DERIV_AUTH_LOGIN_PATH`). |
| `TRADEDERIV_STREAM_TOKEN_PATH` | Optional (default set) | `/api/integrations/metat5/stream/token` | Short-lived HS256 stream JWT issuance endpoint signed with `X-MetaT5-*` `v1=` HMAC headers. |
| `METAT5_HMAC_SECRET` | Required | `REPLACE_WITH_THE_EXACT_TRADE_DERIV_METAT5_HMAC_SECRET` | Primary HMAC-SHA256 shared secret (min 16 chars). |
| `METAT5_SERVICE_KEY_ID` | Required | `metat5-primary` | Sent exclusively in `X-MetaT5-Key-Id` (no legacy mirrors). |
| `TRADE_DERIV_S2S_SECRET` | Optional (distinct) | *(set only if separate from `METAT5_HMAC_SECRET`)* | Legacy/separate inbound S2S webhook secret. |
| `TRADE_DERIV_EXECUTION_MODE` | Required | `broker_authoritative` | Always forced to `broker_authoritative` when `NODE_ENV=production`. |
| `TRADE_DERIV_REJECT_STALE_QUOTES` | Required | `true` | Rejects market orders if quote timestamp is older than 60s. |

### Required — TRADE DERIV SSO

| Variable | Status | Example / Value | Notes |
|---|---|---|---|
| `STRICT_SSO_VALIDATION` | Required | `true` | Enforces `iss`, `aud`, `state`, expiry, replay protection, and distinct `METAT5_SSO_SHARED_SECRET`. |
| `AUTO_GRANT_DEMO_CAPITAL` | Required | `false` | TRADE DERIV CFD accounts always start at `0.00` until funded. |
| `METAT5_SSO_ISSUER` | Required | `https://app.dqianalyser.site` | Must match TRADE DERIV issuer identically. |
| `METAT5_SSO_AUDIENCE` | Required | `https://metat5.onrender.com` | Must match METAT5 audience identically. |
| `METAT5_SSO_SHARED_SECRET` | Required | `REPLACE_WITH_THE_EXACT_TRADE_DERIV_SSO_SHARED_SECRET` | Distinct SSO secret (min 16 chars). Required distinctly in strict/production mode. |
| `METAT5_SSO_TICKET_TTL_SEC` | Required | `120` | Max SSO ticket TTL in seconds. |

### Required — Official Deriv Public Market Data ONLY

| Variable | Status | Example / Value | Notes |
|---|---|---|---|
| `DERIV_WS_URL` | Required | `wss://api.derivws.com/trading/v1/options/ws/public` | Public market data and charts only (deprecated `red.derivws.com` is always overridden; no `app_id` required). |

### Optional — Admin, Cron & Free-Tier Tuning

| Variable | Status | Example / Value | Notes |
|---|---|---|---|
| `ENABLE_BACKGROUND_STRATEGY_ENGINE` | Recommended (`false`) | `false` | Allows Neon Free autosuspend when idle. |
| `FORCE_ALWAYS_ON_MARKET_DATA` | Recommended (`false`) | `false` | Pauses Deriv WS 30s after the last browser socket disconnects. |
| `CRON_SECRET` | Optional | `REPLACE_WITH_INDEPENDENT_CRON_SECRET` | Protects `/api/cron/*`. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Optional | *(platform admin)* | Initial admin bootstrap. |
| `TWELVEDATA_API_KEY` | Optional | *(blank unless used)* | Optional historical FX/Metals/Indices candles. |
| `TRADE_DERIV_EVENTS_PATH` | Optional (default set) | `/api/integrations/metat5/accounts/{accountRef}/events` | Incremental sequence-based broker event recovery endpoint (`TRADE_EVENTS_PATH` is **not** supported). |

---

## 3. Legacy Alias Reconciliation Table

| Legacy Alias | Definitive Variable | Conflict Behavior |
|---|---|---|
| `TRADE_DERIV_API_BASE_URL` | `TRADEDERIV_BASE_URL` | Definitive wins; warning logged if both set and differ or only legacy is set |
| `TRADE_DERIV_S2S_KEY_ID` | `METAT5_SERVICE_KEY_ID` | Definitive wins; warning logged if both set and differ |
| `TRADE_DERIV_AUTH_LOGIN_PATH` | `TRADEDERIV_AUTH_LOGIN_PATH` | Definitive wins; warning logged if both set and differ |
| `TRADE_DERIV_SSO_JWT_SECRET` | `METAT5_SSO_SHARED_SECRET` | Definitive wins; warning logged if both set and differ |
| `TRADE_DERIV_SSO_ISSUER` | `METAT5_SSO_ISSUER` | Definitive wins |
| `TRADE_DERIV_SSO_AUDIENCE` | `METAT5_SSO_AUDIENCE` | Definitive wins |
| `APP_URL` | `METAT5_URL` | Definitive wins |
| `JWT_SECRET` | `AUTH_SECRET` | Definitive wins |
| `CREDENTIALS_ENCRYPTION_KEY` | `ENCRYPTION_KEY` | Definitive wins |
| `POSTGRES_URL`, `POSTGRES_PRISMA_URL` | `DATABASE_URL` | Definitive wins |
| `DATABASE_URL_UNPOOLED`, `POSTGRES_URL_NON_POOLING` | `DIRECT_URL` | Definitive wins |

---

## 4. Database Schema Compatibility Note

- The reported **`DATABASE_SCHEMA_ERROR` / missing `metat5_sso_tickets.id` column** belongs to **TRADE DERIV's separate PostgreSQL database**, NOT METAT5's.
- METAT5 stores consumed SSO replay-protection tickets in `sso_consumed_tickets` (primary key `ticket_hash VARCHAR(64)`).
- Migration `0013_schema_compat_and_broker_sync.sql` is strictly additive and idempotent and `GET /api/health` now exposes real `databaseError` and `schemaStatus` values verified against `information_schema.columns`.

---

## 5. Post-Deploy Verification Checklist

1. Set the variables in Render → **Manual Deploy**.
2. Inspect `GET https://metat5.onrender.com/api/health`:
   - `integrationConfig.ok === true`
   - `integrationConfig.secretSeparation.hmacDistinctFromSso === true`
   - `integrationConfig.authLoginPath === "/api/integrations/metat5/auth/verify-credentials"`
   - `deriv.endpointHost === "api.derivws.com"` and `deriv.requiresAppId === false`
   - `tradeDerivWs.configured === true` (and `connected === true` once TRADE DERIV exposes `/ws/metat5`)
   - `databaseError === null`
3. In the separate **TRADE DERIV** repository and Render deployment, confirm `verifyMetaT5Signature`'s canonical string field order/separator matches `${METHOD}\n${EXACT_PATH_WITH_QUERY}\n${timestamp}\n${nonce}\n${sha256Hex(rawBody)}` (signature format `v1=<hex>`) and ensure `POST /api/integrations/metat5/*`, `GET /api/integrations/metat5/accounts/:accountRef/events`, and `/ws/metat5` are deployed with matching secrets. Remove duplicate legacy aliases (e.g., `TRADE_DERIV_S2S_KEY_ID`, `TRADE_DERIV_API_BASE_URL`, `TRADE_DERIV_AUTH_LOGIN_PATH`) from Render once canonical names are set.
