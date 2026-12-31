# METAT5 ↔ TRADE DERIV v2 Authoritative Integration Contract

> **Workspace boundary:** This document records the exact **METAT5** client/adapter implementation inside this repository adapted to the exported **TRADE DERIV v2** contract. Live Render deployments and the separate **TRADE DERIV** repository/database were **not** modified or live-verified from this workspace.

## 1. Authoritative Architecture

| Role | System | URL |
|---|---|---|
| Sole CFD broker, identity, accounts, execution, margin & financial authority | **TRADE DERIV v2** | `https://app.dqianalyser.site` |
| Customer-facing CFD trading terminal | **METAT5** | `https://metat5.onrender.com` |
| Public market data & historical candles **only** (no App ID required) | **Official Deriv Public WS** | `wss://api.derivws.com/trading/v1/options/ws/public` |

Invariants:
- Deprecated `red.derivws.com` and legacy `DERIV_APP_ID` query parameters are removed/overridden.
- Official Deriv OAuth, account balances, cashier APIs, and trade execution are **disabled** (`410 Gone`).
- All CFD trading operations are broker-authoritative on TRADE DERIV with zero synthetic balances or silent local/paper fallback.

---

## 2. Canonical HTTP HMAC-SHA256 Authentication

Every outbound S2S request to TRADE DERIV sends **only** these 4 authentication headers (no `X-TradeDeriv-*` or `X-MetaT5-Service-Key-Id` mirrors):
- `X-MetaT5-Key-Id`: `METAT5_SERVICE_KEY_ID` (default: `metat5-primary`)
- `X-MetaT5-Timestamp`: integer Unix seconds (accepted window `±300s`)
- `X-MetaT5-Nonce`: cryptographically random string matching `^[A-Za-z0-9_-]{16,128}$`, unique per request
- `X-MetaT5-Signature`: `v1=<lowercase hexadecimal HMAC-SHA256>`
- `Idempotency-Key`: sent on mutating financial/order endpoints

Canonical signing string implemented in `server/services/tradeDerivClient.ts`:
```text
METHOD                = uppercase HTTP method (GET, POST, PATCH, ...)
EXACT_PATH_WITH_QUERY = exact pathname and query string, preserving ordering and encoding as sent
bodyHash              = lowercase hex SHA-256(UTF-8 rawBody)
canonical             = `${METHOD}\n${EXACT_PATH_WITH_QUERY}\n${timestamp}\n${nonce}\n${bodyHash}`
signature             = `v1=${hex(HMAC_SHA256(METAT5_HMAC_SECRET, canonical))}`
```
*(Note: `docs/METAT5_INTEGRATION_CONTRACT.md` is not present in this repository; this file records the contract alignment applied inside METAT5.)*

---

## 3. Direct Customer Login (`POST /api/integrations/metat5/auth/verify-credentials`)

Request JSON:
```json
{
  "email": "customer@example.com",
  "password": "customer-password",
  "accountRef": "optional",
  "isVirtual": false
}
```

Mapped response JSON:
```json
{
  "ok": true,
  "user": {
    "userId": "...",
    "email": "...",
    "fullName": "...",
    "country": "...",
    "status": "...",
    "emailVerified": true
  },
  "accounts": [],
  "primaryAccount": {},
  "stream": {
    "token": "...",
    "expiresAt": "...",
    "expiresInSeconds": 300
  }
}
```

Mapping rules:
- `user.userId` maps to METAT5's stable `externalUserId`.
- `accounts` and `primaryAccount` map via `normalizeTradeDerivAccount()`, which does **not** assume `cfdAccountId` exists unless returned.
- `stream` is consumed **server-side only** and never exposed in browser JSON.
- Submitted plaintext passwords are never logged or persisted.
- Respects `401` (invalid credentials) and `403` (disabled/suspended account) without creating duplicate users.

---

## 4. WebSocket Authentication (`wss://app.dqianalyser.site/ws/metat5`)

- Stream JWT endpoint: `POST /api/integrations/metat5/stream/token` (and per-account `POST /api/integrations/metat5/accounts/:accountRef/stream-token`), authenticated via the exact `X-MetaT5-*` `v1=` HMAC headers above.
- WebSocket connects with **zero query parameters** and sends `Origin: https://metat5.onrender.com` (from `METAT5_URL`).
- First-frame auth message:
  ```json
  {
    "type": "auth",
    "token": "<short-lived-stream-token>",
    "sinceSeq": 0
  }
  ```
- Stream JWT verification parameters (`verifyTradeDerivStreamJwt()` — verification only; never mints tokens locally):
  - Issuer: `trade-deriv-broker`
  - Audience: `metat5-stream`
  - Scope: `metat5_stream`
  - TTL: `300` seconds
  - Signing key derivation: `HMAC-SHA256(METAT5_HMAC_SECRET, "metat5-broker-stream-v2")`
- Close code handling:
  - `4001`: unauthorized/expired token — clears token, re-requests stream JWT, reconnects with backoff.
  - `4003`: forbidden/account ownership violation — clears token and halts reconnect loop for that stream.
- Strict account ownership enforcement, 30s `ping`/`pong` heartbeat, proactive renewal 30s before expiry, and `resync` sequence recovery (`sinceSeq`).

---

## 5. Exported TradeDeriv v2 Broker API Routes (`/api/integrations/metat5`)

