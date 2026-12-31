# METAT5 ↔ TRADE DERIV Production Integration Alignment

> **Workspace boundary note:** `docs/METAT5_INTEGRATION_CONTRACT.md` was **not** found in this METAT5 repository. This document records the exact canonical contract implemented on the METAT5 side against the reported TRADE DERIV `/api/metat5/*` interface and explicitly calls out the field-level schema details that must be confirmed against TRADE DERIV's actual contract before claiming live compatibility.

## 1. Authoritative Architecture

| Role | System | URL |
|---|---|---|
| Primary platform, user identity, CFD wallet & funds authority | **TRADE DERIV** | `https://app.dqianalyser.site` |
| Connected internal CFD trading terminal | **METAT5** | `https://metat5.onrender.com` |
| Public market data & historical candles **only** | **Official Deriv Public WS** | `wss://api.derivws.com/trading/v1/options/ws/public` |

Non-negotiable invariants enforced in METAT5:
- Official Deriv OAuth, account balances, cashier APIs, and order execution are **disabled** (`410 Gone` on `provider=deriv_oauth`).
- TRADE DERIV CFD accounts start strictly at **`0.00`** — never granted synthetic `$10,000` demo capital.
- Existing METAT5 UI/UX is preserved without redesign or duplicate login screens.

## 2. Canonical Server-to-Server Contract (`/api/metat5/*`)

### Outbound calls from METAT5 → TRADE DERIV (`TRADE_DERIV_API_BASE_URL`)

| Operation | Method & Path |
|---|---|
| Redeem SSO code | `POST /api/metat5/sso/redeem` |
| Fetch authoritative CFD account | `GET /api/metat5/internal/account` |
| List positions | `GET /api/metat5/internal/positions` |
| List orders | `GET /api/metat5/internal/orders` |
| Read immutable ledger | `GET /api/metat5/internal/ledger` |
| Open position | `POST /api/metat5/internal/positions/open` |
| Modify position SL/TP | `POST /api/metat5/internal/positions/:positionUid/modify` |
| Close position (full/partial) | `POST /api/metat5/internal/positions/:positionUid/close` |
| Place pending/market order | `POST /api/metat5/internal/orders` |
| Reconcile / trade settlement | `POST /api/metat5/internal/reconcile` |
| Transfer funds (allocation/withdrawal) | `POST /api/metat5/internal/funds/transfer` |

*(Optional path overrides `TRADE_DERIV_WALLET_BALANCE_PATH`, `TRADE_DERIV_WALLET_SETTLE_PATH`, and `TRADE_DERIV_WALLET_WITHDRAW_VERIFY_PATH` remain supported; by default they point to `/api/metat5/internal/account`, `/api/metat5/internal/reconcile`, and `/api/metat5/internal/funds/transfer`.)*

