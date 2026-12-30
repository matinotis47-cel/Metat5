-- Neon PostgreSQL Migration 0009: 48-Hour Consecutive Forward Demo Validation, Timer Reset Tracking & Performance Indexes
-- Strictly additive & idempotent.

ALTER TABLE ea_strategies
  ALTER COLUMN validation_status_reason SET DEFAULT 'Awaiting historical backtest, out-of-sample, and 48-hour forward demo evaluation.';

UPDATE ea_strategies
SET validation_status_reason = 'Awaiting historical backtest, out-of-sample, and 48-hour forward demo evaluation.'
WHERE validation_status_reason = 'Awaiting historical backtest, out-of-sample, and 4-8 week forward demo evaluation.';

ALTER TABLE ea_strategies
  ADD COLUMN IF NOT EXISTS demo_test_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS demo_timer_reset_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS demo_timer_reset_reason TEXT;

ALTER TABLE strategy_evaluations
  ADD COLUMN IF NOT EXISTS demo_hours_completed NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS demo_required_hours INTEGER NOT NULL DEFAULT 48,
  ADD COLUMN IF NOT EXISTS demo_remaining_hours NUMERIC(10,2) NOT NULL DEFAULT 48,
  ADD COLUMN IF NOT EXISTS demo_timer_valid BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS demo_timer_reset_reason TEXT,
  ADD COLUMN IF NOT EXISTS demo_execution_sources JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Partial & maintenance indexes to minimize Neon PostgreSQL query latency and compute/bandwidth
CREATE INDEX IF NOT EXISTS idx_ea_assignments_active_backend
  ON ea_assignments(updated_at ASC)
  WHERE activation_status = 'active'
    AND trading_enabled = TRUE
    AND admin_approved = TRUE
    AND execution_engine = 'BACKEND_METAAPI'
    AND selected_strategy <> 'NONE';

CREATE INDEX IF NOT EXISTS idx_trading_history_out_closed
  ON trading_history(closed_at DESC)
  WHERE entry_type = 'out';

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
  ON sessions(expires_at);
