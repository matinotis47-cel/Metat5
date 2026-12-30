//+------------------------------------------------------------------+
//| TestRiskManager.mq5                                              |
//+------------------------------------------------------------------+
#property script_show_inputs
#include "../../Include/XMT/Core/StateManager.mqh"
#include "../../Include/XMT/Trading/RiskManager.mqh"

void OnStart()
{
   SXmtAuthResponse auth;
   XMT_ResetAuthResponse(auth);
   auth.riskProfile.emergencyStop = true;
   bool blockedByEmergency = XMT_CheckRiskLimits(_Symbol, 740001, 0.01, auth.riskProfile);
   PrintFormat("[TestRiskManager] Blocked when emergencyStop=true => %s", blockedByEmergency ? "FAIL" : "PASS");
}
