-- Neon PostgreSQL Migration 0010: TRADE DERIV SSO Identity Linking, Virtual Paper Accounts & Two-Stage Stop-Limit Orders
-- Strictly additive & idempotent. Never stores real Deriv trading tokens or real account balances.

-- 1. External SSO identity fields on users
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

-- 2. Virtual paper-trading metadata on trading_accounts
ALTER TABLE trading_accounts
  ADD COLUMN IF NOT EXISTS is_virtual_paper BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS initial_capital NUMERIC(18, 2),
  ADD COLUMN IF NOT EXISTS reset_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_trading_accounts_virtual_paper
  ON trading_accounts(user_id, is_virtual_paper)
  WHERE is_virtual_paper = TRUE;

-- 3. Stop-Limit two-stage order tracking on orders
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS limit_price NUMERIC(18, 6),
  ADD COLUMN IF NOT EXISTS stop_triggered_at TIMESTAMPTZ;

-- 4. Seed configurable paper-trading defaults in application_settings
INSERT INTO application_settings (key, value, description)
VALUES
  ('default_virtual_capital', '10000'::jsonb, 'Default starting virtual USD capital for independent paper-trading accounts'),
  ('paper_stop_out_level_pct', '50'::jsonb, 'Margin level percentage threshold for automatic virtual paper-trading stop-out'),
  ('paper_commission_per_lot_usd', '3.5'::jsonb, 'Commission per standard lot in USD for simulated paper-trading orders')
ON CONFLICT (key) DO NOTHING;

-- 5. Seed isolated internal virtual paper-trading broker/server for TRADE DERIV SSO users
INSERT INTO broker_providers (code, name, company, adapter_type, website, requires_api_credentials, is_active)
VALUES (
  'deriv_paper_virtual',
  'Deriv Live Feed (Paper)',
  'METAT5 Internal Paper Clearing',
  'paper_clearing',
  'https://deriv.com',
  FALSE,
  TRUE
)
ON CONFLICT (code) DO NOTHING;

INSERT INTO broker_servers (broker_id, server_name, display_name, classification, platform, region, latency_ms, is_active)
SELECT
  id,
  'METAT5-Deriv-Virtual',
  'METAT5-Deriv-Virtual (Paper)',
  'demo',
  'mt5',
  'Global Live Feed',
  12,
  TRUE
FROM broker_providers
WHERE code = 'deriv_paper_virtual'
ON CONFLICT (server_name) DO NOTHING;
