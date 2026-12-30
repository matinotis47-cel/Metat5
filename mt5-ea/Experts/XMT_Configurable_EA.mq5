//+------------------------------------------------------------------+
//|                                          XMT_Configurable_EA.mq5 |
//|                    XMT Configurable MT5 EA - Production Module   |
//|         Admin-controlled, account-specific MT5 architecture.     |
//+------------------------------------------------------------------+
#property strict
#property version     "1.00"
#property description "XMT Configurable MT5 EA - Admin-Controlled Execution"
#property description "Admin-controlled, account-specific architecture."
#property description "One EA instance per dedicated MT5 terminal and account."

#include <Trade/Trade.mqh>
#include "../Include/XMT/Core/StateManager.mqh"
#include "../Include/XMT/Core/AccountIdentity.mqh"
#include "../Include/XMT/Core/ConfigManager.mqh"
#include "../Include/XMT/Core/Authorization.mqh"
#include "../Include/XMT/Core/EAController.mqh"
#include "../Include/XMT/Utilities/Logger.mqh"
#include "../Include/XMT/Utilities/Validation.mqh"
#include "../Include/XMT/Market/MarketData.mqh"
#include "../Include/XMT/Market/MarketFilters.mqh"
#include "../Include/XMT/Market/SymbolScanner.mqh"
#include "../Include/XMT/Strategies/IStrategy.mqh"
#include "../Include/XMT/Strategies/TrendStrategy.mqh"
#include "../Include/XMT/Strategies/BreakoutStrategy.mqh"
#include "../Include/XMT/Strategies/MeanReversionStrategy.mqh"
#include "../Include/XMT/Strategies/MomentumStrategy.mqh"
#include "../Include/XMT/Trading/PositionSizer.mqh"
#include "../Include/XMT/Trading/RiskManager.mqh"
#include "../Include/XMT/Trading/SignalEngine.mqh"
#include "../Include/XMT/Trading/ExecutionEngine.mqh"
#include "../Include/XMT/Trading/PositionManager.mqh"
#include "../Include/XMT/Integration/APIClient.mqh"
#include "../Include/XMT/Integration/Heartbeat.mqh"
#include "../Include/XMT/Integration/EventReporter.mqh"

// ==================================================================
// ENUMERATIONS
// ==================================================================

enum ENUM_XMT_STRATEGY
{
   XMT_STRATEGY_NONE           = 0,
   XMT_STRATEGY_TREND          = 1,
   XMT_STRATEGY_BREAKOUT       = 2,
   XMT_STRATEGY_MEAN_REVERSION = 3,
   XMT_STRATEGY_MOMENTUM       = 4
};

enum ENUM_XMT_RUNTIME_STATE
{
   XMT_STATE_INITIALIZING          = 0,
   XMT_STATE_WAITING_AUTHORIZATION = 1,
   XMT_STATE_MONITORING            = 2,
   XMT_STATE_PAUSED                = 3,
   XMT_STATE_REVOKED               = 4,
   XMT_STATE_ERROR                 = 5
};

enum ENUM_XMT_ACCOUNT_ENVIRONMENT
{
   XMT_ACCOUNT_UNKNOWN = 0,
   XMT_ACCOUNT_DEMO    = 1,
   XMT_ACCOUNT_REAL    = 2,
   XMT_ACCOUNT_CONTEST = 3
};

// ==================================================================
// INPUTS
// ==================================================================

input group "XMT | Identity"
input string InpInstanceId     = "";
input string InpExpectedServer = "";
input long   InpExpectedLogin  = 0;

input group "XMT | Runtime"
input bool   InpEnableTrading    = false;
input bool   InpEnableMonitoring = true;
input int    InpTimerSeconds     = 5;
input ulong  InpMagicNumber      = 740001;

input group "XMT | Account Safety"
input bool   InpRequireAdminAuthorization   = true;
input bool   InpRequireExplicitLiveApproval = true;

input group "XMT | Market Scanner"
input bool   InpEnableMarketScanner = false;
input int    InpMaximumSymbols      = 20;

