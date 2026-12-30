-- Neon PostgreSQL Migration 0011:
--   1. Persistent single-use SSO ticket replay-protection table (sso_consumed_tickets)
--   2. Immutable append-only virtual paper-trading financial ledger (paper_ledger) with DB-level mutation guards
--   3. Remove destructive ON DELETE CASCADE from trading_history and enforce DB-level immutability
-- Strictly additive & idempotent. Preserves all prior migrations (0001..0010).

-- 1. Single-use SSO assertion / handoff ticket registry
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

-- 2. Immutable append-only paper-trading financial ledger (NO cascading deletes)
CREATE TABLE IF NOT EXISTS paper_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq_no BIGSERIAL NOT NULL,
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  user_id UUID NOT NULL,
  account_id UUID NOT NULL,
  account_number VARCHAR(64) NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  amount NUMERIC(18, 2) NOT NULL,
  balance_before NUMERIC(18, 2) NOT NULL,
  balance_after NUMERIC(18, 2) NOT NULL,
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  symbol VARCHAR(40),
  ticket_number BIGINT,
  reference_id VARCHAR(128),
  notes TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_paper_ledger_account_seq
  ON paper_ledger(account_id, seq_no DESC);
CREATE INDEX IF NOT EXISTS idx_paper_ledger_user_created
  ON paper_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_paper_ledger_event_type
  ON paper_ledger(event_type);

ALTER TABLE paper_ledger ENABLE ROW LEVEL SECURITY;

-- Enforce append-only immutability on paper_ledger at the PostgreSQL trigger level
CREATE OR REPLACE FUNCTION prevent_paper_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'paper_ledger is append-only; % operations are prohibited', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_paper_ledger_no_update ON paper_ledger;
CREATE TRIGGER trg_paper_ledger_no_update
  BEFORE UPDATE ON paper_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_paper_ledger_mutation();

DROP TRIGGER IF EXISTS trg_paper_ledger_no_delete ON paper_ledger;
CREATE TRIGGER trg_paper_ledger_no_delete
  BEFORE DELETE ON paper_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_paper_ledger_mutation();

-- 3. Protect trading_history from UPDATE/DELETE and remove destructive ON DELETE CASCADE
CREATE OR REPLACE FUNCTION prevent_trading_history_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'trading_history is append-only; % operations are prohibited', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_trading_history_no_update ON trading_history;
CREATE TRIGGER trg_trading_history_no_update
  BEFORE UPDATE ON trading_history
  FOR EACH ROW EXECUTE FUNCTION prevent_trading_history_mutation();

DROP TRIGGER IF EXISTS trg_trading_history_no_delete ON trading_history;
CREATE TRIGGER trg_trading_history_no_delete
  BEFORE DELETE ON trading_history
  FOR EACH ROW EXECUTE FUNCTION prevent_trading_history_mutation();

-- Safely replace ON DELETE CASCADE foreign keys on trading_history with ON DELETE RESTRICT
DO $$
DECLARE
  fk_rec RECORD;
BEGIN
  FOR fk_rec IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE t.relname = 'trading_history'
      AND c.contype = 'f'
      AND a.attname IN ('account_id', 'user_id')
  LOOP
    EXECUTE format('ALTER TABLE trading_history DROP CONSTRAINT IF EXISTS %I', fk_rec.conname);
  END LOOP;
END $$;

ALTER TABLE trading_history
  ADD CONSTRAINT fk_trading_history_account_restrict
  FOREIGN KEY (account_id) REFERENCES trading_accounts(id) ON DELETE RESTRICT;

ALTER TABLE trading_history
  ADD CONSTRAINT fk_trading_history_user_restrict
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;

-- Seed default paper ledger note/policy setting
INSERT INTO application_settings (key, value, description)
VALUES
  ('paper_ledger_immutable', 'true'::jsonb, 'Enforces append-only DB-level immutable financial ledger for virtual paper accounts')
ON CONFLICT (key) DO NOTHING;
