//+------------------------------------------------------------------+
//| ExecutionEngine.mqh                                              |
//+------------------------------------------------------------------+
#ifndef __XMT_EXECUTION_ENGINE_MQH__
#define __XMT_EXECUTION_ENGINE_MQH__

#include <Trade/Trade.mqh>
#include "../Core/StateManager.mqh"
#include "../Strategies/IStrategy.mqh"

bool XMT_SubmitMarketOrder(
   CTrade &trade,
   const string symbol,
   const ENUM_XMT_SIGNAL signal,
   const double volume,
   const SXmtConfig &cfg
)
{
   double point  = SymbolInfoDouble(symbol, SYMBOL_POINT);
   int    digits = (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
   double ask    = SymbolInfoDouble(symbol, SYMBOL_ASK);
   double bid    = SymbolInfoDouble(symbol, SYMBOL_BID);
   if(ask <= 0 || bid <= 0 || point <= 0)
      return false;

   if(signal == XMT_SIGNAL_BUY)
   {
      double sl = cfg.stopLossPoints > 0 ? NormalizeDouble(ask - cfg.stopLossPoints * point, digits) : 0.0;
      double tp = cfg.takeProfitPoints > 0 ? NormalizeDouble(ask + cfg.takeProfitPoints * point, digits) : 0.0;
      return trade.Buy(volume, symbol, ask, sl, tp, "XMT_Configurable_EA");
   }
   if(signal == XMT_SIGNAL_SELL)
   {
      double sl = cfg.stopLossPoints > 0 ? NormalizeDouble(bid + cfg.stopLossPoints * point, digits) : 0.0;
      double tp = cfg.takeProfitPoints > 0 ? NormalizeDouble(bid - cfg.takeProfitPoints * point, digits) : 0.0;
      return trade.Sell(volume, symbol, bid, sl, tp, "XMT_Configurable_EA");
   }
   return false;
}

#endif