input group "XMT | Control Plane"
input string InpControlPlaneUrl = "https://your-vercel-app.vercel.app";
input string InpWorkerId        = "";
input string InpWorkerSecret    = "";

// ==================================================================
// GLOBAL STATE
// ==================================================================

CTrade g_trade;

ENUM_XMT_RUNTIME_STATE        g_runtime_state       = XMT_STATE_INITIALIZING;
ENUM_XMT_STRATEGY             g_selected_strategy   = XMT_STRATEGY_NONE;
ENUM_XMT_ACCOUNT_ENVIRONMENT  g_account_environment = XMT_ACCOUNT_UNKNOWN;

bool g_authorized      = false;
bool g_admin_approved  = false;
bool g_live_approved   = false;
bool g_trading_enabled = false;

bool g_initialized = false;

datetime g_last_heartbeat = 0;
datetime g_last_scan      = 0;

string g_status_message = "Initializing";

// Modular subsystem state
SXmtConfig      g_config;
SXmtRiskProfile g_risk_profile;

// ==================================================================
// LOGGING
// ==================================================================

void XMT_Log(const string level, const string message)
{
   PrintFormat(
      "[XMT][%s][%s][Login:%I64d] %s",
      level,
      InpInstanceId,
      AccountInfoInteger(ACCOUNT_LOGIN),
      message
   );
}

// ==================================================================
// ACCOUNT IDENTITY
// ==================================================================

ENUM_XMT_ACCOUNT_ENVIRONMENT XMT_GetAccountEnvironment()
{
   ENUM_ACCOUNT_TRADE_MODE mode =
      (ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE);

   switch(mode)
   {
      case ACCOUNT_TRADE_MODE_DEMO:
         return XMT_ACCOUNT_DEMO;

      case ACCOUNT_TRADE_MODE_REAL:
         return XMT_ACCOUNT_REAL;

      case ACCOUNT_TRADE_MODE_CONTEST:
         return XMT_ACCOUNT_CONTEST;

      default:
         return XMT_ACCOUNT_UNKNOWN;
   }
}

bool XMT_ValidateAccountIdentity()
{
   long login    = AccountInfoInteger(ACCOUNT_LOGIN);
   string server = AccountInfoString(ACCOUNT_SERVER);

   if(login <= 0)
   {
      XMT_Log("ERROR", "Invalid MT5 account login.");
      return false;
   }

   if(InpExpectedLogin > 0 && login != InpExpectedLogin)
   {
      XMT_Log("ERROR", "Account login does not match assignment.");
      return false;
   }

   if(InpExpectedServer != "" && server != InpExpectedServer)
   {
      XMT_Log("ERROR", "Broker server does not match assignment.");
      return false;
   }

   g_account_environment = XMT_GetAccountEnvironment();

   if(g_account_environment == XMT_ACCOUNT_UNKNOWN)
   {
      XMT_Log("ERROR", "Unable to determine account environment.");
      return false;
   }

   XMT_Log(
      "INFO",
      StringFormat(
         "Account identity verified. Server=%s Environment=%d",
         server,
         (int)g_account_environment
      )
   );

   return true;
}

// ==================================================================
// RUNTIME SAFETY
// ==================================================================

void XMT_SetState(const ENUM_XMT_RUNTIME_STATE new_state, const string message)
{
   g_runtime_state  = new_state;
   g_status_message = message;

   XMT_Log("STATE", message);
}

bool XMT_TradingPreconditions()
{
   if(!InpEnableTrading)
      return false;

   if(!g_authorized)
      return false;

   if(!g_admin_approved)
      return false;

   if(!g_trading_enabled)
      return false;

   if(g_account_environment == XMT_ACCOUNT_REAL &&
      InpRequireExplicitLiveApproval &&
      !g_live_approved)
   {
      return false;
   }

   if(g_selected_strategy == XMT_STRATEGY_NONE)
      return false;

   if(!TerminalInfoInteger(TERMINAL_CONNECTED))
      return false;

   if(!MQLInfoInteger(MQL_TRADE_ALLOWED))
      return false;

   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
      return false;

   return true;
}

