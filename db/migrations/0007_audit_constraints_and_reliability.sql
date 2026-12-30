-- Neon PostgreSQL Migration 0007: Production-Readiness Audit Constraints & Reliability Fixes
-- Strictly additive & idempotent fixes discovered during end-to-end schema verification.

-- 1. Allow 'TRADING' runtime_state in ea_instances (used by BACKEND_METAAPI and active strategy execution)
ALTER TABLE ea_instances
  DROP CONSTRAINT IF EXISTS ea_instances_runtime_state_check;

ALTER TABLE ea_instances
  ADD CONSTRAINT ea_instances_runtime_state_check
  CHECK (runtime_state IN ('INITIALIZING', 'WAITING_AUTHORIZATION', 'MONITORING', 'TRADING', 'PAUSED', 'REVOKED', 'ERROR'));

-- 2. Allow NULL ex4_sha256 in ea_deployments when deploying strategy-only BACKEND_METAAPI assignments
ALTER TABLE ea_deployments
  ALTER COLUMN ex4_sha256 DROP NOT NULL;

-- 3. Align strategy code column widths (64 chars, matching API validation) & safe FK cascade for custom strategy deletion
ALTER TABLE ea_instances
  DROP CONSTRAINT IF EXISTS ea_instances_selected_strategy_fkey;

ALTER TABLE ea_strategies
  ALTER COLUMN code TYPE VARCHAR(64);

ALTER TABLE ea_strategy_versions
  ALTER COLUMN strategy_code TYPE VARCHAR(64);

ALTER TABLE ea_assignments
  ALTER COLUMN selected_strategy TYPE VARCHAR(64);

ALTER TABLE ea_instances
  ALTER COLUMN selected_strategy TYPE VARCHAR(64);

ALTER TABLE ea_authorizations
  ALTER COLUMN selected_strategy TYPE VARCHAR(64);

ALTER TABLE ea_terminal_heartbeats
  ALTER COLUMN selected_strategy TYPE VARCHAR(64);

ALTER TABLE ea_assignments
  ALTER COLUMN last_signal_key TYPE VARCHAR(192);

ALTER TABLE ea_instances
  ADD CONSTRAINT ea_instances_selected_strategy_fkey
  FOREIGN KEY (selected_strategy) REFERENCES ea_strategies(code)
  ON UPDATE CASCADE ON DELETE SET DEFAULT;

-- 4. Index supporting atomic signal claim checks
CREATE INDEX IF NOT EXISTS idx_ea_assignments_signal_claim
  ON ea_assignments(id, last_bar_time, last_signal_key);
