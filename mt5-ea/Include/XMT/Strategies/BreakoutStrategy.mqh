//+------------------------------------------------------------------+
//| BreakoutStrategy.mqh                                             |
//+------------------------------------------------------------------+
#ifndef __XMT_BREAKOUT_STRATEGY_MQH__
#define __XMT_BREAKOUT_STRATEGY_MQH__

#include "IStrategy.mqh"

class CBreakoutStrategy : public IXmtStrategy
{
public:
   virtual string Name() override { return "BREAKOUT"; }

   virtual ENUM_XMT_SIGNAL Evaluate(const string symbol, const SXmtConfig &cfg) override
   {
      int lookback = MathMax(5, cfg.breakoutLookback);
      MqlRates rates[];
      ArraySetAsSeries(rates, true);
      if(CopyRates(symbol, cfg.timeframe, 1, lookback + 1, rates) < lookback + 1)
         return XMT_SIGNAL_NONE;

      double highestHigh = rates[1].high;
      double lowestLow   = rates[1].low;
      for(int i = 2; i <= lookback; i++)
      {
         if(rates[i].high > highestHigh) highestHigh = rates[i].high;
         if(rates[i].low < lowestLow)   lowestLow   = rates[i].low;
      }

      if(rates[0].close > highestHigh)
         return XMT_SIGNAL_BUY;
      if(rates[0].close < lowestLow)
         return XMT_SIGNAL_SELL;

      return XMT_SIGNAL_NONE;
   }
};

#endif
