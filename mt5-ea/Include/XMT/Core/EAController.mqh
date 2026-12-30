//+------------------------------------------------------------------+
//| EAController.mqh                                                 |
//+------------------------------------------------------------------+
#ifndef __XMT_EA_CONTROLLER_MQH__
#define __XMT_EA_CONTROLLER_MQH__

#include <Trade/Trade.mqh>
#include "StateManager.mqh"
#include "../Market/MarketFilters.mqh"
#include "../Trading/PositionSizer.mqh"
#include "../Trading/RiskManager.mqh"
#include "../Trading/SignalEngine.mqh"
#include "../Trading/ExecutionEngine.mqh"
#include "../Trading/PositionManager.mqh"

void XMT_ControllerProcessTick(
   CTrade &trade,
   const ulong magic,
   const int strategyId,
   const SXmtConfig &cfg,
   const SXmtRiskProfile &risk
)
{
   string targetSymbol = cfg.symbol != "" ? cfg.symbol : _Symbol;

   // 1. Manage trailing stops / emergency closures
   XMT_ManageOpenPositions(trade, magic, cfg, risk);

   // 2. Filter market conditions
   if(!XMT_PassesMarketFilters(targetSymbol, risk.maxSpreadPoints))
      return;

   // 3. Evaluate selected strategy only on newly opened bar
   static datetime s_lastBarTime = 0;
   datetime barTime = iTime(targetSymbol, cfg.timeframe, 0);
   if(barTime == 0 || barTime == s_lastBarTime)
      return;

   ENUM_XMT_SIGNAL signal = XMT_EvaluateSelectedStrategy(strategyId, targetSymbol, cfg);
   if(signal == XMT_SIGNAL_NONE)
   {
      s_lastBarTime = barTime;
      return;
   }

   double lot = XMT_CalculateOrderVolume(targetSymbol, cfg, risk);
   if(!XMT_CheckRiskLimits(targetSymbol, magic, lot, risk))
   {
      s_lastBarTime = barTime;
      return;
   }

   if(XMT_SubmitMarketOrder(trade, targetSymbol, signal, lot, cfg))
      s_lastBarTime = barTime;
}

#endif
