//+------------------------------------------------------------------+
//| TestStrategies.mq5                                               |
//+------------------------------------------------------------------+
#property script_show_inputs
#include "../../Include/XMT/Core/StateManager.mqh"
#include "../../Include/XMT/Trading/SignalEngine.mqh"

void OnStart()
{
   SXmtAuthResponse auth;
   XMT_ResetAuthResponse(auth);
   for(int strategy = 0; strategy <= 4; strategy++)
   {
      ENUM_XMT_SIGNAL sig = XMT_EvaluateSelectedStrategy(strategy, _Symbol, auth.config);
      PrintFormat("[TestStrategies] Strategy=%d Signal=%d", strategy, (int)sig);
   }
}
