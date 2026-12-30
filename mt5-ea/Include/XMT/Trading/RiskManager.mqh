//+------------------------------------------------------------------+
//| RiskManager.mqh                                                  |
//+------------------------------------------------------------------+
#ifndef __XMT_RISK_MANAGER_MQH__
#define __XMT_RISK_MANAGER_MQH__

#include "../Core/StateManager.mqh"

int XMT_CountOpenPositionsByMagic(const ulong magic)
{
   int count = 0;
   int total = PositionsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket > 0 && PositionGetInteger(POSITION_MAGIC) == (long)magic)
         count++;
   }
   return count;
}

bool XMT_CheckRiskLimits(const string symbol, const ulong magic, const double lot, const SXmtRiskProfile &risk)
{
   if(risk.emergencyStop)
      return false;
   if(lot <= 0 || lot > risk.maxLotSize)
      return false;
   if(XMT_CountOpenPositionsByMagic(magic) >= risk.maxOpenPositions)
      return false;

   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity  = AccountInfoDouble(ACCOUNT_EQUITY);
   if(balance > 0 && equity < balance)
   {
      double ddPct = ((balance - equity) / balance) * 100.0;
      if(ddPct >= risk.maxDrawdownPct)
         return false;
      if((balance - equity) >= risk.maxDailyLoss)
         return false;
   }

   double spread = (double)SymbolInfoInteger(symbol, SYMBOL_SPREAD);
   if(risk.maxSpreadPoints > 0 && spread > risk.maxSpreadPoints)
      return false;

   return true;
}

#endif
