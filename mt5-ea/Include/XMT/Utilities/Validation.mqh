//+------------------------------------------------------------------+
//| Validation.mqh                                                   |
//+------------------------------------------------------------------+
#ifndef __XMT_VALIDATION_MQH__
#define __XMT_VALIDATION_MQH__

bool XMT_ValidateLotStep(const string symbol, double &volume)
{
   double minLot  = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);
   double maxLot  = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MAX);
   double stepLot = SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP);
   if(stepLot <= 0) stepLot = 0.01;
   volume = MathFloor(volume / stepLot) * stepLot;
   volume = MathMax(minLot, MathMin(maxLot, volume));
   return (volume >= minLot && volume <= maxLot);
}

#endif
