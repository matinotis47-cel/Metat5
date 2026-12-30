# Security & Authorization Model

1. **Zero Self-Authorization**: `XMT_Configurable_EA.mq5` starts with `g_authorized = false`, `g_admin_approved = false`, `g_live_approved = false`, and `g_trading_enabled = false`.
2. **Explicit Live Trading Gate**: When `ACCOUNT_TRADE_MODE == ACCOUNT_TRADE_MODE_REAL`, trading remains blocked unless an administrator explicitly issues `liveApproved = true`.
3. **Read-Only User Access**: Regular users can view their own account status, balance/equity/margin monitoring, and execution events on MQL5 Algo Trading, with zero endpoints or UI permissions to mutate EA settings.
4. **HMAC-SHA256 Signed Transport**: All worker and MT5 EA calls (`x-worker-id`, `x-worker-timestamp`, `x-worker-signature`) are verified with timing-safe comparison and a strict 120s replay window.
5. **Append-Only Logs**: Database triggers forbid `UPDATE` and `DELETE` on `ea_trade_events` and `ea_admin_audit`.
