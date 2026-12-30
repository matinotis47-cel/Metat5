//+------------------------------------------------------------------+
//| MeanReversionStrategy.mqh                                        |
//+------------------------------------------------------------------+
#ifndef __XMT_MEAN_REVERSION_STRATEGY_MQH__
#define __XMT_MEAN_REVERSION_STRATEGY_MQH__

#include "IStrategy.mqh"

class CMeanReversionStrategy : public IXmtStrategy
{
public:
   virtual string Name() override { return "MEAN_REVERSION"; }

   virtual ENUM_XMT_SIGNAL Evaluate(const string symbol, const SXmtConfig &cfg) override
   {
      int hRsi = iRSI(symbol, cfg.timeframe, MathMax(5, cfg.rsiPeriod), PRICE_CLOSE);
      if(hRsi == INVALID_HANDLE)
         return XMT_SIGNAL_NONE;

      double rsi[2];
      if(CopyBuffer(hRsi, 0, 1, 2, rsi) < 2)
      {
         IndicatorRelease(hRsi);
         return XMT_SIGNAL_NONE;
      }
      IndicatorRelease(hRsi);

      if(rsi[1] < 30.0 && rsi[0] >= 30.0)
         return XMT_SIGNAL_BUY;
      if(rsi[1] > 70.0 && rsi[0] <= 70.0)
         return XMT_SIGNAL_SELL;

      return XMT_SIGNAL_NONE;
   }
};

#endif
