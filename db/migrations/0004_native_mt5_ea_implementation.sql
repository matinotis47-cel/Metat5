-- Neon PostgreSQL Migration 0004: Native MT5 EA Implementation (XMT_Configurable_EA.mq5)
-- Strictly additive & idempotent extension preserving existing users, trading_accounts, and MT4 EX4 tables.

-- 1. Extend existing ea_registry with Native MT5 Configurable EA
ALTER TABLE ea_registry
  DROP CONSTRAINT IF EXISTS ea_registry_binary_format_check;

ALTER TABLE ea_registry
  ADD CONSTRAINT ea_registry_binary_format_check CHECK (binary_format IN ('ex4', 'ex5', 'mq5'));

INSERT INTO ea_registry (
  id, code, name, version, platform, binary_format, binary_filename, asset_path,
  sha256, byte_size, requires_dll, supported_symbols, default_timeframe, default_parameters, is_active
) VALUES (
  '40000000-0000-0000-0000-000000000002',
  'XMT_CONFIGURABLE_MT5',
  'XMT Configurable EA (Native MT5)',
  '1.00',
  'mt5',
  'mq5',
  'XMT_Configurable_EA.mq5',
  'mt5-ea/Experts/XMT_Configurable_EA.mq5',
  '0000000000000000000000000000000000000000000000000000000000000000',
  12288,
  FALSE,
  '["EURUSD","GBPUSD","USDJPY","USDCHF","AUDUSD","USDCAD","XAUUSD","Volatility 75 Index","Step Index"]'::jsonb,
  'M5',
  '{"InpEnableTrading": false, "InpEnableMonitoring": true, "InpTimerSeconds": 5, "InpMagicNumber": 740001, "fixedLotSize": 0.01, "riskPerTradePct": 0.5, "stopLossPoints": 150, "takeProfitPoints": 300, "trailingStopPoints": 80}'::jsonb,
  TRUE
)
ON CONFLICT (code) DO NOTHING;

-- 2. Extend trading_accounts (003_mt5_accounts additive metadata) & ea_assignments (005_ea_assignments)
ALTER TABLE trading_accounts
  ADD COLUMN IF NOT EXISTS live_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS live_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS live_approved_at TIMESTAMPTZ;

ALTER TABLE ea_assignments
  ADD COLUMN IF NOT EXISTS selected_strategy VARCHAR(32) NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS runtime_state VARCHAR(32) NOT NULL DEFAULT 'WAITING_AUTHORIZATION',
  ADD COLUMN IF NOT EXISTS admin_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS live_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS live_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS live_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS magic_number BIGINT NOT NULL DEFAULT 740001,
  ADD COLUMN IF NOT EXISTS instance_id VARCHAR(96),
  ADD COLUMN IF NOT EXISTS preset_name VARCHAR(120) NOT NULL DEFAULT 'Demo_Conservative';

-- 3. 001_ea_strategies — Strategy Catalogue
CREATE TABLE IF NOT EXISTS ea_strategies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE CHECK (code IN ('NONE', 'TREND', 'BREAKOUT', 'MEAN_REVERSION', 'MOMENTUM')),
  numeric_code INTEGER NOT NULL UNIQUE CHECK (numeric_code BETWEEN 0 AND 4),
  name VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO ea_strategies (id, code, numeric_code, name, description, is_active) VALUES
  ('50000000-0000-0000-0000-000000000000', 'NONE', 0, 'Monitoring Only (None)', 'No strategy active; EA monitors account metrics and heartbeats only.', TRUE),
  ('50000000-0000-0000-0000-000000000001', 'TREND', 1, 'Trend Following (EMA Crossover)', 'Dual exponential moving average directional strategy.', TRUE),
  ('50000000-0000-0000-0000-000000000002', 'BREAKOUT', 2, 'Range Breakout', 'N-bar high/low channel breakout execution.', TRUE),
  ('50000000-0000-0000-0000-000000000003', 'MEAN_REVERSION', 3, 'Mean Reversion (RSI)', 'Oversold/overbought RSI mean-reversion entries.', TRUE),
  ('50000000-0000-0000-0000-000000000004', 'MOMENTUM', 4, 'Momentum Impulse', 'Momentum oscillator continuation filter.', TRUE)
ON CONFLICT (code) DO NOTHING;

