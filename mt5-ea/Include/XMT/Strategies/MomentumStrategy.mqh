//+------------------------------------------------------------------+
//| MomentumStrategy.mqh                                             |
//+------------------------------------------------------------------+
#ifndef __XMT_MOMENTUM_STRATEGY_MQH__
#define __XMT_MOMENTUM_STRATEGY_MQH__

#include "IStrategy.mqh"

class CMomentumStrategy : public IXmtStrategy
{
public:
   virtual string Name() override { return "MOMENTUM"; }

   virtual ENUM_XMT_SIGNAL Evaluate(const string symbol, const SXmtConfig &cfg) override
   {
      int hMom = iMomentum(symbol, cfg.timeframe, MathMax(5, cfg.rsiPeriod), PRICE_CLOSE);
      if(hMom == INVALID_HANDLE)
         return XMT_SIGNAL_NONE;

      double mom[2];
      if(CopyBuffer(hMom, 0, 1, 2, mom) < 2)
      {
         IndicatorRelease(hMom);
         return XMT_SIGNAL_NONE;
      }
      IndicatorRelease(hMom);

      if(mom[1] <= 100.0 && mom[0] > 100.15)
         return XMT_SIGNAL_BUY;
      if(mom[1] >= 100.0 && mom[0] < 99.85)
         return XMT_SIGNAL_SELL;

      return XMT_SIGNAL_NONE;
   }
};

#endif
