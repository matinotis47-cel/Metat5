//+------------------------------------------------------------------+
//| MarketFilters.mqh                                                |
//+------------------------------------------------------------------+
#ifndef __XMT_MARKET_FILTERS_MQH__
#define __XMT_MARKET_FILTERS_MQH__

#include "MarketData.mqh"

bool XMT_PassesMarketFilters(const string symbol, const int maxSpreadPoints)
{
   long tradeMode = 0;
   if(!SymbolInfoInteger(symbol, SYMBOL_TRADE_MODE, tradeMode))
      return false;
   if(tradeMode == SYMBOL_TRADE_MODE_DISABLED)
      return false;

   double bid = 0, ask = 0, spreadPts = 0;
   if(!XMT_GetLatestPrices(symbol, bid, ask, spreadPts))
      return false;

   if(maxSpreadPoints > 0 && spreadPts > (double)maxSpreadPoints)
      return false;

   return true;
}

#endif
