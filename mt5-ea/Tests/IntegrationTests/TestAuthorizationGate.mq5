//+------------------------------------------------------------------+
//| TestAuthorizationGate.mq5                                        |
//+------------------------------------------------------------------+
#property script_show_inputs
#include "../../Include/XMT/Core/StateManager.mqh"
#include "../../Include/XMT/Core/AccountIdentity.mqh"

void OnStart()
{
   SXmtAuthResponse auth;
   XMT_ResetAuthResponse(auth);
   bool realAccount = XMT_IsRealAccountMode();
   bool canTrade = auth.authorized && auth.adminApproved && auth.tradingEnabled && (!realAccount || auth.liveApproved);
   PrintFormat("[TestAuthorizationGate] Default gate fail-closed => %s", canTrade ? "FAIL" : "PASS");
}
