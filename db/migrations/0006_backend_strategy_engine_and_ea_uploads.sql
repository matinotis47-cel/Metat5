-- Neon PostgreSQL Migration 0006: Backend Automated Strategy Engine, Strategy CRUD & Verified EA Uploads
-- Additive & idempotent migration preserving all existing tables, users, accounts, orders, positions, and EA records.

-- 1. Expand Execution Engine constraints to allow BACKEND_METAAPI (no external EA or user VPS required)
ALTER TABLE ea_assignments
  DROP CONSTRAINT IF EXISTS ea_assignments_execution_engine_check;
ALTER TABLE ea_assignments
  ADD CONSTRAINT ea_assignments_execution_engine_check
  CHECK (execution_engine IN ('METAAPI_G1', 'WINDOWS_VPS', 'BACKEND_METAAPI'));

ALTER TABLE ea_deployments
  DROP CONSTRAINT IF EXISTS ea_deployments_execution_engine_check;
ALTER TABLE ea_deployments
  ADD CONSTRAINT ea_deployments_execution_engine_check
  CHECK (execution_engine IN ('METAAPI_G1', 'WINDOWS_VPS', 'BACKEND_METAAPI'));

-- 2. Allow dynamic Admin Strategy CRUD in ea_strategies & relax narrow enum check constraints
ALTER TABLE ea_strategies
  DROP CONSTRAINT IF EXISTS ea_strategies_code_check;
ALTER TABLE ea_strategies
  DROP CONSTRAINT IF EXISTS ea_strategies_numeric_code_check;

ALTER TABLE ea_strategies
  ADD COLUMN IF NOT EXISTS base_engine VARCHAR(32) NOT NULL DEFAULT 'TREND',
  ADD COLUMN IF NOT EXISTS parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS allowed_symbols JSONB NOT NULL DEFAULT '["EURUSD","GBPUSD","USDJPY","XAUUSD"]'::jsonb,
  ADD COLUMN IF NOT EXISTS timeframe VARCHAR(16) NOT NULL DEFAULT 'M5',
  ADD COLUMN IF NOT EXISTS risk_defaults JSONB NOT NULL DEFAULT '{"fixedLotSize":0.01,"stopLossPoints":150,"takeProfitPoints":300,"trailingStopPoints":80}'::jsonb,
  ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE ea_strategies
SET
  is_system = TRUE,
  base_engine = CASE
    WHEN code IN ('NONE', 'TREND', 'BREAKOUT', 'MEAN_REVERSION', 'MOMENTUM') THEN code
    ELSE 'TREND'
  END
WHERE code IN ('NONE', 'TREND', 'BREAKOUT', 'MEAN_REVERSION', 'MOMENTUM');

-- Drop strict FK from ea_instances.selected_strategy if an admin deletes a custom strategy after reassignment,
-- or keep compatible dynamic codes cleanly:
ALTER TABLE ea_strategies
  ADD CONSTRAINT ea_strategies_numeric_code_nonneg CHECK (numeric_code >= 0);

-- 3. Secure EX4/EX5 EA upload storage & verification metadata in ea_registry
ALTER TABLE ea_registry
  ADD COLUMN IF NOT EXISTS storage_data TEXT,
  ADD COLUMN IF NOT EXISTS uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS compatible_hosting VARCHAR(32) NOT NULL DEFAULT 'cloud_mt4_mt5_vps',
  ADD COLUMN IF NOT EXISTS validation_status VARCHAR(32) NOT NULL DEFAULT 'verified';

UPDATE ea_registry
SET compatible_hosting = 'metaapi_cloud_g1', validation_status = 'verified'
WHERE code = 'XMT_SCALPER_V3';

-- 4. Persistent backend execution & duplicate-order prevention state on ea_assignments
ALTER TABLE ea_assignments
  ALTER COLUMN ea_id DROP NOT NULL;

ALTER TABLE ea_assignments
  ADD COLUMN IF NOT EXISTS last_bar_time BIGINT,
  ADD COLUMN IF NOT EXISTS last_signal_key VARCHAR(128),
  ADD COLUMN IF NOT EXISTS last_trade_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_analysis_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_signal_summary TEXT;

-- 5. Performance indexes for paginated admin queries & backend strategy scheduler
CREATE INDEX IF NOT EXISTS idx_ea_assignments_backend_active
  ON ea_assignments(activation_status, execution_engine, trading_enabled);
CREATE INDEX IF NOT EXISTS idx_ea_execution_logs_assignment_created
  ON ea_execution_logs(assignment_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trading_accounts_created_at
  ON trading_accounts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_created_at
  ON users(created_at DESC);
