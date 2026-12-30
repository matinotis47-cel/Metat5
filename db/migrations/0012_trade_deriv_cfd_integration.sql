-- Neon PostgreSQL Migration 0012:
--   TRADE DERIV Authoritative CFD Wallet & Internal Trading Terminal Integration
--   - Removes automatic $10,000 demo capital default for TRADE DERIV accounts
--   - Disables official Deriv account authentication (public market data ONLY)
--   - Adds trade_deriv_cfd_links, immutable wallet_transfers, reconciliation_runs
--   - Extends trading_accounts with CFD allocation & withdrawal reservation columns
--   - Seeds TRADE DERIV broker provider & TRADE-DERIV-CFD server
-- Strictly additive & idempotent. Preserves all prior migrations (0001..0011).

-- 1. Extend trading_accounts with authoritative TRADE DERIV CFD wallet fields
ALTER TABLE trading_accounts
  ADD COLUMN IF NOT EXISTS margin_reserved NUMERIC(18, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS withdrawable_amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS trade_deriv_user_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS wallet_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS funding_source VARCHAR(32) NOT NULL DEFAULT 'unfunded';

CREATE UNIQUE INDEX IF NOT EXISTS idx_trading_accounts_trade_deriv_user
  ON trading_accounts(trade_deriv_user_id)
  WHERE trade_deriv_user_id IS NOT NULL;

-- 2. Authoritative mapping between TRADE DERIV user identities and METAT5 CFD accounts
CREATE TABLE IF NOT EXISTS trade_deriv_cfd_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_user_id VARCHAR(128) NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL UNIQUE REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  account_number VARCHAR(64) NOT NULL,
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  authoritative_balance NUMERIC(18, 2) NOT NULL DEFAULT 0,
  reserved_margin NUMERIC(18, 2) NOT NULL DEFAULT 0,
  withdrawable_amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
  last_reconciled_at TIMESTAMPTZ,
  reconciliation_status VARCHAR(32) NOT NULL DEFAULT 'pending',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_td_cfd_links_user_id ON trade_deriv_cfd_links(user_id);

-- 3. Immutable append-only CFD wallet transfer log (allocations in / withdrawals out)
CREATE TABLE IF NOT EXISTS wallet_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq_no BIGSERIAL NOT NULL,
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  external_transfer_id VARCHAR(128),
  external_user_id VARCHAR(128) NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  direction VARCHAR(24) NOT NULL CHECK (direction IN ('allocation_in', 'withdrawal_out')),
  amount NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  balance_before NUMERIC(18, 2) NOT NULL,
  balance_after NUMERIC(18, 2) NOT NULL,
  free_margin_before NUMERIC(18, 2) NOT NULL DEFAULT 0,
  free_margin_after NUMERIC(18, 2) NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'rejected')),
  reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  reconciled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_transfers_account_seq
  ON wallet_transfers(account_id, seq_no DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_transfers_external_user
  ON wallet_transfers(external_user_id, created_at DESC);

ALTER TABLE wallet_transfers ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION prevent_wallet_transfers_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'wallet_transfers is append-only; % operations are prohibited', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_wallet_transfers_no_update ON wallet_transfers;
CREATE TRIGGER trg_wallet_transfers_no_update
  BEFORE UPDATE ON wallet_transfers
  FOR EACH ROW EXECUTE FUNCTION prevent_wallet_transfers_mutation();

DROP TRIGGER IF EXISTS trg_wallet_transfers_no_delete ON wallet_transfers;
CREATE TRIGGER trg_wallet_transfers_no_delete
  BEFORE DELETE ON wallet_transfers
  FOR EACH ROW EXECUTE FUNCTION prevent_wallet_transfers_mutation();

-- 4. Cross-system reconciliation audit records
CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_user_id VARCHAR(128) NOT NULL,
  account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  metat5_balance NUMERIC(18, 2) NOT NULL,
  authoritative_balance NUMERIC(18, 2),
  discrepancy NUMERIC(18, 2),
  ledger_net_sum NUMERIC(18, 2) NOT NULL,
  ledger_consistent BOOLEAN NOT NULL,
  used_margin NUMERIC(18, 2) NOT NULL DEFAULT 0,
  free_margin NUMERIC(18, 2) NOT NULL DEFAULT 0,
  open_positions_count INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_runs_account
  ON reconciliation_runs(account_id, created_at DESC);

-- 5. Seed TRADE DERIV as the authoritative broker & CFD account provider
INSERT INTO broker_providers (code, name, company, adapter_type, website, requires_api_credentials, is_active)
VALUES (
  'trade_deriv',
  'TRADE DERIV CFDs',
  'TRADE DERIV Platform',
  'trade_deriv_cfd',
  'https://metat5.onrender.com',
  FALSE,
  TRUE
)
ON CONFLICT (code) DO UPDATE SET
  adapter_type = EXCLUDED.adapter_type,
  name = EXCLUDED.name,
  company = EXCLUDED.company,
  is_active = TRUE;

INSERT INTO broker_servers (broker_id, server_name, display_name, classification, platform, region, latency_ms, is_active)
SELECT
  bp.id,
  'TRADE-DERIV-CFD',
  'TRADE-DERIV-CFD (Platform Allocation)',
  'real',
  'mt5',
  'Platform Core',
  5,
  TRUE
FROM broker_providers bp
WHERE bp.code = 'trade_deriv'
ON CONFLICT (server_name) DO UPDATE SET
  classification = 'real',
  is_active = TRUE;

-- 6. Policy settings: disable automatic $10k fake grants & official Deriv account auth
INSERT INTO application_settings (key, value, description)
VALUES
  ('broker_authority', '"trade_deriv"'::jsonb, 'TRADE DERIV is the authoritative broker, account provider, and source of CFD funds'),
  ('official_deriv_account_access_enabled', 'false'::jsonb, 'Official Deriv OAuth, tokens, balances, and trade execution are strictly disabled'),
  ('auto_grant_default_capital', 'false'::jsonb, 'Never auto-credit fabricated $10,000 demo balances to TRADE DERIV accounts')
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  description = EXCLUDED.description,
  updated_at = NOW();
