-- Neon PostgreSQL Migration 0014:
--   METAT5 Persistent Account References & DERIV SVG LLC Profile Identity Sync
--
--   Strictly additive & idempotent. Preserves all prior migrations (0001..0013),
--   all foreign keys, unique constraints, CHECK constraints, and append-only triggers.
--   Never inserts placeholder account references.

-- 1. Persist authoritative broker & METAT5 account references on trading_accounts
ALTER TABLE trading_accounts
  ADD COLUMN IF NOT EXISTS metat5_account_ref VARCHAR(128),
  ADD COLUMN IF NOT EXISTS cfd_account_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS server_region VARCHAR(128),
  ADD COLUMN IF NOT EXISTS margin_mode VARCHAR(32) NOT NULL DEFAULT 'Hedge';

CREATE INDEX IF NOT EXISTS idx_trading_accounts_metat5_account_ref
  ON trading_accounts(metat5_account_ref)
  WHERE metat5_account_ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trading_accounts_cfd_account_id
  ON trading_accounts(cfd_account_id)
  WHERE cfd_account_id IS NOT NULL;

-- Backfill metat5_account_ref only from existing non-empty persistent references
UPDATE trading_accounts
SET metat5_account_ref = COALESCE(NULLIF(BTRIM(external_account_ref), ''), NULLIF(BTRIM(account_number), ''))
WHERE metat5_account_ref IS NULL
  AND adapter_type = 'trade_deriv_cfd'
  AND (NULLIF(BTRIM(external_account_ref), '') IS NOT NULL OR NULLIF(BTRIM(account_number), '') IS NOT NULL);

-- 2. Extend trade_deriv_cfd_links with persistent metat5_account_ref & Real/Demo isolation metadata
ALTER TABLE trade_deriv_cfd_links
  ADD COLUMN IF NOT EXISTS metat5_account_ref VARCHAR(128),
  ADD COLUMN IF NOT EXISTS cfd_account_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS account_env VARCHAR(16) NOT NULL DEFAULT 'real',
  ADD COLUMN IF NOT EXISTS server_name VARCHAR(128),
  ADD COLUMN IF NOT EXISTS server_region VARCHAR(128);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_td_cfd_links_account_env'
  ) THEN
    ALTER TABLE trade_deriv_cfd_links
      ADD CONSTRAINT chk_td_cfd_links_account_env CHECK (account_env IN ('real', 'demo'));
  END IF;
END $$;

UPDATE trade_deriv_cfd_links l
SET metat5_account_ref = COALESCE(NULLIF(BTRIM(ta.metat5_account_ref), ''), NULLIF(BTRIM(ta.external_account_ref), ''), NULLIF(BTRIM(l.account_number), '')),
    cfd_account_id = COALESCE(l.cfd_account_id, ta.cfd_account_id)
FROM trading_accounts ta
WHERE l.account_id = ta.id
  AND l.metat5_account_ref IS NULL
  AND (NULLIF(BTRIM(ta.metat5_account_ref), '') IS NOT NULL OR NULLIF(BTRIM(ta.external_account_ref), '') IS NOT NULL OR NULLIF(BTRIM(l.account_number), '') IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_td_cfd_links_metat5_ref
  ON trade_deriv_cfd_links(metat5_account_ref)
  WHERE metat5_account_ref IS NOT NULL;

-- 3. Extend immutable wallet_transfers with explicit source, destination & metat5_account_ref audit fields
--    (Preserves prevent_wallet_transfers_mutation() append-only triggers completely.)
ALTER TABLE wallet_transfers
  ADD COLUMN IF NOT EXISTS metat5_account_ref VARCHAR(128),
  ADD COLUMN IF NOT EXISTS source_account_ref VARCHAR(128),
  ADD COLUMN IF NOT EXISTS destination_account_ref VARCHAR(128),
  ADD COLUMN IF NOT EXISTS account_env VARCHAR(16) NOT NULL DEFAULT 'real';

CREATE INDEX IF NOT EXISTS idx_wallet_transfers_metat5_ref
  ON wallet_transfers(metat5_account_ref, created_at DESC)
  WHERE metat5_account_ref IS NOT NULL;

-- 4. Align official broker/company identity for TRADE DERIV to exact "DERIV SVG LLC"
UPDATE broker_providers
SET company = 'DERIV SVG LLC',
    name = 'DERIV SVG LLC'
WHERE code = 'trade_deriv';

UPDATE broker_providers
SET company = 'DERIV SVG LLC',
    name = 'DERIV SVG LLC'
WHERE code = 'deriv_svg';