// ==================================================================
// MONITORING
// ==================================================================

void XMT_UpdateMonitoring()
{
   if(!InpEnableMonitoring)
      return;

   double balance     = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity      = AccountInfoDouble(ACCOUNT_EQUITY);
   double margin      = AccountInfoDouble(ACCOUNT_MARGIN);
   double free_margin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);

   XMT_Log(
      "MONITOR",
      StringFormat(
         "State=%d Strategy=%d Balance=%.2f Equity=%.2f Margin=%.2f FreeMargin=%.2f TradingEnabled=%s",
         (int)g_runtime_state,
         (int)g_selected_strategy,
         balance,
         equity,
         margin,
         free_margin,
         g_trading_enabled ? "true" : "false"
      )
   );

   XMT_SendHeartbeat(
      InpControlPlaneUrl,
      InpWorkerId,
      InpWorkerSecret,
      InpInstanceId,
      (int)g_runtime_state,
      (int)g_selected_strategy,
      balance,
      equity,
      margin,
      free_margin,
      g_trading_enabled
   );
}

// ==================================================================
// MARKET SCANNER FOUNDATION
// ==================================================================

void XMT_ScanSymbols()
{
   if(!InpEnableMarketScanner)
      return;

   int total = SymbolsTotal(true);
   int limit = MathMin(total, InpMaximumSymbols);

   for(int i = 0; i < limit; i++)
   {
      string symbol = SymbolName(i, true);
      if(symbol == "")
         continue;

      long trade_mode = 0;
      if(!SymbolInfoInteger(symbol, SYMBOL_TRADE_MODE, trade_mode))
         continue;

      if(trade_mode == SYMBOL_TRADE_MODE_DISABLED)
         continue;

      MqlTick tick;
      if(!SymbolInfoTick(symbol, tick))
         continue;

      if(tick.bid <= 0 || tick.ask <= 0)
         continue;

      // Market discovery and diagnostics
      XMT_Log(
         "SCAN",
         StringFormat(
            "Symbol=%s Bid=%.*f Ask=%.*f",
            symbol,
            (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS),
            tick.bid,
            (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS),
            tick.ask
         )
      );
   }
}

// ==================================================================
// SERVER-SIDE AUTHORIZATION SYNC
// ==================================================================

void XMT_CheckAuthorization()
{
   if(!InpRequireAdminAuthorization)
      return;

   SXmtAuthResponse auth;
   if(XMT_FetchServerAuthorization(
         InpControlPlaneUrl,
         InpWorkerId,
         InpWorkerSecret,
         InpInstanceId,
         AccountInfoInteger(ACCOUNT_LOGIN),
         AccountInfoString(ACCOUNT_SERVER),
         (int)g_account_environment,
         auth
      ))
   {
      g_authorized        = auth.authorized;
      g_admin_approved    = auth.adminApproved;
      g_live_approved     = auth.liveApproved;
      g_trading_enabled   = auth.tradingEnabled;
      g_selected_strategy = (ENUM_XMT_STRATEGY)auth.selectedStrategy;
      g_risk_profile      = auth.riskProfile;
      g_config            = auth.config;

      if(auth.revoked)
      {
         g_trading_enabled = false;
         XMT_SetState(XMT_STATE_REVOKED, "Authorization revoked by administrator.");
         return;
      }

      if(auth.paused)
      {
         g_trading_enabled = false;
         XMT_SetState(XMT_STATE_PAUSED, "EA paused by administrator.");
         return;
      }

      if(!g_authorized || !g_admin_approved)
      {
         g_trading_enabled = false;
         XMT_SetState(XMT_STATE_WAITING_AUTHORIZATION, "Waiting for server-side admin authorization.");
         return;
      }

      if(g_account_environment == XMT_ACCOUNT_REAL && InpRequireExplicitLiveApproval && !g_live_approved)
      {
         g_trading_enabled = false;
         XMT_SetState(XMT_STATE_MONITORING, "Live trading requires explicit admin approval (monitoring only).");
         return;
      }

      XMT_SetState(XMT_STATE_MONITORING, "Authorized and active.");
      return;
   }

   // Fail-closed: if control-plane is unreachable, deny self-authorization
   g_authorized      = false;
   g_admin_approved  = false;
   g_live_approved   = false;
   g_trading_enabled = false;
   XMT_SetState(XMT_STATE_WAITING_AUTHORIZATION, "Waiting for server-side admin authorization.");
}

