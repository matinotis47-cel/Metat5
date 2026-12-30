//+------------------------------------------------------------------+
//| EventReporter.mqh                                                |
//+------------------------------------------------------------------+
#ifndef __XMT_EVENT_REPORTER_MQH__
#define __XMT_EVENT_REPORTER_MQH__

#include "APIClient.mqh"

void XMT_ReportTradeTransaction(
   const string baseUrl,
   const string workerId,
   const string workerSecret,
   const string instanceId,
   const MqlTradeTransaction &trans,
   const MqlTradeRequest &request,
   const MqlTradeResult &result
)
{
   if(baseUrl == "" || workerId == "" || workerSecret == "")
      return;

   string body = StringFormat(
      "{\"instanceId\":\"%s\",\"login\":%I64d,\"transType\":%d,\"orderTicket\":%I64u,\"dealTicket\":%I64u,\"symbol\":\"%s\",\"volume\":%.4f,\"price\":%.6f,\"retcode\":%u,\"comment\":\"%s\"}",
      instanceId,
      AccountInfoInteger(ACCOUNT_LOGIN),
      (int)trans.type,
      trans.order,
      trans.deal,
      trans.symbol != "" ? trans.symbol : request.symbol,
      trans.volume > 0 ? trans.volume : request.volume,
      trans.price > 0 ? trans.price : result.price,
      result.retcode,
      result.comment
   );

   string resp = "";
   XMT_SignedPost(baseUrl, "/api/worker/mt5/trade-event", workerId, workerSecret, body, resp);
}

#endif
