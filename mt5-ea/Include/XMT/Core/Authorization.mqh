//+------------------------------------------------------------------+
//| Authorization.mqh                                                |
//+------------------------------------------------------------------+
#ifndef __XMT_AUTHORIZATION_MQH__
#define __XMT_AUTHORIZATION_MQH__

#include "StateManager.mqh"
#include "ConfigManager.mqh"
#include "../Integration/APIClient.mqh"

bool XMT_FetchServerAuthorization(
   const string baseUrl,
   const string workerId,
   const string workerSecret,
   const string instanceId,
   const long login,
   const string server,
   const int accountEnvironment,
   SXmtAuthResponse &outAuth
)
{
   XMT_ResetAuthResponse(outAuth);
   if(baseUrl == "" || workerId == "" || workerSecret == "")
      return false;

   string body = StringFormat(
      "{\"instanceId\":\"%s\",\"login\":%I64d,\"server\":\"%s\",\"accountEnvironment\":%d}",
      instanceId,
      login,
      server,
      accountEnvironment
   );

   string response = "";
   int status = XMT_SignedPost(baseUrl, "/api/worker/mt5/authorize", workerId, workerSecret, body, response);
   if(status < 200 || status >= 300 || response == "")
      return false;

   outAuth.authorized       = XMT_ExtractJsonBool(response, "authorized", false);
   outAuth.adminApproved    = XMT_ExtractJsonBool(response, "adminApproved", false);
   outAuth.liveApproved     = XMT_ExtractJsonBool(response, "liveApproved", false);
   outAuth.tradingEnabled   = XMT_ExtractJsonBool(response, "tradingEnabled", false);
   outAuth.paused           = XMT_ExtractJsonBool(response, "paused", false);
   outAuth.revoked          = XMT_ExtractJsonBool(response, "revoked", false);
   outAuth.selectedStrategy = (int)XMT_ExtractJsonNumber(response, "selectedStrategyCode", 0);

   outAuth.riskProfile.maxLotSize       = XMT_ExtractJsonNumber(response, "maxLotSize", 0.5);
   outAuth.riskProfile.maxOpenPositions = (int)XMT_ExtractJsonNumber(response, "maxOpenPositions", 3);
   outAuth.riskProfile.maxDailyLoss     = XMT_ExtractJsonNumber(response, "maxDailyLoss", 250.0);
   outAuth.riskProfile.maxDrawdownPct   = XMT_ExtractJsonNumber(response, "maxDrawdownPct", 10.0);
   outAuth.riskProfile.maxSpreadPoints  = (int)XMT_ExtractJsonNumber(response, "maxSpreadPoints", 30);
   outAuth.riskProfile.emergencyStop    = XMT_ExtractJsonBool(response, "emergencyStop", false);

   outAuth.config.fixedLotSize       = XMT_ExtractJsonNumber(response, "fixedLotSize", 0.01);
   outAuth.config.riskPerTradePct    = XMT_ExtractJsonNumber(response, "riskPerTradePct", 0.5);
   outAuth.config.stopLossPoints     = (int)XMT_ExtractJsonNumber(response, "stopLossPoints", 150);
   outAuth.config.takeProfitPoints   = (int)XMT_ExtractJsonNumber(response, "takeProfitPoints", 300);
   outAuth.config.trailingStopPoints = (int)XMT_ExtractJsonNumber(response, "trailingStopPoints", 80);
   outAuth.config.fastEmaPeriod      = (int)XMT_ExtractJsonNumber(response, "fastEmaPeriod", 12);
   outAuth.config.slowEmaPeriod      = (int)XMT_ExtractJsonNumber(response, "slowEmaPeriod", 26);
   outAuth.config.rsiPeriod          = (int)XMT_ExtractJsonNumber(response, "rsiPeriod", 14);
   outAuth.config.breakoutLookback   = (int)XMT_ExtractJsonNumber(response, "breakoutLookback", 20);

   return true;
}

#endif
