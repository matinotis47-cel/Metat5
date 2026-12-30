-- Neon PostgreSQL Migration 0003: XMT Scalper v3.0 Hybrid MT4/MT5 EA Orchestration
-- Adds strict MT4/MT5 platform tracking, MetaApi G1 vs Windows VPS hybrid routing,
-- EX4 SHA-256 registry, per-account EA assignments & configurations, deployments,
-- VPS worker instances & signed command queue, per-account risk settings, and execution logs.

-- 1. Extend trading_accounts & broker_servers with platform and execution engine metadata
ALTER TABLE broker_servers
  ADD COLUMN IF NOT EXISTS platform VARCHAR(8) NOT NULL DEFAULT 'mt5';

ALTER TABLE trading_accounts
  ADD COLUMN IF NOT EXISTS platform VARCHAR(8) NOT NULL DEFAULT 'mt5',
  ADD COLUMN IF NOT EXISTS metaapi_cloud_type VARCHAR(16),
  ADD COLUMN IF NOT EXISTS execution_engine VARCHAR(24) NOT NULL DEFAULT 'NONE';

-- 2. EA Permissions
INSERT INTO permissions (code, description) VALUES
  ('admin:ea:read', 'View EA registry, assignments, deployments, workers, and execution logs'),
  ('admin:ea:manage', 'Assign, configure, activate, pause, resume, revoke, and emergency stop EAs')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT '10000000-0000-0000-0000-000000000003', id FROM permissions
WHERE code IN ('admin:ea:read', 'admin:ea:manage')
ON CONFLICT DO NOTHING;

-- 3. Seed MT4 Broker Servers alongside MT5 servers for Hybrid EA testing & production MT4 accounts
INSERT INTO broker_servers (broker_id, server_name, display_name, classification, platform, region, latency_ms) VALUES
  ('20000000-0000-0000-0000-000000000002', 'ICMarketsSC-Demo02', 'ICMarketsSC-Demo02 (MT4)', 'demo', 'mt4', 'US-NewYork', 16),
  ('20000000-0000-0000-0000-000000000002', 'ICMarketsSC-Live02', 'ICMarketsSC-Live02 (MT4)', 'real', 'mt4', 'UK-London', 14),
  ('20000000-0000-0000-0000-000000000003', 'Pepperstone-Demo01', 'Pepperstone-Demo01 (MT4)', 'demo', 'mt4', 'UK-London', 15),
  ('20000000-0000-0000-0000-000000000003', 'Pepperstone-Live01', 'Pepperstone-Live01 (MT4)', 'real', 'mt4', 'UK-London', 12),
  ('20000000-0000-0000-0000-000000000004', 'Exness-Trial6', 'Exness-Trial6 (MT4)', 'demo', 'mt4', 'Singapore', 21),
  ('20000000-0000-0000-0000-000000000004', 'Exness-Real12', 'Exness-Real12 (MT4)', 'real', 'mt4', 'Singapore', 19),
  ('20000000-0000-0000-0000-000000000005', 'XMGlobal-Real 15', 'XMGlobal-Real 15 (MT4)', 'real', 'mt4', 'Europe-London', 18),
  ('20000000-0000-0000-0000-000000000009', 'DerivSVG-MT4-Demo', 'DerivSVG-MT4-Demo (MT4)', 'demo', 'mt4', 'Singapore', 26),
  ('20000000-0000-0000-0000-000000000009', 'DerivSVG-MT4-Server', 'DerivSVG-MT4-Server (MT4)', 'real', 'mt4', 'Germany', 22)
ON CONFLICT (server_name) DO NOTHING;

