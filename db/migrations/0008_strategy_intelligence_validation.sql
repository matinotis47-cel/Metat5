-- Strategy Intelligence Centre: Evidence-Based Backtesting, OOS Validation, Forward Demo Tracking, Ranking & Deterioration Alerts
-- Strictly additive migration preserving existing schema and data.

ALTER TABLE ea_strategies
  ADD COLUMN IF NOT EXISTS classification VARCHAR(32) NOT NULL DEFAULT 'INSUFFICIENT_EVIDENCE',
  ADD COLUMN IF NOT EXISTS live_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS live_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS live_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS validation_status_reason TEXT NOT NULL DEFAULT 'Awaiting historical backtest, out-of-sample, and 4-8 week forward demo evaluation.',
  ADD COLUMN IF NOT EXISTS ranking_score NUMERIC(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS latest_evaluation_id UUID;

CREATE TABLE IF NOT EXISTS strategy_evaluations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  strategy_id UUID NOT NULL REFERENCES ea_strategies(id) ON DELETE CASCADE,
  strategy_code VARCHAR(64) NOT NULL,
  evaluation_trigger VARCHAR(32) NOT NULL DEFAULT 'manual',
  symbols_tested JSONB NOT NULL DEFAULT '[]'::jsonb,
  timeframe VARCHAR(16) NOT NULL DEFAULT 'M5',
  data_source VARCHAR(128) NOT NULL DEFAULT 'Unavailable',
  bars_analyzed INTEGER NOT NULL DEFAULT 0,
  spread_points NUMERIC(10,2) NOT NULL DEFAULT 15,
  commission_per_lot_usd NUMERIC(10,2) NOT NULL DEFAULT 7.0,
  slippage_points NUMERIC(10,2) NOT NULL DEFAULT 3.0,

  -- Historical In-Sample Backtest (70% split)
  backtest_trades INTEGER NOT NULL DEFAULT 0,
  backtest_win_rate NUMERIC(8,2) NOT NULL DEFAULT 0,
  backtest_profit_factor NUMERIC(10,4) NOT NULL DEFAULT 0,
  backtest_net_profit NUMERIC(14,2) NOT NULL DEFAULT 0,
  backtest_expectancy NUMERIC(14,4) NOT NULL DEFAULT 0,
  backtest_max_drawdown_pct NUMERIC(8,2) NOT NULL DEFAULT 0,
  backtest_avg_trades_per_week NUMERIC(10,2) NOT NULL DEFAULT 0,

  -- Out-of-Sample Walk-Forward (30% split)
  oos_trades INTEGER NOT NULL DEFAULT 0,
  oos_win_rate NUMERIC(8,2) NOT NULL DEFAULT 0,
  oos_profit_factor NUMERIC(10,4) NOT NULL DEFAULT 0,
  oos_net_profit NUMERIC(14,2) NOT NULL DEFAULT 0,
  oos_expectancy NUMERIC(14,4) NOT NULL DEFAULT 0,
  oos_max_drawdown_pct NUMERIC(8,2) NOT NULL DEFAULT 0,

  -- Verified Forward Demo Trading (Isolated Demo Accounts)
  demo_trades INTEGER NOT NULL DEFAULT 0,
  demo_start_at TIMESTAMPTZ,
  demo_days_completed INTEGER NOT NULL DEFAULT 0,
  demo_win_rate NUMERIC(8,2) NOT NULL DEFAULT 0,
  demo_profit_factor NUMERIC(10,4) NOT NULL DEFAULT 0,
  demo_net_profit NUMERIC(14,2) NOT NULL DEFAULT 0,
  demo_expectancy NUMERIC(14,4) NOT NULL DEFAULT 0,
  demo_max_drawdown_pct NUMERIC(8,2) NOT NULL DEFAULT 0,

  -- Verified Real/Live Trading (Isolated Live Accounts)
  live_trades INTEGER NOT NULL DEFAULT 0,
  live_win_rate NUMERIC(8,2) NOT NULL DEFAULT 0,
  live_profit_factor NUMERIC(10,4) NOT NULL DEFAULT 0,
  live_net_profit NUMERIC(14,2) NOT NULL DEFAULT 0,
  live_expectancy NUMERIC(14,4) NOT NULL DEFAULT 0,
  live_max_drawdown_pct NUMERIC(8,2) NOT NULL DEFAULT 0,

  -- Consistency, Regime Breakdown, Per-User Isolated Metrics & Screening Checklist
  consistency_score NUMERIC(8,2) NOT NULL DEFAULT 0,
  composite_score NUMERIC(8,2) NOT NULL DEFAULT 0,
  regime_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  per_user_metrics JSONB NOT NULL DEFAULT '[]'::jsonb,
  screening_checks JSONB NOT NULL DEFAULT '{}'::jsonb,
  classification VARCHAR(32) NOT NULL DEFAULT 'INSUFFICIENT_EVIDENCE',
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  disclaimer TEXT NOT NULL DEFAULT 'Historical backtests and demo performance do not guarantee future trading results.',
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_strategy_evaluations_strategy_time
  ON strategy_evaluations(strategy_id, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_strategy_evaluations_code_time
  ON strategy_evaluations(strategy_code, evaluated_at DESC);

CREATE TABLE IF NOT EXISTS strategy_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  strategy_id UUID REFERENCES ea_strategies(id) ON DELETE CASCADE,
  strategy_code VARCHAR(64) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'warn',
  alert_type VARCHAR(48) NOT NULL,
  message TEXT NOT NULL,
  metrics_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_strategy_alerts_ack_created
  ON strategy_alerts(acknowledged, created_at DESC);