### Inbound routes exposed by METAT5 (`https://metat5.onrender.com`)

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/auth/sso/redeem` | Single-use `sso_code` + `state` | Redeems via `POST /api/metat5/sso/redeem`, sets `HttpOnly; Secure; SameSite=None; Partitioned` cookie (HTTPS), maps user & `trade_deriv_cfd` account; releases local code reservation strictly on `502`/`503`/`504` upstream outage |
| `GET /api/auth/sso/handoff` | `?sso_code=&state=` or `?ticket=` | Browser redirect handoff; sets `HttpOnly; Secure; SameSite=None; Partitioned` cookie (HTTPS), `Referrer-Policy: no-referrer`, strips query params |
| `POST /api/auth/sso/exchange` | Signed HS256 JWT assertion | Backward-compatible single-use ticket exchange (`iss`, `aud`, `jti`, `iat`, `<=120s`) |
| `GET /api/auth/sso/session` | `HttpOnly` `oauth_session` cookie | Silent session hydration with sliding expiry renewal (<12h remaining); preserves cookie and returns `503` on transient DB outage |
| `POST /api/auth/sso/logout` | Cookie + Origin CSRF check | Revokes session by `id` or `token_jti` and clears cookie |
| `POST /api/trade-deriv/allocations` | HMAC-SHA256 S2S | Idempotent CFD credit (`initial_cfd_allocation` / `cfd_allocation`) |
| `POST /api/trade-deriv/withdrawals` | HMAC-SHA256 S2S | Margin-buffer-protected withdrawal (`409` if margin rules violated) |
| `GET /api/trade-deriv/accounts/:externalUserId` | HMAC-SHA256 S2S | Real-time balance, equity, margin & withdrawable snapshot |
| `GET /api/trade-deriv/reconciliation/:externalUserId` | HMAC-SHA256 S2S | Local ledger checksum + remote authoritative comparison |
| `GET /api/trade-deriv/status` | Public (non-secret) | Integration capability flags & canonical route map |

## 3. HMAC-SHA256 Signing Specification

```text
canonical = `${timestamp}.${nonce}.${METHOD.toUpperCase()}.${pathOnly}.${rawBody}`
signature = hex(HMAC_SHA256(secret, canonical))
```

Required headers:
- `X-TradeDeriv-Key-Id` (default: `metat5-primary`)
- `X-TradeDeriv-Timestamp` (Unix seconds; max clock skew `±300s`)
- `X-TradeDeriv-Nonce` (unique string, 12–128 chars; replay-rejected)
- `X-TradeDeriv-Signature` (lowercase hex digest, compared with `timingSafeEqual`)
- `X-Idempotency-Key` (included on mutating financial calls)

## 4. Environment Variable Matrix

| Variable | METAT5 | TRADE DERIV | Notes |
|---|---|---|---|
| `METAT5_URL` | Required | Required | `https://metat5.onrender.com` (fallback alias: `APP_URL`) |
| `METAT5_SSO_ISSUER` | Required | Required | Must match identically (fallback alias: `TRADE_DERIV_SSO_ISSUER`) |
| `METAT5_SSO_AUDIENCE` | Required | Required | Must match identically (fallback alias: `TRADE_DERIV_SSO_AUDIENCE`) |
| `METAT5_SSO_SHARED_SECRET` | Required | Required | Min 16 chars; must match identically (fallback alias: `TRADE_DERIV_SSO_JWT_SECRET`) |
| `METAT5_SSO_TICKET_TTL_SEC` | Required | Required | `120` max enforced |
| `TRADE_DERIV_API_BASE_URL` | Required | N/A | `https://app.dqianalyser.site` |
| `TRADE_DERIV_S2S_SECRET` | Required | Required | Min 16 chars; shared HMAC secret |
| `TRADE_DERIV_S2S_KEY_ID` | Optional | Optional | Default `metat5-primary` |
| `DERIV_WS_URL` | Required | N/A | `wss://api.derivws.com/trading/v1/options/ws/public` |
| `ENCRYPTION_KEY` | Required | Independent | 64-char hex AES-256-GCM key; never share or rotate blindly |
| `STRICT_SSO_VALIDATION` | Required | N/A | `true` in production |
| `AUTO_GRANT_DEMO_CAPITAL` | Required | N/A | `false` in production |
| `DATABASE_URL` / `DIRECT_URL` | Required | Independent | Existing Neon URLs preserved |
| `AUTH_SECRET` / `CRON_SECRET` | Required | Independent | Existing secrets preserved |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Required | Independent | Platform admin bootstrap |

## 5. Exact Contract Details Requiring Verification Against TRADE DERIV

