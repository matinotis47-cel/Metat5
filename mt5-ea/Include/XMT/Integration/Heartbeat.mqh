//+------------------------------------------------------------------+
//| Heartbeat.mqh                                                    |
//+------------------------------------------------------------------+
#ifndef __XMT_HEARTBEAT_MQH__
#define __XMT_HEARTBEAT_MQH__

#include "APIClient.mqh"

void XMT_SendHeartbeat(
   const string baseUrl,
   const string workerId,
   const string workerSecret,
   const string instanceId,
   const int runtimeState,
   const int selectedStrategy,
   const double balance,
   const double equity,
   const double margin,
   const double freeMargin,
   const bool tradingEnabled
)
{
   if(baseUrl == "" || workerId == "" || workerSecret == "")
      return;

   string body = StringFormat(
      "{\"instanceId\":\"%s\",\"login\":%I64d,\"server\":\"%s\",\"runtimeState\":%d,\"selectedStrategyCode\":%d,\"balance\":%.2f,\"equity\":%.2f,\"margin\":%.2f,\"freeMargin\":%.2f,\"terminalConnected\":%s,\"mqlTradeAllowed\":%s,\"terminalTradeAllowed\":%s,\"tradingEnabled\":%s}",
      instanceId,
      AccountInfoInteger(ACCOUNT_LOGIN),
      AccountInfoString(ACCOUNT_SERVER),
      runtimeState,
      selectedStrategy,
      balance,
      equity,
      margin,
      freeMargin,
      TerminalInfoInteger(TERMINAL_CONNECTED) ? "true" : "false",
      MQLInfoInteger(MQL_TRADE_ALLOWED) ? "true" : "false",
      TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) ? "true" : "false",
      tradingEnabled ? "true" : "false"
   );

   string resp = "";
   XMT_SignedPost(baseUrl, "/api/worker/mt5/heartbeat", workerId, workerSecret, body, resp);
}

#endif
