-- Neon PostgreSQL Initial Migration: MetaTrader 5 Production Terminal
-- Includes Roles, Permissions, Users, Sessions, Brokers, Servers, Trading Accounts,
-- Orders, Positions, Trading History, Settings, Admin Controls, Audit Logs & Notifications.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Enumerations
DO $$ BEGIN
  CREATE TYPE user_status AS ENUM ('active', 'suspended', 'pending');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE account_classification AS ENUM ('demo', 'real');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE account_visibility_mode AS ENUM ('hide_classification', 'show_actual');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE connection_status AS ENUM ('connected', 'disconnected', 'error', 'connecting');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE order_side AS ENUM ('buy', 'sell');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE order_type AS ENUM (
    'market', 'buy_limit', 'sell_limit', 'buy_stop', 'sell_stop', 'buy_stop_limit', 'sell_stop_limit'
  );
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE order_status AS ENUM ('pending', 'filled', 'cancelled', 'rejected', 'expired');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- 1. Roles & Permissions
CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(64) NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(96) NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- 2. Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  password_hash TEXT NOT NULL,
  role_id UUID NOT NULL REFERENCES roles(id),
  status user_status NOT NULL DEFAULT 'active',
  watchlist_symbols JSONB NOT NULL DEFAULT '["EURUSD","GBPUSD","USDJPY","XAUUSD","BTCUSD","ETHUSD"]'::jsonb,
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_login_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

-- 3. Sessions & Login Activity
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_jti VARCHAR(128) NOT NULL UNIQUE,
  is_admin_session BOOLEAN NOT NULL DEFAULT FALSE,
  ip_address VARCHAR(64),
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token_jti ON sessions(token_jti);

CREATE TABLE IF NOT EXISTS login_activity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  email VARCHAR(255) NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  success BOOLEAN NOT NULL,
  ip_address VARCHAR(64),
  user_agent TEXT,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_activity_user_id ON login_activity(user_id);
CREATE INDEX IF NOT EXISTS idx_login_activity_created_at ON login_activity(created_at DESC);

-- 4. Broker Providers & Servers
CREATE TABLE IF NOT EXISTS broker_providers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  company VARCHAR(160) NOT NULL,
  adapter_type VARCHAR(32) NOT NULL, -- 'metaapi' | 'oanda' | 'alpaca' | 'paper_clearing'
  website VARCHAR(255),
  requires_api_credentials BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS broker_servers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  broker_id UUID NOT NULL REFERENCES broker_providers(id) ON DELETE CASCADE,
  server_name VARCHAR(120) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  classification account_classification NOT NULL,
  region VARCHAR(64) NOT NULL DEFAULT 'Global',
  endpoint_url TEXT,
  latency_ms INTEGER NOT NULL DEFAULT 18,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_broker_servers_broker_id ON broker_servers(broker_id);

-- 5. Connected Trading Accounts & Account Classification
CREATE TABLE IF NOT EXISTS trading_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  broker_id UUID NOT NULL REFERENCES broker_providers(id),
  server_id UUID NOT NULL REFERENCES broker_servers(id),
  account_number VARCHAR(64) NOT NULL,
  account_name VARCHAR(120) NOT NULL,
  -- Privately preserved genuine account classification (NEVER bypassed; admin always sees this)
  actual_account_type account_classification NOT NULL,
  currency VARCHAR(12) NOT NULL DEFAULT 'USD',
  leverage INTEGER NOT NULL DEFAULT 100,
  balance NUMERIC(18, 2) NOT NULL DEFAULT 0,
  credit NUMERIC(18, 2) NOT NULL DEFAULT 0,
  equity NUMERIC(18, 2) NOT NULL DEFAULT 0,
  margin NUMERIC(18, 2) NOT NULL DEFAULT 0,
  free_margin NUMERIC(18, 2) NOT NULL DEFAULT 0,
  margin_level NUMERIC(12, 2) NOT NULL DEFAULT 0,
  connection_status connection_status NOT NULL DEFAULT 'connected',
  external_account_ref VARCHAR(128),
  -- AES-256-GCM encrypted JSON blob holding broker password / API token / secret
  encrypted_credentials TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_selected BOOLEAN NOT NULL DEFAULT FALSE,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_trading_accounts_user_id ON trading_accounts(user_id);

