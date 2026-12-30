//+------------------------------------------------------------------+
//| AccountIdentity.mqh                                              |
//+------------------------------------------------------------------+
#ifndef __XMT_ACCOUNT_IDENTITY_MQH__
#define __XMT_ACCOUNT_IDENTITY_MQH__

bool XMT_CheckExpectedAccount(const long expectedLogin, const string expectedServer)
{
   long currentLogin = AccountInfoInteger(ACCOUNT_LOGIN);
   string currentServer = AccountInfoString(ACCOUNT_SERVER);
   if(currentLogin <= 0)
      return false;
   if(expectedLogin > 0 && currentLogin != expectedLogin)
      return false;
   if(expectedServer != "" && currentServer != expectedServer)
      return false;
   return true;
}

bool XMT_IsRealAccountMode()
{
   return ((ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_REAL);
}

#endif
