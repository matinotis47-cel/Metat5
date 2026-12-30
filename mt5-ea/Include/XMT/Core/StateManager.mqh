//+------------------------------------------------------------------+
//| StateManager.mqh                                                 |
//+------------------------------------------------------------------+
#ifndef __XMT_STATE_MANAGER_MQH__
#define __XMT_STATE_MANAGER_MQH__

struct SXmtConfig
{
   string presetName;
   string symbol;
   ENUM_TIMEFRAMES timeframe;
   double fixedLotSize;
   double riskPerTradePct;
   int    stopLossPoints;
   int    takeProfitPoints;
   int    trailingStopPoints;
   int    fastEmaPeriod;
   int    slowEmaPeriod;
   int    rsiPeriod;
   int    breakoutLookback;
};

struct SXmtRiskProfile
{
   double maxLotSize;
   int    maxOpenPositions;
   double maxDailyLoss;
   double maxDrawdownPct;
   int    maxSpreadPoints;
   bool   emergencyStop;
};

struct SXmtAuthResponse
{
   bool            authorized;
   bool            adminApproved;
   bool            liveApproved;
   bool            tradingEnabled;
   bool            paused;
   bool            revoked;
   int             selectedStrategy;
   SXmtConfig      config;
   SXmtRiskProfile riskProfile;
};

void XMT_ResetAuthResponse(SXmtAuthResponse &auth)
{
   auth.authorized       = false;
   auth.adminApproved    = false;
   auth.liveApproved     = false;
   auth.tradingEnabled   = false;
   auth.paused           = false;
   auth.revoked          = false;
   auth.selectedStrategy = 0;

   auth.config.presetName         = "Demo_Conservative";
   auth.config.symbol             = _Symbol;
   auth.config.timeframe          = PERIOD_M5;
   auth.config.fixedLotSize       = 0.01;
   auth.config.riskPerTradePct    = 0.5;
   auth.config.stopLossPoints     = 150;
   auth.config.takeProfitPoints   = 300;
   auth.config.trailingStopPoints = 80;
   auth.config.fastEmaPeriod      = 12;
   auth.config.slowEmaPeriod      = 26;
   auth.config.rsiPeriod          = 14;
   auth.config.breakoutLookback   = 20;

   auth.riskProfile.maxLotSize       = 0.50;
   auth.riskProfile.maxOpenPositions = 3;
   auth.riskProfile.maxDailyLoss     = 250.0;
   auth.riskProfile.maxDrawdownPct   = 10.0;
   auth.riskProfile.maxSpreadPoints  = 30;
   auth.riskProfile.emergencyStop    = false;
}

#endif
