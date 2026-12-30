# Database Architecture & Migrations

All schema extensions are strictly additive and idempotent (`db/migrations/0001_initial.sql` through `0009_48h_demo_validation_and_worker.sql`):
- `ea_strategies` & `ea_strategy_versions` — Strategy catalog (`NONE`, `TREND`, `BREAKOUT`, `MEAN_REVERSION`, `MOMENTUM`, and custom strategies), immutable versions, `live_approved`, `demo_test_started_at`, `demo_timer_reset_at`, and `demo_timer_reset_reason`.
- `strategy_evaluations` & `strategy_alerts` — Historical 70/30 backtest/OOS metrics, 48-hour forward demo countdown fields (`demo_hours_completed`, `demo_required_hours`, `demo_remaining_hours`, `demo_timer_valid`, `demo_execution_sources`), isolated per-user metrics, and auto-pause/reset alerts.
- `trading_accounts` + `mt5_accounts` view — Tracks demo/real account classification and encrypted MetaApi/broker credentials.
- `ea_instances` & `ea_assignments` — Unique 1-to-1 per-account EA deployment, runtime state, magic number, and selected strategy.
- `ea_risk_profiles` (`risk_settings`) — Admin-enforced per-account lot/position/drawdown/spread caps.
- `ea_authorizations`, `ea_trade_events`, `ea_terminal_heartbeats`, `ea_admin_audit` — Telemetry & append-only audit/execution history protected by PostgreSQL triggers and RLS.