Because `docs/METAT5_INTEGRATION_CONTRACT.md` is not present in this workspace, confirm these exact fields on the TRADE DERIV side before live cutover:
1. Exact HMAC header names (`X-TradeDeriv-*` vs any alternate prefix such as `X-MetaT5-*`) and whether the canonical signing string uses `timestamp.nonce.METHOD.path.rawBody` or a different delimiter/order.
2. Whether `POST /api/metat5/sso/redeem` expects `{ sso_code, state }` signed with `METAT5_SSO_SHARED_SECRET` or `TRADE_DERIV_S2S_SECRET`, and the exact response keys (`sub`/`userId`/`externalUserId`, `iss`, `aud`, `exp`/`expiresAt`, `state`).
3. Whether `GET /api/metat5/internal/account` accepts `?externalUserId=` or a path parameter, and exact field names for `allocatedBalance`, `reservedMargin`, `freeMargin`, `equity`, `floatingPnl`, and `realizedPnl`.
4. Exact request/response schemas and HTTP status codes for `/api/metat5/internal/positions/*`, `/api/metat5/internal/orders`, `/api/metat5/internal/reconcile`, and `/api/metat5/internal/funds/transfer`.
5. Exact coordinated logout webhook/endpoint (if any) when a user signs out on TRADE DERIV or METAT5.
6. **Direct customer credential login endpoint** (`TRADE_DERIV_AUTH_LOGIN_PATH`): unset by default because no verified path is documented in this workspace. Supply the exact TRADE DERIV endpoint path, request body (`email`, `password`), and status codes (`401` invalid credentials, `403` disabled account) to activate direct broker-federated login in `POST /api/auth/login`. While unset, federated TRADE DERIV accounts receive HTTP `503` on `POST /api/auth/login`, `409` on `POST /api/auth/register`, and `403` on `POST /api/auth/change-password`.
7. **Broker-authoritative execution & realtime feed contract**: `broker_authoritative` is the default mode and is strictly enforced when `NODE_ENV=production` (even if `TRADE_DERIV_EXECUTION_MODE=local_internal` is mistakenly set). All `trade_deriv_cfd` order placements, modifications, closes, cancellations, and account syncs **fail closed with HTTP `503`** when `TRADE_DERIV_API_BASE_URL` or `TRADE_DERIV_S2S_SECRET` is unset, forward `X-Idempotency-Key` (including `DELETE /api/trading/orders/:id`), preserve upstream HTTP status codes (`409`, `422`, `502`, `503`, `504`), and never fall back to local execution or local tick SL/TP/stop-out mutation. Official Deriv public WS `wss://api.derivws.com/trading/v1/options/ws/public` requires no `app_id` (`appId: null`, `requiresAppId: false`, `endpointVersion: "v1_public"`). Confirm exact response keys (`status`, `positionUid`, `filledPrice`, `closePrice`, `realizedPnl`, `commission`, `swap`, `balanceAfter`) and any TRADE DERIV server-push WebSocket event URL or incremental `TRADE_DERIV_EVENTS_PATH` for sub-second broker-side updates.

## 6. Live Production Probe Findings (2026-12-30)

- **`https://metat5.onrender.com/api/health`** (HTTP `200`):
  - Running recent code exposing `integrationConfig`, `directBrokerLogin`, `executionMode`, and `canonicalTradeDerivPaths`.
  - **Config blockers on Render**: `ENCRYPTION_KEY`, `METAT5_SSO_SHARED_SECRET`, `METAT5_SSO_ISSUER`, `METAT5_SSO_AUDIENCE`, `TRADE_DERIV_API_BASE_URL`, `TRADE_DERIV_S2S_SECRET`, and `TRADE_DERIV_AUTH_LOGIN_PATH` are all missing/unset.
  - **Market-data blocker on Render**: `DERIV_WS_URL` is currently set to deprecated `wss://red.derivws.com/websockets/v3?app_id=1089`, which returns HTTP `530` (`liveDerivQuotesCount: 0`). New code auto-overrides dead `red.derivws.com` to `wss://api.derivws.com/trading/v1/options/ws/public` unless `ALLOW_LEGACY_DERIV_WS=true`.
- **`https://app.dqianalyser.site/api/health`** (HTTP `200`):
  - TRADE DERIV's own database reports `ok: false`, `errorCode: "DATABASE_SCHEMA_ERROR"`.
  - TRADE DERIV's own Deriv feed reports `connected: false` on legacy `wss://red.derivws.com/websockets/v3`.
  - All probed `/api/metat5/*`, `/api/metat5/v2/*`, `/api/v2/*`, `/api/auth/login`, and OpenAPI doc routes returned `404 {"error":"API endpoint not found"}`.

## 7. Render Free & Neon Free Constraints

- Services are deliberately allowed to spin down (Render) and autosuspend (Neon) when idle: no keep-alive pings, `GET /api/health` never wakes PostgreSQL, background 15s strategy DB-polling is OFF unless `ENABLE_BACKGROUND_STRATEGY_ENGINE=true`, and market-data streaming pauses after 30s with zero WebSocket consumers unless `FORCE_ALWAYS_ON_MARKET_DATA=true`.
- **Important production limitation**: Free-tier spin-down and Neon autosuspend introduce cold-start latency and mean METAT5 **cannot** be relied upon as a continuous 24/7 SL/TP or stop-out engine. All open CFD positions, stop-loss, take-profit, margin, and stop-out protections **must** execute inside TRADE DERIV's authoritative broker-side risk engine.