-- 6. Orders
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number BIGINT NOT NULL UNIQUE,
  account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol VARCHAR(24) NOT NULL,
  side order_side NOT NULL,
  type order_type NOT NULL,
  volume NUMERIC(12, 2) NOT NULL CHECK (volume > 0),
  requested_price NUMERIC(18, 6) NOT NULL,
  stop_loss NUMERIC(18, 6),
  take_profit NUMERIC(18, 6),
  deviation INTEGER NOT NULL DEFAULT 10,
  comment VARCHAR(160) DEFAULT '',
  status order_status NOT NULL DEFAULT 'pending',
  external_order_id VARCHAR(128),
  filled_price NUMERIC(18, 6),
  filled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_orders_account_id ON orders(account_id);
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

-- 7. Open Positions
CREATE TABLE IF NOT EXISTS open_positions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number BIGINT NOT NULL UNIQUE,
  account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id),
  symbol VARCHAR(24) NOT NULL,
  side order_side NOT NULL,
  volume NUMERIC(12, 2) NOT NULL CHECK (volume > 0),
  open_price NUMERIC(18, 6) NOT NULL,
  current_price NUMERIC(18, 6) NOT NULL,
  stop_loss NUMERIC(18, 6),
  take_profit NUMERIC(18, 6),
  swap NUMERIC(14, 2) NOT NULL DEFAULT 0,
  commission NUMERIC(14, 2) NOT NULL DEFAULT 0,
  profit NUMERIC(14, 2) NOT NULL DEFAULT 0,
  comment VARCHAR(160) DEFAULT '',
  external_position_id VARCHAR(128),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_open_positions_account_id ON open_positions(account_id);
CREATE INDEX IF NOT EXISTS idx_open_positions_user_id ON open_positions(user_id);

-- 8. Trading History (Closed Deals & Completed Orders)
CREATE TABLE IF NOT EXISTS trading_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_ticket BIGINT NOT NULL UNIQUE,
  order_ticket BIGINT NOT NULL,
  position_ticket BIGINT NOT NULL,
  account_id UUID NOT NULL REFERENCES trading_accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol VARCHAR(24) NOT NULL,
  side order_side NOT NULL,
  entry_type VARCHAR(16) NOT NULL, -- 'in' | 'out' | 'balance'
  volume NUMERIC(12, 2) NOT NULL,
  open_price NUMERIC(18, 6) NOT NULL,
  close_price NUMERIC(18, 6) NOT NULL,
  stop_loss NUMERIC(18, 6),
  take_profit NUMERIC(18, 6),
  swap NUMERIC(14, 2) NOT NULL DEFAULT 0,
  commission NUMERIC(14, 2) NOT NULL DEFAULT 0,
  profit NUMERIC(14, 2) NOT NULL DEFAULT 0,
  comment VARCHAR(160) DEFAULT '',
  opened_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_trading_history_account_id ON trading_history(account_id);
CREATE INDEX IF NOT EXISTS idx_trading_history_closed_at ON trading_history(closed_at DESC);

-- 9. Application Settings & Admin Settings
CREATE TABLE IF NOT EXISTS application_settings (
  key VARCHAR(96) PRIMARY KEY,
  value JSONB NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  account_classification_visibility account_visibility_mode NOT NULL DEFAULT 'hide_classification',
  allow_new_registrations BOOLEAN NOT NULL DEFAULT TRUE,
  require_2fa_for_admins BOOLEAN NOT NULL DEFAULT FALSE,
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  max_accounts_per_user INTEGER NOT NULL DEFAULT 10,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Audit Logs, Notifications & Terminal Journal
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_email VARCHAR(255) NOT NULL,
  action VARCHAR(96) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id VARCHAR(128),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  category VARCHAR(32) NOT NULL DEFAULT 'trade',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id);

CREATE TABLE IF NOT EXISTS journal_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID REFERENCES trading_accounts(id) ON DELETE CASCADE,
  source VARCHAR(48) NOT NULL DEFAULT 'Terminal',
  level VARCHAR(16) NOT NULL DEFAULT 'info',
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_journal_logs_user_id ON journal_logs(user_id);

-- Row-Level Security Policies (Neon / Postgres isolation when using DB roles)
ALTER TABLE trading_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE open_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE trading_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
