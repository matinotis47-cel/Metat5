//+------------------------------------------------------------------+
//| SymbolScanner.mqh                                                |
//+------------------------------------------------------------------+
#ifndef __XMT_SYMBOL_SCANNER_MQH__
#define __XMT_SYMBOL_SCANNER_MQH__

int XMT_CountTradableMarketWatch(const int maxSymbols)
{
   int total = SymbolsTotal(true);
   int limit = MathMin(total, maxSymbols);
   int count = 0;
   for(int i = 0; i < limit; i++)
   {
      string sym = SymbolName(i, true);
      if(sym == "") continue;
      long mode = 0;
      if(SymbolInfoInteger(sym, SYMBOL_TRADE_MODE, mode) && mode != SYMBOL_TRADE_MODE_DISABLED)
         count++;
   }
   return count;
}

#endif
