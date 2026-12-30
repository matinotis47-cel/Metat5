//+------------------------------------------------------------------+
//| IStrategy.mqh                                                    |
//+------------------------------------------------------------------+
#ifndef __XMT_ISTRATEGY_MQH__
#define __XMT_ISTRATEGY_MQH__

#include "../Core/StateManager.mqh"

enum ENUM_XMT_SIGNAL
{
   XMT_SIGNAL_NONE = 0,
   XMT_SIGNAL_BUY  = 1,
   XMT_SIGNAL_SELL = -1
};

class IXmtStrategy
{
public:
   virtual ~IXmtStrategy() {}
   virtual string Name() = 0;
   virtual ENUM_XMT_SIGNAL Evaluate(const string symbol, const SXmtConfig &cfg) = 0;
};

#endif
