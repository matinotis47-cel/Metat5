//+------------------------------------------------------------------+
//| PositionSizer.mqh                                                |
//+------------------------------------------------------------------+
#ifndef __XMT_POSITION_SIZER_MQH__
#define __XMT_POSITION_SIZER_MQH__

#include "../Core/StateManager.mqh"
#include "../Utilities/Validation.mqh"

double XMT_CalculateOrderVolume(const string symbol, const SXmtConfig &cfg, const SXmtRiskProfile &risk)
{
   double vol = cfg.fixedLotSize;
   if(cfg.riskPerTradePct > 0.0 && cfg.stopLossPoints > 0)
   {
      double equity    = AccountInfoDouble(ACCOUNT_EQUITY);
      double tickValue = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_VALUE);
      double tickSize  = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_SIZE);
      double point     = SymbolInfoDouble(symbol, SYMBOL_POINT);
      if(tickValue > 0 && tickSize > 0 && point > 0)
      {
         double slPriceDist = cfg.stopLossPoints * point;
         double lossPerLot  = (slPriceDist / tickSize) * tickValue;
         if(lossPerLot > 0)
            vol = (equity * (cfg.riskPerTradePct / 100.0)) / lossPerLot;
      }
   }
   vol = MathMin(vol, risk.maxLotSize);
   XMT_ValidateLotStep(symbol, vol);
   return vol;
}

#endif
