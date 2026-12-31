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

-- Backfill server_region from broker_servers ONLY when currently NULL for TRADE DERIV CFD accounts.
-- Never backfill metat5_account_ref from external_account_ref (may contain externalUserId) or
-- account_number (may contain a generated TD####### placeholder). Genuine metat5_account_ref
-- values are populated strictly from TradeDeriv v2 during provisioning/sync.
UPDATE trading_accounts ta
SET server_region = NULLIF(BTRIM(bs.region), '')
FROM broker_providers bp, broker_servers bs
WHERE ta.broker_id = bp.id
  AND ta.server_id = bs.id
  AND bp.adapter_type = 'trade_deriv_cfd'
  AND ta.server_region IS NULL
  AND NULLIF(BTRIM(bs.region), '') IS NOT NULL;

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
      AND conrelid = 'trade_deriv_cfd_links'::regclass
  ) THEN
    ALTER TABLE trade_deriv_cfd_links
      ADD CONSTRAINT chk_td_cfd_links_account_env CHECK (account_env IN ('real', 'demo'));
  END IF;
END $$;

-- Sync trade_deriv_cfd_links metadata strictly from authoritative existing values
UPDATE trade_deriv_cfd_links l
SET metat5_account_ref = CASE
      WHEN l.metat5_account_ref IS NULL
        AND NULLIF(BTRIM(ta.metat5_account_ref), '') IS NOT NULL
        AND BTRIM(ta.metat5_account_ref) <> BTRIM(l.external_user_id)
      THEN BTRIM(ta.metat5_account_ref)
      ELSE l.metat5_account_ref
    END,
    cfd_account_id = COALESCE(l.cfd_account_id, NULLIF(BTRIM(ta.cfd_account_id), '')),
    server_name = COALESCE(NULLIF(BTRIM(l.server_name), ''), NULLIF(BTRIM(bs.server_name), '')),
    server_region = COALESCE(NULLIF(BTRIM(l.server_region), ''), NULLIF(BTRIM(ta.server_region), ''), NULLIF(BTRIM(bs.region), ''))
FROM trading_accounts ta
LEFT JOIN broker_servers bs ON ta.server_id = bs.id
WHERE l.account_id = ta.id
  AND (
    (l.metat5_account_ref IS NULL AND NULLIF(BTRIM(ta.metat5_account_ref), '') IS NOT NULL AND BTRIM(ta.metat5_account_ref) <> BTRIM(l.external_user_id))
    OR (l.cfd_account_id IS NULL AND NULLIF(BTRIM(ta.cfd_account_id), '') IS NOT NULL)
    OR (NULLIF(BTRIM(l.server_name), '') IS NULL AND NULLIF(BTRIM(bs.server_name), '') IS NOT NULL)
    OR (NULLIF(BTRIM(l.server_region), '') IS NULL AND (NULLIF(BTRIM(ta.server_region), '') IS NOT NULL OR NULLIF(BTRIM(bs.region), '') IS NOT NULL))
  );

CREATE INDEX IF NOT EXISTS idx_td_cfd_links_metat5_ref
  ON trade_deriv_cfd_links(metat5_account_ref)
  WHERE metat5_account_ref IS NOT NULL;

-- 3. Extend immutable wallet_transfers with explicit source, destination & metat5_account_ref audit fields
--    (Preserves prevent_wallet_transfers_mutation() append-only triggers completely; NO UPDATE/DELETE run here.)
ALTER TABLE wallet_transfers
  ADD COLUMN IF NOT EXISTS metat5_account_ref VARCHAR(128),
  ADD COLUMN IF NOT EXISTS source_account_ref VARCHAR(128),
  ADD COLUMN IF NOT EXISTS destination_account_ref VARCHAR(128),
  ADD COLUMN IF NOT EXISTS account_env VARCHAR(16) NOT NULL DEFAULT 'real';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_wallet_transfers_account_env'
      AND conrelid = 'wallet_transfers'::regclass
  ) THEN
    ALTER TABLE wallet_transfers
      ADD CONSTRAINT chk_wallet_transfers_account_env CHECK (account_env IN ('real', 'demo'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_wallet_transfers_metat5_ref
  ON wallet_transfers(metat5_account_ref, created_at DESC)
  WHERE metat5_account_ref IS NOT NULL;

-- 4. Align official broker/company identity for TRADE DERIV to exact "DERIV SVG LLC"
UPDATE broker_providers
SET company = 'DERIV SVG LLC',
    name = 'DERIV SVG LLC'
WHERE code IN ('trade_deriv', 'deriv_svg')
  AND (company IS DISTINCT FROM 'DERIV SVG LLC' OR name IS DISTINCT FROM 'DERIV SVG LLC');