-- 4. EA Registry (Original Binary Metadata & Integrity Checksums)
CREATE TABLE IF NOT EXISTS ea_registry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  version VARCHAR(32) NOT NULL,
  platform VARCHAR(8) NOT NULL CHECK (platform IN ('mt4', 'mt5')),
  binary_format VARCHAR(8) NOT NULL CHECK (binary_format IN ('ex4', 'ex5')),
  binary_filename VARCHAR(255) NOT NULL,
  asset_path TEXT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  requires_dll BOOLEAN NOT NULL DEFAULT FALSE,
  supported_symbols JSONB NOT NULL DEFAULT '["EURUSD","GBPUSD","USDJPY","USDCHF","AUDUSD","USDCAD","XAUUSD"]'::jsonb,
  default_timeframe VARCHAR(16) NOT NULL DEFAULT '1m',
  default_parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO ea_registry (
  id, code, name, version, platform, binary_format, binary_filename, asset_path,
  sha256, byte_size, requires_dll, supported_symbols, default_timeframe, default_parameters, is_active
) VALUES (
  '40000000-0000-0000-0000-000000000001',
  'XMT_SCALPER_V3',
  'XMT Scalper EA v3.0',
  '3.0',
  'mt4',
  'ex4',
  'XMT Scalper EA v3.0.ex4',
  'public/assets/aistudio/XMT_Scalper_EA_v3.0.ex4_ea961728.txt',
  'ea961728e8933cb7ee3793c3f7574387c7fbe5ba0a40641f557d4722673bad8a',
  95400,
  FALSE,
  '["EURUSD","GBPUSD","USDJPY","USDCHF","AUDUSD","USDCAD","XAUUSD"]'::jsonb,
  '1m',
  '{"__preserveEx4Defaults": true, "MagicNumber": 30001}'::jsonb,
  TRUE
)
ON CONFLICT (code) DO NOTHING;

-- 5. Windows VPS Worker Instances
CREATE TABLE IF NOT EXISTS worker_instances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_key VARCHAR(120) NOT NULL UNIQUE,
  hostname VARCHAR(160) NOT NULL,
  region VARCHAR(64) NOT NULL DEFAULT 'Windows-VPS',
  mt4_terminal_path TEXT NOT NULL DEFAULT 'C:\\Program Files (x86)\\MetaTrader 4\\terminal.exe',
  mt4_data_dir TEXT NOT NULL DEFAULT 'C:\\MT4Data',
  os_version VARCHAR(120) NOT NULL DEFAULT 'Windows Server 2022',
  status VARCHAR(24) NOT NULL DEFAULT 'offline' CHECK (status IN ('online', 'offline', 'degraded')),
  active_terminals INTEGER NOT NULL DEFAULT 0,
  capabilities JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_heartbeat_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. EA Assignments (Strict 1 active assignment per broker_account_id + user isolation)
CREATE TABLE IF NOT EXISTS ea_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  broker_account_id UUID NOT NULL UNIQUE REFERENCES trading_accounts(id) ON DELETE CASCADE,
  ea_id UUID NOT NULL REFERENCES ea_registry(id),
  execution_engine VARCHAR(24) NOT NULL CHECK (execution_engine IN ('METAAPI_G1', 'WINDOWS_VPS')),
  worker_id UUID REFERENCES worker_instances(id) ON DELETE SET NULL,
  activation_status VARCHAR(24) NOT NULL DEFAULT 'inactive' CHECK (
    activation_status IN ('inactive', 'active', 'paused', 'revoked', 'emergency_stopped')
  ),
  trading_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  symbol VARCHAR(24) NOT NULL DEFAULT 'EURUSD',
  timeframe VARCHAR(16) NOT NULL DEFAULT '1m',
  session_lock_token VARCHAR(128),
  activated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  activated_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  emergency_stopped_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ea_assignments_user_id ON ea_assignments(user_id);
CREATE INDEX IF NOT EXISTS idx_ea_assignments_status ON ea_assignments(activation_status);

-- 7. EA Configurations
CREATE TABLE IF NOT EXISTS ea_configurations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL UNIQUE REFERENCES ea_assignments(id) ON DELETE CASCADE,
  broker_account_id UUID NOT NULL UNIQUE REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  preset_name VARCHAR(120) NOT NULL DEFAULT 'XMT_Scalper_v3_Default.set',
  use_ex4_defaults BOOLEAN NOT NULL DEFAULT TRUE,
  parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
  preset_ini TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Per-Account Risk Settings
