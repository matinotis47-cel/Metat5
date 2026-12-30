//+------------------------------------------------------------------+
//| ConfigManager.mqh                                                |
//+------------------------------------------------------------------+
#ifndef __XMT_CONFIG_MANAGER_MQH__
#define __XMT_CONFIG_MANAGER_MQH__

#include "StateManager.mqh"

string XMT_ExtractJsonString(const string json, const string key, const string fallback)
{
   string pattern = "\"" + key + "\":\"";
   int start = StringFind(json, pattern);
   if(start < 0)
      return fallback;
   start += StringLen(pattern);
   int end = StringFind(json, "\"", start);
   if(end <= start)
      return fallback;
   return StringSubstr(json, start, end - start);
}

bool XMT_ExtractJsonBool(const string json, const string key, const bool fallback)
{
   string pTrue = "\"" + key + "\":true";
   string pFalse = "\"" + key + "\":false";
   if(StringFind(json, pTrue) >= 0) return true;
   if(StringFind(json, pFalse) >= 0) return false;
   return fallback;
}

double XMT_ExtractJsonNumber(const string json, const string key, const double fallback)
{
   string pattern = "\"" + key + "\":";
   int start = StringFind(json, pattern);
   if(start < 0)
      return fallback;
   start += StringLen(pattern);
   int len = StringLen(json);
   string num = "";
   for(int i = start; i < len; i++)
   {
      ushort ch = StringGetCharacter(json, i);
      if((ch >= '0' && ch <= '9') || ch == '.' || ch == '-')
         num += ShortToString(ch);
      else if(StringLen(num) > 0)
         break;
   }
   if(StringLen(num) == 0)
      return fallback;
   return StringToDouble(num);
}

#endif
