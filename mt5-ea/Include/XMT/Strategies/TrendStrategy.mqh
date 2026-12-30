//+------------------------------------------------------------------+
//| TrendStrategy.mqh                                                |
//+------------------------------------------------------------------+
#ifndef __XMT_TREND_STRATEGY_MQH__
#define __XMT_TREND_STRATEGY_MQH__

#include "IStrategy.mqh"

class CTrendStrategy : public IXmtStrategy
{
public:
   virtual string Name() override { return "TREND"; }

   virtual ENUM_XMT_SIGNAL Evaluate(const string symbol, const SXmtConfig &cfg) override
   {
      int hFast = iMA(symbol, cfg.timeframe, MathMax(3, cfg.fastEmaPeriod), 0, MODE_EMA, PRICE_CLOSE);
      int hSlow = iMA(symbol, cfg.timeframe, MathMax(8, cfg.slowEmaPeriod), 0, MODE_EMA, PRICE_CLOSE);
      if(hFast == INVALID_HANDLE || hSlow == INVALID_HANDLE)
         return XMT_SIGNAL_NONE;

      double fastBuf[3], slowBuf[3];
      if(CopyBuffer(hFast, 0, 0, 3, fastBuf) < 3 || CopyBuffer(hSlow, 0, 0, 3, slowBuf) < 3)
      {
         IndicatorRelease(hFast);
         IndicatorRelease(hSlow);
         return XMT_SIGNAL_NONE;
      }

      IndicatorRelease(hFast);
      IndicatorRelease(hSlow);

      // Crossover on most recently closed bar [1] vs [2]
      if(fastBuf[2] <= slowBuf[2] && fastBuf[1] > slowBuf[1])
         return XMT_SIGNAL_BUY;
      if(fastBuf[2] >= slowBuf[2] && fastBuf[1] < slowBuf[1])
         return XMT_SIGNAL_SELL;

      return XMT_SIGNAL_NONE;
   }
};

#endif