CREATE TABLE IF NOT EXISTS risk_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  broker_account_id UUID NOT NULL UNIQUE REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  max_lot_size NUMERIC(10, 2) NOT NULL DEFAULT 1.00 CHECK (max_lot_size > 0),
  max_open_positions INTEGER NOT NULL DEFAULT 5 CHECK (max_open_positions >= 1),
  max_daily_loss NUMERIC(14, 2) NOT NULL DEFAULT 500.00 CHECK (max_daily_loss >= 0),
  max_drawdown_pct NUMERIC(6, 2) NOT NULL DEFAULT 15.00 CHECK (max_drawdown_pct > 0 AND max_drawdown_pct <= 100),
  max_spread_points INTEGER NOT NULL DEFAULT 30 CHECK (max_spread_points > 0),
  session_start_utc VARCHAR(8) NOT NULL DEFAULT '00:00',
  session_end_utc VARCHAR(8) NOT NULL DEFAULT '23:59',
  allowed_sessions JSONB NOT NULL DEFAULT '["London","NewYork","Tokyo","Sydney"]'::jsonb,
  emergency_stop BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. EA Deployments (Never reports deployed/active without terminal confirmation)
CREATE TABLE IF NOT EXISTS ea_deployments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES ea_assignments(id) ON DELETE CASCADE,
  broker_account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  execution_engine VARCHAR(24) NOT NULL CHECK (execution_engine IN ('METAAPI_G1', 'WINDOWS_VPS')),
  target_ref VARCHAR(160),
  ex4_sha256 CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'deploying', 'confirmed_active', 'paused', 'stopped', 'failed', 'unsupported_fallback')
  ),
  terminal_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  confirmation_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error TEXT,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ea_deployments_assignment_id ON ea_deployments(assignment_id);

-- 10. EA Execution Logs
CREATE TABLE IF NOT EXISTS ea_execution_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID REFERENCES ea_assignments(id) ON DELETE SET NULL,
  broker_account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  execution_engine VARCHAR(24) NOT NULL,
  worker_id UUID REFERENCES worker_instances(id) ON DELETE SET NULL,
  level VARCHAR(16) NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error')),
  event_type VARCHAR(64) NOT NULL,
  message TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ea_execution_logs_account_id ON ea_execution_logs(broker_account_id);
CREATE INDEX IF NOT EXISTS idx_ea_execution_logs_created_at ON ea_execution_logs(created_at DESC);

-- 11. Worker Command Queue (Async control bridge from Vercel API -> Windows VPS MT4 Worker)
CREATE TABLE IF NOT EXISTS worker_commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id UUID REFERENCES worker_instances(id) ON DELETE SET NULL,
  assignment_id UUID NOT NULL REFERENCES ea_assignments(id) ON DELETE CASCADE,
  broker_account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  command_type VARCHAR(32) NOT NULL CHECK (
    command_type IN ('deploy', 'configure', 'activate', 'pause', 'resume', 'revoke', 'emergency_stop', 'sync')
  ),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dispatched', 'acknowledged', 'failed')),
  ack_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  acknowledged_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_worker_commands_pending ON worker_commands(status, created_at ASC);

-- 12. Compatibility Views for Neon Schema Naming Conventions
CREATE OR REPLACE VIEW broker_accounts AS SELECT * FROM trading_accounts;
CREATE OR REPLACE VIEW trading_orders AS SELECT * FROM orders;
CREATE OR REPLACE VIEW trading_positions AS SELECT * FROM open_positions;
CREATE OR REPLACE VIEW admin_audit_logs AS SELECT * FROM audit_logs;

-- Row-Level Security on new EA tables
ALTER TABLE ea_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE ea_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE risk_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ea_deployments ENABLE ROW LEVEL SECURITY;
ALTER TABLE ea_execution_logs ENABLE ROW LEVEL SECURITY;