// ==================================================================
// INITIALIZATION
// ==================================================================

int OnInit()
{
   XMT_SetState(XMT_STATE_INITIALIZING, "Starting XMT Configurable EA.");

   if(InpInstanceId == "")
   {
      XMT_Log("ERROR", "Instance ID is required.");
      return INIT_PARAMETERS_INCORRECT;
   }

   if(InpTimerSeconds < 1)
   {
      XMT_Log("ERROR", "Timer interval must be at least one second.");
      return INIT_PARAMETERS_INCORRECT;
   }

   if(InpMaximumSymbols < 1)
   {
      XMT_Log("ERROR", "Maximum symbols must be positive.");
      return INIT_PARAMETERS_INCORRECT;
   }

   if(!XMT_ValidateAccountIdentity())
   {
      XMT_SetState(XMT_STATE_ERROR, "Account identity verification failed.");
      return INIT_FAILED;
   }

   g_trade.SetExpertMagicNumber(InpMagicNumber);
   g_trade.SetAsyncMode(false);

   if(!EventSetTimer(InpTimerSeconds))
   {
      XMT_Log("ERROR", "Unable to initialize MT5 timer.");
      return INIT_FAILED;
   }

   g_selected_strategy = XMT_STRATEGY_NONE;
   XMT_CheckAuthorization();
   g_initialized = true;

   XMT_Log("INFO", "EA initialized successfully. Trading remains disabled until server authorization.");
   return INIT_SUCCEEDED;
}

// ==================================================================
// TIMER
// ==================================================================

void OnTimer()
{
   if(!g_initialized)
      return;

   if(!XMT_ValidateAccountIdentity())
   {
      XMT_SetState(XMT_STATE_ERROR, "Account identity changed or failed validation.");
      g_trading_enabled = false;
      g_authorized      = false;
      return;
   }

   XMT_CheckAuthorization();
   XMT_UpdateMonitoring();
   XMT_ScanSymbols();

   g_last_heartbeat = TimeCurrent();
   g_last_scan      = TimeCurrent();
}

// ==================================================================
// TICK
// ==================================================================

void OnTick()
{
   if(!g_initialized)
      return;

   if(!XMT_TradingPreconditions())
      return;

   // Evaluate strategy signal via modular Strategy + Risk + Execution pipeline
   XMT_ControllerProcessTick(
      g_trade,
      InpMagicNumber,
      (int)g_selected_strategy,
      g_config,
      g_risk_profile
   );
}

// ==================================================================
// TRADE TRANSACTION
// ==================================================================

void OnTradeTransaction(
   const MqlTradeTransaction &trans,
   const MqlTradeRequest &request,
   const MqlTradeResult &result
)
{
   if(!g_initialized)
      return;

   XMT_Log(
      "TRADE_EVENT",
      StringFormat(
         "Transaction type=%d Order=%I64u Deal=%I64u",
         (int)trans.type,
         trans.order,
         trans.deal
      )
   );

   XMT_ReportTradeTransaction(
      InpControlPlaneUrl,
      InpWorkerId,
      InpWorkerSecret,
      InpInstanceId,
      trans,
      request,
      result
   );
}

// ==================================================================
// DEINITIALIZATION
// ==================================================================

void OnDeinit(const int reason)
{
   EventKillTimer();
   g_trading_enabled = false;
   g_initialized     = false;

   XMT_Log(
      "INFO",
      StringFormat("EA stopped. Reason=%d", reason)
   );
}
//+------------------------------------------------------------------+