-- 4. 002_ea_strategy_versions — Versioned Strategy Definitions
CREATE TABLE IF NOT EXISTS ea_strategy_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  strategy_code VARCHAR(32) NOT NULL REFERENCES ea_strategies(code) ON DELETE CASCADE,
  version VARCHAR(32) NOT NULL,
  source_path TEXT NOT NULL,
  checksum_sha256 CHAR(64) NOT NULL DEFAULT repeat('0', 64),
  default_params JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (strategy_code, version)
);

INSERT INTO ea_strategy_versions (id, strategy_code, version, source_path, default_params) VALUES
  ('51000000-0000-0000-0000-000000000001', 'TREND', '1.0.0', 'mt5-ea/Include/XMT/Strategies/TrendStrategy.mqh', '{"fastEmaPeriod": 12, "slowEmaPeriod": 26}'::jsonb),
  ('51000000-0000-0000-0000-000000000002', 'BREAKOUT', '1.0.0', 'mt5-ea/Include/XMT/Strategies/BreakoutStrategy.mqh', '{"breakoutLookback": 20}'::jsonb),
  ('51000000-0000-0000-0000-000000000003', 'MEAN_REVERSION', '1.0.0', 'mt5-ea/Include/XMT/Strategies/MeanReversionStrategy.mqh', '{"rsiPeriod": 14}'::jsonb),
  ('51000000-0000-0000-0000-000000000004', 'MOMENTUM', '1.0.0', 'mt5-ea/Include/XMT/Strategies/MomentumStrategy.mqh', '{"rsiPeriod": 14}'::jsonb)
ON CONFLICT (strategy_code, version) DO NOTHING;

-- 5. 003_mt5_accounts view over trading_accounts for MT5 accounts
CREATE OR REPLACE VIEW v_mt5_accounts AS
SELECT
  ta.id,
  ta.user_id,
  ta.account_number,
  ta.account_name,
  bp.name AS broker_name,
  bs.server_name,
  ta.actual_account_type,
  ta.live_approved,
  ta.live_approved_at,
  ta.connection_status,
  ta.balance,
  ta.equity,
  ta.margin,
  ta.free_margin,
  ta.is_active
FROM trading_accounts ta
JOIN broker_providers bp ON ta.broker_id = bp.id
JOIN broker_servers bs ON ta.server_id = bs.id
WHERE ta.platform = 'mt5';

-- 6. 004_ea_instances — Strictly one EA instance per terminal/account
CREATE TABLE IF NOT EXISTS ea_instances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id VARCHAR(96) NOT NULL UNIQUE,
  assignment_id UUID NOT NULL UNIQUE REFERENCES ea_assignments(id) ON DELETE CASCADE,
  broker_account_id UUID NOT NULL UNIQUE REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  worker_id UUID REFERENCES worker_instances(id) ON DELETE SET NULL,
  expected_login VARCHAR(64) NOT NULL,
  expected_server VARCHAR(160) NOT NULL,
  account_environment VARCHAR(16) NOT NULL DEFAULT 'DEMO' CHECK (account_environment IN ('UNKNOWN', 'DEMO', 'REAL', 'CONTEST')),
  runtime_state VARCHAR(32) NOT NULL DEFAULT 'INITIALIZING' CHECK (
    runtime_state IN ('INITIALIZING', 'WAITING_AUTHORIZATION', 'MONITORING', 'PAUSED', 'REVOKED', 'ERROR')
  ),
  selected_strategy VARCHAR(32) NOT NULL DEFAULT 'NONE' REFERENCES ea_strategies(code),
  magic_number BIGINT NOT NULL DEFAULT 740001,
  terminal_connected BOOLEAN NOT NULL DEFAULT FALSE,
  mql_trade_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  terminal_trade_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  status_message TEXT NOT NULL DEFAULT 'Initializing',
  last_heartbeat_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. 006_ea_risk_profiles view / alias over risk_settings
CREATE OR REPLACE VIEW ea_risk_profiles AS
SELECT * FROM risk_settings;

-- 8. 007_ea_authorizations — Signed Authorization & Revocation Records
CREATE TABLE IF NOT EXISTS ea_authorizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES ea_assignments(id) ON DELETE CASCADE,
  broker_account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instance_id VARCHAR(96),
  authorized BOOLEAN NOT NULL DEFAULT FALSE,
  admin_approved BOOLEAN NOT NULL DEFAULT FALSE,
  live_approved BOOLEAN NOT NULL DEFAULT FALSE,
  selected_strategy VARCHAR(32) NOT NULL DEFAULT 'NONE',
  signature_hmac VARCHAR(128) NOT NULL,
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ea_authorizations_account ON ea_authorizations(broker_account_id, created_at DESC);

