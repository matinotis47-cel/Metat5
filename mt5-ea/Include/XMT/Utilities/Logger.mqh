//+------------------------------------------------------------------+
//| Logger.mqh                                                       |
//+------------------------------------------------------------------+
#ifndef __XMT_LOGGER_MQH__
#define __XMT_LOGGER_MQH__

void XMT_WriteDebug(const string scope, const string msg)
{
   PrintFormat("[XMT][%s] %s", scope, msg);
}

#endif
