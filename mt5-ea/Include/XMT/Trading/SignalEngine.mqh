//+------------------------------------------------------------------+
//| SignalEngine.mqh                                                 |
//+------------------------------------------------------------------+
#ifndef __XMT_SIGNAL_ENGINE_MQH__
#define __XMT_SIGNAL_ENGINE_MQH__

#include "../Strategies/IStrategy.mqh"
#include "../Strategies/TrendStrategy.mqh"
#include "../Strategies/BreakoutStrategy.mqh"
#include "../Strategies/MeanReversionStrategy.mqh"
#include "../Strategies/MomentumStrategy.mqh"

ENUM_XMT_SIGNAL XMT_EvaluateSelectedStrategy(const int strategyId, const string symbol, const SXmtConfig &cfg)
{
   switch(strategyId)
   {
      case 1:
      {
         CTrendStrategy s;
         return s.Evaluate(symbol, cfg);
      }
      case 2:
      {
         CBreakoutStrategy s;
         return s.Evaluate(symbol, cfg);
      }
      case 3:
      {
         CMeanReversionStrategy s;
         return s.Evaluate(symbol, cfg);
      }
      case 4:
      {
         CMomentumStrategy s;
         return s.Evaluate(symbol, cfg);
      }
      default:
         return XMT_SIGNAL_NONE;
   }
}

#endif
