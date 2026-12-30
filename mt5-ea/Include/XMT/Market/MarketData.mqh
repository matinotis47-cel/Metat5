//+------------------------------------------------------------------+
//| MarketData.mqh                                                   |
//+------------------------------------------------------------------+
#ifndef __XMT_MARKET_DATA_MQH__
#define __XMT_MARKET_DATA_MQH__

bool XMT_GetLatestPrices(const string symbol, double &bid, double &ask, double &spreadPts)
{
   MqlTick tick;
   if(!SymbolInfoTick(symbol, tick))
      return false;
   if(tick.bid <= 0 || tick.ask <= 0)
      return false;
   bid = tick.bid;
   ask = tick.ask;
   double pt = SymbolInfoDouble(symbol, SYMBOL_POINT);
   spreadPts = pt > 0 ? (ask - bid) / pt : 0;
   return true;
}

#endif
