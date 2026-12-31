-- Neon PostgreSQL Migration 0013:
--   METAT5 Schema Compatibility & Broker WebSocket Sync Hardening
--
--   NOTE ON REPORTED `metat5_sso_tickets.id` / `DATABASE_SCHEMA_ERROR`:
--     The `metat5_sso_tickets` table belongs to TRADE DERIV's separate PostgreSQL
--     database (https://app.dqianalyser.site), NOT to METAT5's database.
--     METAT5 stores consumed SSO replay-protection tickets in `sso_consumed_tickets`
--     (PRIMARY KEY `ticket_hash VARCHAR(64)`). Never create a fake stub
--     `metat5_sso_tickets` table inside METAT5 or weaken schema validation.
--
--   Strictly additive & idempotent. Preserves all prior migrations (0001..0012)
--   and all existing customer, account, order, position, and ledger records.

-- 1. Ensure SSO identity columns exist on users (for older upgraded DBs)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS auth_provider VARCHAR(32) NOT NULL DEFAULT 'local',
  ADD COLUMN IF NOT EXISTS external_user_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS external_email VARCHAR(255),
  ADD COLUMN IF NOT EXISTS sso_linked_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_external_id
  ON users(auth_provider, external_user_id)
  WHERE external_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_external_email
  ON users(external_email)
  WHERE external_email IS NOT NULL;

-- 2. Ensure authoritative TRADE DERIV CFD wallet columns exist on trading_accounts
ALTER TABLE trading_accounts
  ADD COLUMN IF NOT EXISTS margin_reserved NUMERIC(18, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS withdrawable_amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS trade_deriv_user_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS wallet_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS funding_source VARCHAR(32) NOT NULL DEFAULT 'unfunded';

CREATE UNIQUE INDEX IF NOT EXISTS idx_trading_accounts_trade_deriv_user
  ON trading_accounts(trade_deriv_user_id)
  WHERE trade_deriv_user_id IS NOT NULL;

-- 3. Ensure broker WebSocket sequence/cursor column exists on trade_deriv_cfd_links
--    so incremental resync and duplicate event detection survive restarts.
ALTER TABLE trade_deriv_cfd_links
  ADD COLUMN IF NOT EXISTS last_broker_event_seq BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_broker_event_at TIMESTAMPTZ;

-- 4. Ensure fast lookup indexes exist on orders, open_positions, and sessions
CREATE INDEX IF NOT EXISTS idx_orders_external_order_id
  ON orders(external_order_id)
  WHERE external_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_open_positions_external_position_id
  ON open_positions(external_position_id)
  WHERE external_position_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
  ON sessions(expires_at)
  WHERE revoked_at IS NULL;

-- 5. Ensure single-use SSO replay-protection table has all required columns
CREATE TABLE IF NOT EXISTS sso_consumed_tickets (
  ticket_hash VARCHAR(64) PRIMARY KEY,
  jti VARCHAR(128) NOT NULL UNIQUE,
  provider VARCHAR(32) NOT NULL,
  issuer VARCHAR(255),
  audience VARCHAR(255),
  external_user_id VARCHAR(128),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sso_consumed_tickets_expires_at
  ON sso_consumed_tickets(expires_at);

CREATE INDEX IF NOT EXISTS idx_sso_consumed_tickets_external_user_id
  ON sso_consumed_tickets(external_user_id)
  WHERE external_user_id IS NOT NULL;