| Method | Path | Client Method |
|---|---|---|
| `GET` | `/api/integrations/metat5/status` | `getStatus()` (public read-only; live-verified `200`) |
| `GET` | `/api/integrations/metat5/config` | `getConfig()` (requires customer auth on live TradeDeriv) |
| `GET` | `/api/integrations/metat5/accounts` | `listAccounts()` (requires customer auth on live TradeDeriv) |
| `POST` | `/api/integrations/metat5/auth/verify-credentials` | `verifyCustomerCredentials()` (HMAC S2S) |
| `POST` | `/api/integrations/metat5/sso/tickets` | `createSsoTicket()` (requires customer auth on live TradeDeriv) |
| `POST` | `/api/integrations/metat5/sso/tickets/:ticketId/revoke` | `revokeSsoTicket()` (requires customer auth on live TradeDeriv) |
| `POST` | `/api/integrations/metat5/sso/redeem` | `redeemSsoCode()` (HMAC S2S) |
| `POST` | `/api/integrations/metat5/sso/revoke` | `revokeSsoSession()` (HMAC S2S) |
| `POST` | `/api/integrations/metat5/stream/token` | `requestStreamToken()` (HMAC S2S) |
| `POST` | `/api/integrations/metat5/accounts/:accountRef/stream-token` | `requestAccountStreamToken()` (requires customer auth on live TradeDeriv) |
| `GET` | `/api/integrations/metat5/instruments` | `getInstruments()` (HMAC S2S) |
| `GET` | `/api/integrations/metat5/instruments/:symbol` | `getInstrument()` (HMAC S2S) |
| `GET` | `/api/integrations/metat5/quotes` | `getQuotes()` (HMAC S2S) |
| `GET` | `/api/integrations/metat5/candles` | `getCandles()` (HMAC S2S) |
| `GET` | `/api/integrations/metat5/accounts/:accountRef` | `getAccountByRef()` (HMAC S2S) |
| `GET` | `/api/integrations/metat5/accounts/by-user/:externalUserId` | `getAccountByUser()` / `fetchAuthoritativeCfdAccount()` (HMAC S2S) |
| `GET` | `/api/integrations/metat5/accounts/:accountRef/snapshot` | `getAccountSnapshot()` / `fetchAuthoritativeCfdAccount()` (HMAC S2S) |
| `GET` | `/api/integrations/metat5/accounts/:accountRef/positions` | `fetchPositions()` (HMAC S2S) |
| `GET` | `/api/integrations/metat5/accounts/:accountRef/orders` | `fetchOrders()` (HMAC S2S) |
| `POST` | `/api/integrations/metat5/accounts/:accountRef/orders` | `createOrder()` (`Idempotency-Key`, HMAC S2S) |
| `PATCH` | `/api/integrations/metat5/accounts/:accountRef/orders/:orderId` | `modifyOrder()` (`Idempotency-Key`, HMAC S2S) |
| `POST` | `/api/integrations/metat5/accounts/:accountRef/orders/:orderId/cancel` | `cancelOrder()` (`Idempotency-Key`, HMAC S2S) |
| `PATCH` | `/api/integrations/metat5/accounts/:accountRef/positions/:positionId` | `modifyPosition()` (`Idempotency-Key`, HMAC S2S) |
| `POST` | `/api/integrations/metat5/accounts/:accountRef/positions/:positionId/close` | `closePosition()` (`Idempotency-Key`, HMAC S2S) |
| `GET` | `/api/integrations/metat5/accounts/:accountRef/deals` | `fetchDeals()` (HMAC S2S) |
| `GET` | `/api/integrations/metat5/accounts/:accountRef/events` | `fetchEventsSince()` (HMAC S2S) |
| `POST` | `/api/integrations/metat5/accounts/:accountRef/risk-check` | `riskCheck()` (HMAC S2S) |
| `POST` | `/api/integrations/metat5/rollover/swap` | `triggerRolloverSwap()` (`Idempotency-Key`, HMAC S2S) |
| `POST` | `/api/integrations/metat5/allocations` | `createAllocation()` (requires customer auth on live TradeDeriv) |
| `POST` | `/api/integrations/metat5/withdrawals` | `createWithdrawal()` (requires customer auth on live TradeDeriv) |
| `POST` | `/api/integrations/metat5/accounts/:accountRef/margin-sync` | `syncMargin()` (HMAC S2S) |
| `POST` | `/api/integrations/metat5/accounts/:accountRef/reconcile` | `reconcile()` / `notifyTradeSettlement()` (`Idempotency-Key`, HMAC S2S) |
| `GET` | `/api/integrations/metat5/ledger` | `fetchLedger()` (requires customer auth on live TradeDeriv) |
| `GET` | `/api/integrations/metat5/reconciliation/reports` | `fetchReconciliationReports()` (HMAC S2S) |

---

## 6. Canonical Environment Variables

- `NODE_ENV=production`
- `TRADEDERIV_BASE_URL=https://app.dqianalyser.site`
- `TRADEDERIV_WS_URL=wss://app.dqianalyser.site/ws/metat5`
- `TRADEDERIV_AUTH_LOGIN_PATH=/api/integrations/metat5/auth/verify-credentials`
- `TRADEDERIV_STREAM_TOKEN_PATH=/api/integrations/metat5/stream/token`
- `METAT5_SERVICE_KEY_ID=metat5-primary`
- `METAT5_HMAC_SECRET=<exact match with TradeDeriv>`
- `METAT5_SSO_SHARED_SECRET=<distinct matching SSO secret if used>`
- `TRADE_DERIV_S2S_SECRET=<distinct legacy S2S secret only if required>`
- `DERIV_WS_URL=wss://api.derivws.com/trading/v1/options/ws/public`
- Existing `DATABASE_URL`, `AUTH_SECRET`, and `ENCRYPTION_KEY` kept unchanged (never rotated).
