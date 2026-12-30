//+------------------------------------------------------------------+
//| PositionManager.mqh                                              |
//+------------------------------------------------------------------+
#ifndef __XMT_POSITION_MANAGER_MQH__
#define __XMT_POSITION_MANAGER_MQH__

#include <Trade/Trade.mqh>
#include "../Core/StateManager.mqh"

void XMT_ManageOpenPositions(CTrade &trade, const ulong magic, const SXmtConfig &cfg, const SXmtRiskProfile &risk)
{
   int total = PositionsTotal();
   for(int i = total - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || PositionGetInteger(POSITION_MAGIC) != (long)magic)
         continue;

      if(risk.emergencyStop)
      {
         trade.PositionClose(ticket);
         continue;
      }

      if(cfg.trailingStopPoints <= 0)
         continue;

      string sym    = PositionGetString(POSITION_SYMBOL);
      long   type   = PositionGetInteger(POSITION_TYPE);
      double openPx = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl     = PositionGetDouble(POSITION_SL);
      double tp     = PositionGetDouble(POSITION_TP);
      double point  = SymbolInfoDouble(sym, SYMBOL_POINT);
      int    digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      if(point <= 0) continue;

      if(type == POSITION_TYPE_BUY)
      {
         double bid   = SymbolInfoDouble(sym, SYMBOL_BID);
         double newSl = NormalizeDouble(bid - cfg.trailingStopPoints * point, digits);
         if(bid > openPx && (sl == 0.0 || newSl > sl + point))
            trade.PositionModify(ticket, newSl, tp);
      }
      else if(type == POSITION_TYPE_SELL)
      {
         double ask   = SymbolInfoDouble(sym, SYMBOL_ASK);
         double newSl = NormalizeDouble(ask + cfg.trailingStopPoints * point, digits);
         if(ask < openPx && (sl == 0.0 || newSl < sl - point))
            trade.PositionModify(ticket, newSl, tp);
      }
   }
}

#endif