-- 9. 008_ea_trade_events — Append-Only Execution Event History
CREATE TABLE IF NOT EXISTS ea_trade_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID REFERENCES ea_assignments(id) ON DELETE SET NULL,
  broker_account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instance_id VARCHAR(96),
  trans_type INTEGER NOT NULL DEFAULT 0,
  order_ticket BIGINT NOT NULL DEFAULT 0,
  deal_ticket BIGINT NOT NULL DEFAULT 0,
  symbol VARCHAR(32) NOT NULL DEFAULT '',
  side VARCHAR(16) NOT NULL DEFAULT '',
  volume NUMERIC(18, 4) NOT NULL DEFAULT 0,
  price NUMERIC(18, 6) NOT NULL DEFAULT 0,
  retcode INTEGER NOT NULL DEFAULT 0,
  profit NUMERIC(18, 2) NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ea_trade_events_account ON ea_trade_events(broker_account_id, created_at DESC);

-- 10. 009_ea_terminal_heartbeats — Per-Terminal Health & Account Telemetry
CREATE TABLE IF NOT EXISTS ea_terminal_heartbeats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id VARCHAR(96) NOT NULL,
  assignment_id UUID REFERENCES ea_assignments(id) ON DELETE SET NULL,
  broker_account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  runtime_state VARCHAR(32) NOT NULL,
  selected_strategy VARCHAR(32) NOT NULL DEFAULT 'NONE',
  balance NUMERIC(18, 2) NOT NULL DEFAULT 0,
  equity NUMERIC(18, 2) NOT NULL DEFAULT 0,
  margin NUMERIC(18, 2) NOT NULL DEFAULT 0,
  free_margin NUMERIC(18, 2) NOT NULL DEFAULT 0,
  terminal_connected BOOLEAN NOT NULL DEFAULT FALSE,
  mql_trade_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  terminal_trade_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  trading_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ea_terminal_heartbeats_account ON ea_terminal_heartbeats(broker_account_id, created_at DESC);

-- 11. 010_ea_admin_audit view + Append-only immutability trigger on execution/audit logs
CREATE OR REPLACE VIEW ea_admin_audit AS
SELECT * FROM audit_logs WHERE resource_type LIKE 'ea_%' OR action LIKE 'ADMIN_%EA%';

CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; UPDATE and DELETE are prohibited.', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ea_trade_events_immutable ON ea_trade_events;
CREATE TRIGGER trg_ea_trade_events_immutable
  BEFORE UPDATE OR DELETE ON ea_trade_events
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_ea_execution_logs_immutable ON ea_execution_logs;
CREATE TRIGGER trg_ea_execution_logs_immutable
  BEFORE UPDATE OR DELETE ON ea_execution_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

-- 12. Row-Level Security (RLS) enforcement for user-owned tables (read-only user isolation)
ALTER TABLE ea_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE ea_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ea_trade_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE ea_terminal_heartbeats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ea_instances_read_isolation ON ea_instances;
CREATE POLICY ea_instances_read_isolation ON ea_instances
  FOR SELECT USING (
    current_setting('app.current_role', true) IN ('super_admin', 'support_admin')
    OR user_id::text = current_setting('app.current_user_id', true)
  );

DROP POLICY IF EXISTS ea_authorizations_read_isolation ON ea_authorizations;
CREATE POLICY ea_authorizations_read_isolation ON ea_authorizations
  FOR SELECT USING (
    current_setting('app.current_role', true) IN ('super_admin', 'support_admin')
    OR user_id::text = current_setting('app.current_user_id', true)
  );

DROP POLICY IF EXISTS ea_trade_events_read_isolation ON ea_trade_events;
CREATE POLICY ea_trade_events_read_isolation ON ea_trade_events
  FOR SELECT USING (
    current_setting('app.current_role', true) IN ('super_admin', 'support_admin')
    OR user_id::text = current_setting('app.current_user_id', true)
  );

DROP POLICY IF EXISTS ea_terminal_heartbeats_read_isolation ON ea_terminal_heartbeats;
CREATE POLICY ea_terminal_heartbeats_read_isolation ON ea_terminal_heartbeats
  FOR SELECT USING (
    current_setting('app.current_role', true) IN ('super_admin', 'support_admin')
    OR user_id::text = current_setting('app.current_user_id', true)
  );
