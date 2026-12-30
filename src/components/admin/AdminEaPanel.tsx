import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  Bot,
  CheckCircle2,
  Cpu,
  Edit3,
  Eye,
  Lock,
  OctagonAlert,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Server,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';

interface StrategyRecord {
  id: string;
  code: string;
  numericCode: number;
  name: string;
  description: string;
  baseEngine: 'NONE' | 'TREND' | 'BREAKOUT' | 'MEAN_REVERSION' | 'MOMENTUM';
  timeframe: string;
  allowedSymbols: string[];
  parameters: Record<string, any>;
  riskDefaults: Record<string, any>;
  isActive: boolean;
  isSystem?: boolean;
  classification?: 'ELIGIBLE' | 'TESTING' | 'PAUSED' | 'REJECTED' | 'INSUFFICIENT_EVIDENCE';
  liveApproved?: boolean;
  validationStatusReason?: string;
  rankingScore?: number;
}

interface StrategyRankingEntry {
  rank: number;
  strategy: StrategyRecord;
  evaluation: {
    id: string;
    symbolsTested: string[];
    timeframe: string;
    dataSource: string;
    barsAnalyzed: number;
    spreadPoints: number;
    commissionPerLotUsd: number;
    slippagePoints: number;
    backtestTrades: number;
    backtestWinRate: number;
    backtestProfitFactor: number;
    backtestNetProfit: number;
    backtestExpectancy: number;
    backtestMaxDrawdownPct: number;
    backtestAvgTradesPerWeek: number;
    oosTrades: number;
    oosWinRate: number;
    oosProfitFactor: number;
    oosNetProfit: number;
    oosExpectancy: number;
    oosMaxDrawdownPct: number;
    demoTrades: number;
    demoStartAt?: string | null;
    demoDaysCompleted: number;
    demoHoursCompleted: number;
    demoRequiredHours: number;
    demoRemainingHours: number;
    demoTimerValid: boolean;
    demoTimerResetReason: string | null;
    demoExecutionSources: string[];
    demoWinRate: number;
    demoProfitFactor: number;
    demoNetProfit: number;
    demoExpectancy: number;
    demoMaxDrawdownPct: number;
    liveTrades: number;
    liveNetProfit: number;
    liveProfitFactor: number;
    liveMaxDrawdownPct: number;
    consistencyScore: number;
    compositeScore: number;
    regimeBreakdown: Record<
      'trending' | 'ranging' | 'volatile',
      { regime: string; trades: number; winRate: number; profitFactor: number; netProfit: number; expectancy: number }
    >;
    perUserMetrics: Array<{
      userId: string;
      userEmail: string;
      brokerAccountId: string;
      accountNumber: string;
      actualAccountType: string;
      trades: number;
      winRate: number;
      netProfit: number;
      profitFactor: number;
      expectancy: number;
      maxDrawdownPct: number;
    }>;
    screeningChecks: {
      minTrades200: boolean;
      profitFactorAbove130: boolean;
      maxDrawdownBelow15: boolean;
      positiveNetExpectancy: boolean;
      positiveOutOfSample: boolean;
      forwardDemo48Hours: boolean;
      winRateThresholdImposed: false;
    };
    classification: 'ELIGIBLE' | 'TESTING' | 'PAUSED' | 'REJECTED' | 'INSUFFICIENT_EVIDENCE';
    reasons: string[];
    disclaimer: string;
    evaluatedAt: string;
  } | null;
  classification: 'ELIGIBLE' | 'TESTING' | 'PAUSED' | 'REJECTED' | 'INSUFFICIENT_EVIDENCE';
  liveApproved: boolean;
  canAssignToReal: boolean;
  compositeScore: number;
  unacknowledgedAlerts: number;
}

interface StrategyAlertItem {
  id: string;
  strategyCode: string;
  severity: 'info' | 'warn' | 'critical';
  alertType: string;
  message: string;
  acknowledged: boolean;
  createdAt: string;
}

interface AdminEaOverview {
  registry: any[];
  ex4Verification: {
    verified: boolean;
    name: string;
    binaryFilename: string;
    sha256: string;
    byteSize: number;
    headerValid: boolean;
    error: string | null;
  } | null;
  mq5Verification?: {
    verified: boolean;
    name: string;
    sourceFilename: string;
    sha256: string;
    byteSize: number;
    error: string | null;
  } | null;
  strategies?: StrategyRecord[];
  strategyRankings?: StrategyRankingEntry[];
  strategyAlerts?: StrategyAlertItem[];
  strategyDisclaimer?: string;
  instances?: any[];
  authorizations?: any[];
  heartbeats?: any[];
  tradeEvents?: any[];
  strategyEngineStatus?: {
    checkedAssignments: number;
    evaluatedAccounts: number;
    tradesExecuted: number;
    trailingUpdates: number;
    skippedReasons: Array<{ accountId: string; reason: string }>;
    errors: Array<{ accountId: string; error: string }>;
    durationMs: number;
    ranAt: string;
  } | null;
  metaApiConfigured?: boolean;
  persistentStrategyWorker?: {
    configuredCount: number;
    onlineCount: number;
    online: boolean;
    workers: Array<{
      id: string;
      workerKey: string;
      hostname: string;
      region: string;
      status: string;
      activeTerminals: number;
      lastHeartbeatAt: string | null;
    }>;
  };
  workers: any[];
  assignments: any[];
  configurations: any[];
  riskSettings: any[];
  deployments: any[];
  logs: any[];
  accounts: any[];
  users: any[];
}

const CLASSIFICATION_BADGE: Record<
  'ELIGIBLE' | 'TESTING' | 'PAUSED' | 'REJECTED' | 'INSUFFICIENT_EVIDENCE',
  string
> = {
  ELIGIBLE: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  TESTING: 'bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300',
  INSUFFICIENT_EVIDENCE: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  PAUSED: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  REJECTED: 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300',
};

const BASE_ENGINES = ['TREND', 'BREAKOUT', 'MEAN_REVERSION', 'MOMENTUM'] as const;

export const AdminEaPanel: React.FC = () => {
  const { adminToken, apiFetch } = useTerminal();

  const [data, setData] = useState<AdminEaOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [tickLoading, setTickLoading] = useState(false);
  const [evaluatingCode, setEvaluatingCode] = useState<string | null>(null);
  const [inspectRanking, setInspectRanking] = useState<StrategyRankingEntry | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Assign EA / Strategy form state
  const [assignUserId, setAssignUserId] = useState('');
  const [assignAccountId, setAssignAccountId] = useState('');
  const [assignEaId, setAssignEaId] = useState('XMT_CONFIGURABLE_MT5');
  const [assignStrategy, setAssignStrategy] = useState('TREND');
  const [assignPresetName, setAssignPresetName] = useState('Demo_Conservative');
  const [assignEngine, setAssignEngine] = useState<'AUTO' | 'BACKEND_METAAPI' | 'METAAPI_G1' | 'WINDOWS_VPS'>('AUTO');
  const [assignWorkerId, setAssignWorkerId] = useState('');
  const [assignSymbol, setAssignSymbol] = useState('EURUSD');
  const [assignTimeframe, setAssignTimeframe] = useState('M5');
  const [compatibility, setCompatibility] = useState<any>(null);

  // Strategy CRUD modal
  const [strategyModalOpen, setStrategyModalOpen] = useState(false);
  const [editingStrategyCode, setEditingStrategyCode] = useState<string | null>(null);
  const [strategyForm, setStrategyForm] = useState({
    code: '',
    name: '',
    description: '',
    baseEngine: 'TREND' as 'TREND' | 'BREAKOUT' | 'MEAN_REVERSION' | 'MOMENTUM',
    timeframe: 'M5',
    allowedSymbols: 'EURUSD, GBPUSD, XAUUSD',
    lotSize: 0.05,
    stopLossPoints: 180,
    takeProfitPoints: 320,
    trailingStopPoints: 80,
    isActive: true,
  });

  // Upload EX4 / EX5 modal
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadForm, setUploadForm] = useState({
    filename: '',
    contentBase64: '',
    name: '',
    version: '1.0',
    description: '',
    defaultTimeframe: 'M5',
    requiresDll: false,
  });

  // Register worker form
  const [workerModalOpen, setWorkerModalOpen] = useState(false);
  const [workerForm, setWorkerForm] = useState({
    workerKey: 'win-vps-01',
    hostname: 'MT4-VPS-LONDON-01',
    region: 'London-LD4',
    mt4TerminalPath: 'C:\\Program Files (x86)\\MetaTrader 4\\terminal.exe',
    mt4DataDir: 'C:\\MT4Data',
    osVersion: 'Windows Server 2022',
  });

  // Config modal
  const [configAssignment, setConfigAssignment] = useState<any>(null);
  const [configPresetName, setConfigPresetName] = useState('XMT_Scalper_v3_Custom');
  const [configUseDefaults, setConfigUseDefaults] = useState(true);
  const [configParamsJson, setConfigParamsJson] = useState('{}');

  // Risk modal
  const [riskAccount, setRiskAccount] = useState<any>(null);
  const [riskForm, setRiskForm] = useState({
    maxLotSize: 1.0,
    maxOpenPositions: 5,
    maxDailyLoss: 500,
    maxDrawdownPct: 15,
    maxSpreadPoints: 30,
    sessionStartUtc: '00:00',
    sessionEndUtc: '23:59',
    emergencyStop: false,
  });

  const loadOverview = useCallback(async () => {
    if (!adminToken) return;
    setLoading(true);
    try {
      const res = await apiFetch('/api/admin/ea/overview', {}, true);
      if (res.ok) {
        const json = (await res.json()) as AdminEaOverview;
        setData(json);
        if (!assignUserId && json.users.length > 0) {
          setAssignUserId(json.users[0].id);
        }
      }
    } catch {
      setErrorMsg('Failed to load EA & Strategy Engine overview.');
    } finally {
      setLoading(false);
    }
  }, [adminToken, apiFetch, assignUserId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const strategyOptions = useMemo(() => {
    const list = data?.strategies ?? [];
    if (list.length === 0) {
      return [
        { code: 'NONE', name: 'None (Monitoring Only)', isActive: true },
        { code: 'TREND', name: 'EMA Trend Continuation', isActive: true },
        { code: 'BREAKOUT', name: 'Donchian Volatility Breakout', isActive: true },
        { code: 'MEAN_REVERSION', name: 'RSI Mean Reversion', isActive: true },
        { code: 'MOMENTUM', name: 'RSI + EMA Momentum Impulse', isActive: true },
      ];
    }
    return list;
  }, [data?.strategies]);

  const userAccounts = useMemo(() => {
    if (!data || !assignUserId) return [];
    return data.accounts.filter((a) => a.userId === assignUserId);
  }, [data, assignUserId]);

  useEffect(() => {
    if (userAccounts.length > 0 && !userAccounts.some((a) => a.id === assignAccountId)) {
      setAssignAccountId(userAccounts[0].id);
    } else if (userAccounts.length === 0) {
      setAssignAccountId('');
    }
  }, [userAccounts, assignAccountId]);

  useEffect(() => {
    const selectedAcc = userAccounts.find((a) => a.id === assignAccountId);
    if (!selectedAcc || assignEngine === 'BACKEND_METAAPI') return;
    const currentEa = data?.registry?.find(
      (e) => e.id === assignEaId || e.code === assignEaId
    );
    if (currentEa && currentEa.platform === selectedAcc.platform) {
      return;
    }
    if (selectedAcc.platform === 'mt5') {
      setAssignEaId('XMT_CONFIGURABLE_MT5');
      setAssignTimeframe('M5');
      setAssignPresetName('Demo_Conservative');
    } else {
      setAssignEaId('XMT_SCALPER_V3');
      setAssignTimeframe('M1');
      setAssignPresetName('XMT_Scalper_v3_Default');
    }
  }, [assignAccountId, assignEngine, assignEaId, data?.registry, userAccounts]);

  useEffect(() => {
    if (!assignAccountId || !adminToken) {
      setCompatibility(null);
      return;
    }
    if (assignEngine === 'BACKEND_METAAPI' && !assignEaId) {
      setCompatibility({
        compatible: true,
        selectedEngine: 'BACKEND_METAAPI',
        reason: 'Backend Strategy Engine evaluates live market candles and executes via MetaApi / account adapter without an external EA binary.',
      });
      return;
    }
    const qs = new URLSearchParams({ accountId: assignAccountId, eaId: assignEaId || 'XMT_CONFIGURABLE_MT5' });
    if (assignEngine !== 'AUTO') qs.set('preferredEngine', assignEngine);
    void apiFetch(`/api/admin/ea/compatibility?${qs.toString()}`, {}, true)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setCompatibility(d?.compatibility ?? null))
      .catch(() => setCompatibility(null));
  }, [assignAccountId, assignEaId, assignEngine, adminToken, apiFetch]);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await apiFetch(
      '/api/admin/ea/assignments',
      {
        method: 'POST',
        body: JSON.stringify({
          userId: assignUserId,
          brokerAccountId: assignAccountId,
          eaId: assignEngine === 'BACKEND_METAAPI' && !assignEaId ? null : assignEaId || null,
          executionEngine: assignEngine === 'AUTO' ? undefined : assignEngine,
          workerId: assignWorkerId || null,
          symbol: assignSymbol,
          timeframe: assignTimeframe,
          selectedStrategy: assignStrategy,
          presetName: assignPresetName,
        }),
      },
      true
    );
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to assign strategy / EA.');
      return;
    }
    setStatusMsg(
      `Assigned (${json.assignment.executionEngine}, strategy=${json.assignment.selectedStrategy}). Status starts INACTIVE until explicitly activated.`
    );
    await loadOverview();
  };

  const triggerLifecycle = async (assignmentId: string, action: 'activate' | 'pause' | 'resume' | 'revoke' | 'emergency-stop') => {
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await apiFetch(
      `/api/admin/ea/assignments/${assignmentId}/${action}`,
      { method: 'POST', body: JSON.stringify({ closeOpenPositions: action === 'emergency-stop' }) },
      true
    );
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || `Failed action: ${action}`);
      return;
    }
    setStatusMsg(json.message || `Executed '${action}' on assignment.`);
    await loadOverview();
  };

  const toggleTradingPermission = async (assignmentId: string, nextEnabled: boolean) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await apiFetch(
      `/api/admin/ea/assignments/${assignmentId}/trading-permission`,
      { method: 'POST', body: JSON.stringify({ tradingEnabled: nextEnabled }) },
      true
    );
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to update auto-trading permission.');
      return;
    }
    setStatusMsg(
      nextEnabled
        ? 'Automated trading permission ENABLED for this account.'
        : 'Automated trading permission DISABLED (user retains full manual MT5 trading).'
    );
    await loadOverview();
  };

  const runStrategyTickNow = async () => {
    setTickLoading(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch('/api/admin/ea/engine/run-tick', { method: 'POST' }, true);
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Failed to run strategy tick.');
      } else {
        const s = json.summary;
        setStatusMsg(
          `Strategy tick completed in ${s.durationMs}ms: evaluated=${s.evaluatedAccounts}, opened=${s.tradesExecuted}, trailing=${s.trailingUpdates}.`
        );
        await loadOverview();
      }
    } finally {
      setTickLoading(false);
    }
  };

  const evaluateAllStrategies = async () => {
    setEvaluatingCode('ALL');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch('/api/admin/ea/strategies/evaluate-all', { method: 'POST' }, true);
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Failed to evaluate strategies.');
      } else {
        setStatusMsg(
          `Evaluated ${json.evaluations?.length ?? 0} strategies across historical backtest, out-of-sample, and forward demo data.`
        );
        await loadOverview();
      }
    } finally {
      setEvaluatingCode(null);
    }
  };

  const evaluateSingleStrategy = async (code: string) => {
    setEvaluatingCode(code);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch(
        `/api/admin/ea/strategies/${encodeURIComponent(code)}/evaluate`,
        { method: 'POST' },
        true
      );
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || `Failed to evaluate ${code}.`);
      } else {
        setStatusMsg(
          `Evaluated ${code}: ${json.evaluation.classification} (Score ${json.evaluation.compositeScore}/100, IS ${json.evaluation.backtestTrades} trades).`
        );
        await loadOverview();
      }
    } finally {
      setEvaluatingCode(null);
    }
  };

  const toggleStrategyLiveApproval = async (code: string, currentlyApproved: boolean) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const endpoint = currentlyApproved ? 'live-revoke' : 'live-approve';
    const res = await apiFetch(
      `/api/admin/ea/strategies/${encodeURIComponent(code)}/${endpoint}`,
      { method: 'POST' },
      true
    );
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || `Failed to ${endpoint} strategy ${code}.`);
      return;
    }
    setStatusMsg(
      currentlyApproved
        ? `Revoked live-trading approval for ${code}.`
        : `Approved ${code} for live real-account assignment.`
    );
    await loadOverview();
  };

  const toggleStrategyPause = async (code: string, isPaused: boolean) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const endpoint = isPaused ? 'resume' : 'pause';
    const res = await apiFetch(
      `/api/admin/ea/strategies/${encodeURIComponent(code)}/${endpoint}`,
      { method: 'POST', body: JSON.stringify({}) },
      true
    );
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || `Failed to ${endpoint} strategy ${code}.`);
      return;
    }
    setStatusMsg(
      isPaused
        ? `Resumed & re-evaluated ${code} (${json.evaluation?.classification ?? 'updated'}).`
        : `Paused ${code} and halted real-account automated execution.`
    );
    await loadOverview();
  };

  const acknowledgeAlert = async (alertId: string) => {
    const res = await apiFetch(`/api/admin/ea/alerts/${encodeURIComponent(alertId)}/acknowledge`, { method: 'POST' }, true);
    if (res.ok) {
      await loadOverview();
    }
  };

  const openCreateStrategy = () => {
    setEditingStrategyCode(null);
    setStrategyForm({
      code: '',
      name: '',
      description: '',
      baseEngine: 'TREND',
      timeframe: 'M5',
      allowedSymbols: 'EURUSD, GBPUSD, XAUUSD',
      lotSize: 0.05,
      stopLossPoints: 180,
      takeProfitPoints: 320,
      trailingStopPoints: 80,
      isActive: true,
    });
    setStrategyModalOpen(true);
  };

  const openEditStrategy = (s: StrategyRecord) => {
    setEditingStrategyCode(s.code);
    setStrategyForm({
      code: s.code,
      name: s.name,
      description: s.description || '',
      baseEngine: s.baseEngine === 'NONE' ? 'TREND' : s.baseEngine,
      timeframe: s.timeframe || 'M5',
      allowedSymbols: (s.allowedSymbols ?? []).join(', '),
      lotSize: Number(s.parameters?.lotSize ?? 0.05),
      stopLossPoints: Number(s.parameters?.stopLossPoints ?? 180),
      takeProfitPoints: Number(s.parameters?.takeProfitPoints ?? 320),
      trailingStopPoints: Number(s.parameters?.trailingStopPoints ?? 80),
      isActive: s.isActive,
    });
    setStrategyModalOpen(true);
  };

  const saveStrategy = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const allowedSymbols = strategyForm.allowedSymbols
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const payload = {
      ...(editingStrategyCode ? {} : { code: strategyForm.code.trim().toUpperCase() }),
      name: strategyForm.name.trim(),
      description: strategyForm.description.trim(),
      baseEngine: strategyForm.baseEngine,
      timeframe: strategyForm.timeframe,
      allowedSymbols,
      parameters: {
        lotSize: Number(strategyForm.lotSize),
        stopLossPoints: Number(strategyForm.stopLossPoints),
        takeProfitPoints: Number(strategyForm.takeProfitPoints),
        trailingStopPoints: Number(strategyForm.trailingStopPoints),
      },
      isActive: strategyForm.isActive,
    };

    const url = editingStrategyCode
      ? `/api/admin/ea/strategies/${encodeURIComponent(editingStrategyCode)}`
      : '/api/admin/ea/strategies';
    const res = await apiFetch(
      url,
      { method: editingStrategyCode ? 'PATCH' : 'POST', body: JSON.stringify(payload) },
      true
    );
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to save strategy.');
      return;
    }
    setStrategyModalOpen(false);
    setStatusMsg(editingStrategyCode ? `Updated strategy ${editingStrategyCode}.` : `Created strategy ${json.strategy.code}.`);
    await loadOverview();
  };

  const handleUploadFileSelect = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      const b64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      setUploadForm((prev) => ({
        ...prev,
        filename: file.name,
        contentBase64: b64,
        name: prev.name || file.name.replace(/\.(ex4|ex5)$/i, ''),
      }));
    };
    reader.readAsDataURL(file);
  };

  const submitEaUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await apiFetch(
      '/api/admin/ea/registry/upload',
      { method: 'POST', body: JSON.stringify(uploadForm) },
      true
    );
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to upload EA binary.');
      return;
    }
    setUploadModalOpen(false);
    setUploadForm({
      filename: '',
      contentBase64: '',
      name: '',
      version: '1.0',
      description: '',
      defaultTimeframe: 'M5',
      requiresDll: false,
    });
    setStatusMsg(`Uploaded & verified ${json.ea.name} (${json.ea.binaryFormat.toUpperCase()} · hosting: ${json.ea.compatibleHosting}).`);
    await loadOverview();
  };

  const updateStrategy = async (assignmentId: string, selectedStrategy: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await apiFetch(
      `/api/admin/ea/assignments/${assignmentId}/strategy`,
      { method: 'PUT', body: JSON.stringify({ selectedStrategy }) },
      true
    );
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to update strategy.');
      return;
    }
    setStatusMsg(`Updated account strategy to ${selectedStrategy}.`);
    await loadOverview();
  };

  const toggleLiveApproval = async (assignmentId: string, currentlyApproved: boolean) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const action = currentlyApproved ? 'revoke-live' : 'approve-live';
    const res = await apiFetch(`/api/admin/ea/assignments/${assignmentId}/${action}`, { method: 'POST' }, true);
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || `Failed to ${action}.`);
      return;
    }
    setStatusMsg(currentlyApproved ? 'Live trading approval revoked (monitoring-only).' : 'Explicit Live Trading Approval granted.');
    await loadOverview();
  };

  const openConfigEditor = (assignment: any) => {
    const existing = data?.configurations.find((c) => c.assignmentId === assignment.id);
    setConfigAssignment(assignment);
    setConfigPresetName(existing?.presetName ?? 'XMT_Scalper_v3_Custom');
    setConfigUseDefaults(existing?.useEx4Defaults ?? true);
    setConfigParamsJson(JSON.stringify(existing?.parameters ?? {}, null, 2));
  };

  const saveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configAssignment) return;
    setErrorMsg(null);
    try {
      const parsed = JSON.parse(configParamsJson || '{}');
      const res = await apiFetch(
        `/api/admin/ea/configurations/${configAssignment.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            presetName: configPresetName,
            useEx4Defaults: configUseDefaults,
            parameters: parsed,
          }),
        },
        true
      );
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Failed to save configuration.');
        return;
      }
      setConfigAssignment(null);
      setStatusMsg('Saved EA preset / strategy parameters.');
      await loadOverview();
    } catch {
      setErrorMsg('Parameters must be valid JSON.');
    }
  };

  const openRiskEditor = (assignment: any) => {
    const existing = data?.riskSettings.find((r) => r.brokerAccountId === assignment.brokerAccountId);
    setRiskAccount(assignment);
    setRiskForm({
      maxLotSize: existing?.maxLotSize ?? 1.0,
      maxOpenPositions: existing?.maxOpenPositions ?? 5,
      maxDailyLoss: existing?.maxDailyLoss ?? 500,
      maxDrawdownPct: existing?.maxDrawdownPct ?? 15,
      maxSpreadPoints: existing?.maxSpreadPoints ?? 30,
      sessionStartUtc: existing?.sessionStartUtc ?? '00:00',
      sessionEndUtc: existing?.sessionEndUtc ?? '23:59',
      emergencyStop: existing?.emergencyStop ?? false,
    });
  };

  const saveRisk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!riskAccount) return;
    setErrorMsg(null);
    const res = await apiFetch(
      `/api/admin/ea/risk/${riskAccount.brokerAccountId}`,
      { method: 'PUT', body: JSON.stringify(riskForm) },
      true
    );
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to update risk settings.');
      return;
    }
    setRiskAccount(null);
    setStatusMsg('Updated per-account risk guard rules.');
    await loadOverview();
  };

  const ex4 = data?.ex4Verification;
  const mq5 = data?.mq5Verification;
  const engineStatus = data?.strategyEngineStatus;

  return (
    <div className="space-y-4">
      {(statusMsg || errorMsg) && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center justify-between ${
            errorMsg
              ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
              : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          <span>{errorMsg || statusMsg}</span>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setStatusMsg(null);
            }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Strategy Deterioration & Risk Breach Alerts */}
      {(data?.strategyAlerts ?? []).filter((a) => !a.acknowledged).length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-3 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Strategy Deterioration & Risk Alerts (
              {(data?.strategyAlerts ?? []).filter((a) => !a.acknowledged).length} unacknowledged)
            </span>
          </div>
          <div className="space-y-1.5">
            {(data?.strategyAlerts ?? [])
              .filter((a) => !a.acknowledged)
              .slice(0, 5)
              .map((al) => (
                <div
                  key={al.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white/80 dark:bg-slate-900/70 rounded-lg px-3 py-2 border border-amber-200/70 dark:border-amber-900/60"
                >
                  <div className="min-w-0">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase mr-2 ${
                        al.severity === 'critical'
                          ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                      }`}
                    >
                      {al.strategyCode} · {al.alertType}
                    </span>
                    <span className="text-slate-700 dark:text-slate-200">{al.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => acknowledgeAlert(al.id)}
                    className="px-2 py-1 rounded bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-[10px] font-semibold shrink-0"
                  >
                    Acknowledge
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Backend Automated Strategy Engine & Central MetaApi Status */}
      <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <Cpu className="w-4 h-4 text-[#1E88E5]" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Backend MetaApi Strategy Engine
            </h2>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                data?.metaApiConfigured
                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
              }`}
            >
              {data?.metaApiConfigured ? 'Central METAAPI_TOKEN Configured' : 'METAAPI_TOKEN Not Set'}
            </span>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                data?.persistentStrategyWorker?.online
                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {data?.persistentStrategyWorker?.online
                ? `Persistent Worker Online (${data.persistentStrategyWorker.onlineCount})`
                : 'Persistent Worker Offline / Standby'}
            </span>
          </div>
          <div className="text-[11px] font-mono-num text-slate-500">
            Checked: {engineStatus?.checkedAssignments ?? 0} · Evaluated: {engineStatus?.evaluatedAccounts ?? 0} · Trades Opened: {engineStatus?.tradesExecuted ?? 0} · Last Run:{' '}
            {engineStatus?.ranAt ? new Date(engineStatus.ranAt).toLocaleTimeString() : 'Never'}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={runStrategyTickNow}
            disabled={tickLoading}
            className="px-3 py-2 bg-[#1E88E5] disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            {tickLoading ? 'Running...' : 'Run Strategy Tick'}
          </button>
          <button
            type="button"
            onClick={() => loadOverview()}
            className="px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Dual Engine Integrity Cards: MT4 EX4 & Native MT5 MQL5 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-[#1E88E5]" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                XMT Configurable EA (MT5) — Native MQL5
              </h2>
            </div>
            {mq5?.verified ? (
              <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold uppercase">
                Verified · Per-Account /portable
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold uppercase">
                Source Check Pending
              </span>
            )}
          </div>
          <div className="text-[11px] font-mono-num text-slate-500 break-all">
            File: {mq5?.sourceFilename ?? 'XMT_Configurable_EA.mq5'} · Size: {mq5?.byteSize ?? 0} bytes · SHA-256:{' '}
            {mq5?.sha256 ? mq5.sha256.slice(0, 24) + '...' : 'unavailable'}
          </div>
        </div>

        <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Bot className="w-4 h-4 text-[#1E88E5]" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                XMT Scalper EA v3.0 — MT4 EX4 Binary
              </h2>
              {ex4?.verified ? (
                <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold uppercase">
                  SHA-256 Verified
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold uppercase">
                  Integrity Warning
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono-num text-slate-500 truncate">
              {ex4?.binaryFilename ?? 'XMT Scalper EA v3.0.ex4'} · {ex4?.byteSize ?? 0} bytes ·{' '}
              {ex4?.sha256 ? ex4.sha256.slice(0, 20) + '...' : 'unavailable'}
            </div>
          </div>
        </div>
      </div>

      {/* Automatic Strategy Intelligence, Validation & Ranking Dashboard */}
      <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-[#1E88E5]" />
              <span className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-white">
                Strategy Intelligence & Ranking Dashboard
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Multi-stage gate before live approval: {'≥'}200 backtested trades, PF {'>'} 1.30, Max DD {'<'} 15%, positive net expectancy after costs, positive out-of-sample (30%), and 48 consecutive hours (2 days) forward demo. No arbitrary win-rate minimum.
            </p>
          </div>
          <button
            type="button"
            onClick={evaluateAllStrategies}
            disabled={evaluatingCode !== null}
            className="px-3 py-1.5 bg-[#1E88E5] disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
          >
            <BarChart3 className={`w-3.5 h-3.5 ${evaluatingCode === 'ALL' ? 'animate-pulse' : ''}`} />
            {evaluatingCode === 'ALL' ? 'Evaluating All...' : 'Evaluate & Rank All'}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-100 dark:border-slate-800">
              <tr>
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">Strategy</th>
                <th className="px-3 py-2">Classification</th>
                <th className="px-3 py-2">Score</th>
                <th className="px-3 py-2">Backtest (70% IS)</th>
                <th className="px-3 py-2">Out-of-Sample (30%)</th>
                <th className="px-3 py-2">Forward Demo (48h)</th>
                <th className="px-3 py-2">Regimes (T / R / V)</th>
                <th className="px-3 py-2 text-right">Validation & Live Gate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(data?.strategyRankings ?? []).length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-slate-400">
                    Click "Evaluate & Rank All" to run historical backtesting, out-of-sample split, and forward demo verification.
                  </td>
                </tr>
              ) : (
                (data?.strategyRankings ?? []).map((item) => {
                  const ev = item.evaluation;
                  return (
                    <tr key={item.strategy.id} className="align-top">
                      <td className="px-3 py-2.5 font-mono-num font-bold text-slate-500">
                        #{item.rank}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {item.strategy.name}
                        </div>
                        <div className="text-[10px] font-mono-num text-[#1E88E5]">
                          {item.strategy.code} · {item.strategy.baseEngine} · {item.strategy.timeframe}
                        </div>
                        {item.strategy.validationStatusReason && (
                          <div className="text-[10px] text-slate-500 max-w-[240px] mt-0.5">
                            {item.strategy.validationStatusReason}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 space-y-1">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase inline-block ${
                            CLASSIFICATION_BADGE[item.classification]
                          }`}
                        >
                          {item.classification.replace('_', ' ')}
                        </span>
                        <div>
                          {item.liveApproved ? (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold inline-flex items-center gap-1">
                              <ShieldCheck className="w-3 h-3" /> Live Approved
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400 inline-flex items-center gap-1">
                              <Lock className="w-3 h-3" /> Demo Only / Blocked
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono-num">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {item.compositeScore.toFixed(1)}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Cons: {ev ? `${ev.consistencyScore}%` : '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono-num text-[11px]">
                        {ev ? (
                          <>
                            <div>
                              Trades: <strong>{ev.backtestTrades}</strong> · PF:{' '}
                              <strong className={ev.backtestProfitFactor > 1.3 ? 'text-emerald-600' : 'text-red-500'}>
                                {ev.backtestProfitFactor.toFixed(2)}
                              </strong>
                            </div>
                            <div className="text-slate-500">
                              Net: ${ev.backtestNetProfit.toFixed(2)} · Exp: ${ev.backtestExpectancy.toFixed(2)}
                            </div>
                            <div className="text-slate-500">
                              DD:{' '}
                              <span className={ev.backtestMaxDrawdownPct < 15 ? '' : 'text-red-500 font-semibold'}>
                                {ev.backtestMaxDrawdownPct}%
                              </span>{' '}
                              · WR: {ev.backtestWinRate}%
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-400">Not evaluated</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono-num text-[11px]">
                        {ev ? (
                          <>
                            <div>
                              Trades: <strong>{ev.oosTrades}</strong> · PF: {ev.oosProfitFactor.toFixed(2)}
                            </div>
                            <div className={ev.oosNetProfit > 0 ? 'text-emerald-600' : 'text-red-500'}>
                              Net: ${ev.oosNetProfit.toFixed(2)} · Exp: ${ev.oosExpectancy.toFixed(2)}
                            </div>
                            <div className="text-slate-500">DD: {ev.oosMaxDrawdownPct}%</div>
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono-num text-[11px]">
                        {ev ? (
                          <div className="space-y-1 min-w-[140px]">
                            <div>
                              <strong>{(ev.demoHoursCompleted ?? 0).toFixed(1)}h / {ev.demoRequiredHours ?? 48}h</strong> · {ev.demoTrades} tr
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  ev.screeningChecks.forwardDemo48Hours
                                    ? 'bg-emerald-500'
                                    : ev.demoTimerResetReason
                                      ? 'bg-amber-500'
                                      : 'bg-[#1E88E5]'
                                }`}
                                style={{
                                  width: `${Math.min(
                                    100,
                                    ((ev.demoHoursCompleted ?? 0) / (ev.demoRequiredHours || 48)) * 100
                                  )}%`,
                                }}
                              />
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {ev.screeningChecks.forwardDemo48Hours
                                ? '48h gate passed'
                                : `${(ev.demoRemainingHours ?? 48).toFixed(1)}h remaining`}{' '}
                              · Net ${ev.demoNetProfit.toFixed(2)} · DD {ev.demoMaxDrawdownPct}%
                            </div>
                            {ev.demoTimerResetReason && (
                              <div className="text-[10px] text-amber-600 dark:text-amber-400">
                                Timer reset: evidence/data check
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">0.0h / 48h (48h left)</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono-num text-[10px] text-slate-500 whitespace-nowrap">
                        {ev?.regimeBreakdown ? (
                          <>
                            <div>T: ${ev.regimeBreakdown.trending?.netProfit?.toFixed(0) ?? 0}</div>
                            <div>R: ${ev.regimeBreakdown.ranging?.netProfit?.toFixed(0) ?? 0}</div>
                            <div>V: ${ev.regimeBreakdown.volatile?.netProfit?.toFixed(0) ?? 0}</div>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => evaluateSingleStrategy(item.strategy.code)}
                          disabled={evaluatingCode !== null}
                          className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-semibold"
                          title="Run Historical Backtest, OOS & Demo Verification"
                        >
                          {evaluatingCode === item.strategy.code ? '...' : 'Evaluate'}
                        </button>
                        {ev && (
                          <button
                            type="button"
                            onClick={() => setInspectRanking(item)}
                            className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-[#1E88E5]"
                            title="Inspect Screening Checklist & Per-User Stats"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!item.liveApproved && item.classification !== 'ELIGIBLE'}
                          onClick={() => toggleStrategyLiveApproval(item.strategy.code, item.liveApproved)}
                          title={
                            item.liveApproved
                              ? 'Revoke Live Approval'
                              : item.classification === 'ELIGIBLE'
                                ? 'Grant Admin Live-Trading Approval'
                                : `Blocked: strategy is ${item.classification}`
                          }
                          className={`px-2 py-1 rounded text-[10px] font-bold uppercase ${
                            item.liveApproved
                              ? 'bg-emerald-600 text-white'
                              : item.classification === 'ELIGIBLE'
                                ? 'bg-[#1E88E5] text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          {item.liveApproved ? 'Revoke Live' : 'Approve Live'}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleStrategyPause(item.strategy.code, item.classification === 'PAUSED')}
                          className={`px-2 py-1 rounded text-[10px] font-semibold ${
                            item.classification === 'PAUSED'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          }`}
                        >
                          {item.classification === 'PAUSED' ? 'Resume' : 'Pause'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/50 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-500">
          {data?.strategyDisclaimer ||
            'Historical backtests, out-of-sample simulations, and forward demo results do not guarantee future performance or profits.'}
        </div>
      </div>

      {/* Trading Strategies Management (CRUD) */}
      <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
            Trading Strategies ({data?.strategies?.length ?? 0})
          </span>
          <button
            type="button"
            onClick={openCreateStrategy}
            className="px-3 py-1.5 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            New Strategy
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-100 dark:border-slate-800">
              <tr>
                <th className="px-4 py-2">Code / Name</th>
                <th className="px-4 py-2">Base Engine</th>
                <th className="px-4 py-2">Timeframe & Symbols</th>
                <th className="px-4 py-2">Parameters</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(data?.strategies ?? []).map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-2">
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {s.name} <span className="font-mono-num text-[11px] text-[#1E88E5]">({s.code})</span>
                    </div>
                    {s.description && <div className="text-[11px] text-slate-500">{s.description}</div>}
                  </td>
                  <td className="px-4 py-2 font-mono-num">{s.baseEngine}</td>
                  <td className="px-4 py-2 font-mono-num text-[11px]">
                    {s.timeframe} · {(s.allowedSymbols?.length ?? 0) > 0 ? s.allowedSymbols.join(', ') : 'All Symbols'}
                  </td>
                  <td className="px-4 py-2 font-mono-num text-[11px] text-slate-500">
                    Lot {s.parameters?.lotSize ?? 0.05} · SL {s.parameters?.stopLossPoints ?? 180} · TP {s.parameters?.takeProfitPoints ?? 320}
                  </td>
                  <td className="px-4 py-2">
                    <button
                      type="button"
                      disabled={s.code === 'NONE'}
                      onClick={async () => {
                        await apiFetch(
                          `/api/admin/ea/strategies/${encodeURIComponent(s.code)}`,
                          { method: 'PATCH', body: JSON.stringify({ isActive: !s.isActive }) },
                          true
                        );
                        await loadOverview();
                      }}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        s.isActive
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {s.isActive ? 'Active' : 'Inactive'}
                    </button>
                  </td>
                  <td className="px-4 py-2 text-right space-x-1 whitespace-nowrap">
                    {s.code !== 'NONE' && (
                      <button
                        type="button"
                        onClick={() => openEditStrategy(s)}
                        className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Edit Strategy"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!s.isSystem && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await apiFetch(`/api/admin/ea/strategies/${encodeURIComponent(s.code)}`, { method: 'DELETE' }, true);
                          if (!res.ok) {
                            const j = await res.json();
                            setErrorMsg(j.error || 'Failed to delete strategy.');
                          }
                          await loadOverview();
                        }}
                        className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-red-600"
                        title="Delete Strategy"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Uploaded & Built-in EX4 / EX5 EA Binaries */}
      <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
            Expert Advisors (EX4 / EX5 Registry · {data?.registry?.length ?? 0})
          </span>
          <button
            type="button"
            onClick={() => setUploadModalOpen(true)}
            className="px-3 py-1.5 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg flex items-center gap-1"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload EX4 / EX5
          </button>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {(data?.registry ?? []).map((ea) => {
            const isBuiltin = ea.id === 'XMT_SCALPER_V3' || ea.id === 'XMT_CONFIGURABLE_MT5';
            return (
              <div key={ea.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                    <span>{ea.name}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono-num uppercase">
                      {ea.platform} · .{ea.binaryFormat}
                    </span>
                    <span className="text-[10px] font-mono-num text-[#1E88E5]">
                      Hosting: {Array.isArray(ea.compatibleHosting) ? ea.compatibleHosting.join(', ') : ea.compatibleHosting || 'WINDOWS_VPS'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono-num text-slate-500 truncate">
                    {ea.binaryFilename} · {ea.byteSize} bytes · SHA-256: {String(ea.sha256 || '').slice(0, 20)}...
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(
                        `/api/admin/ea/registry/${encodeURIComponent(ea.id)}`,
                        { method: 'PATCH', body: JSON.stringify({ isActive: !ea.isActive }) },
                        true
                      );
                      await loadOverview();
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      ea.isActive
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {ea.isActive ? 'Active' : 'Disabled'}
                  </button>
                  {!isBuiltin && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await apiFetch(`/api/admin/ea/registry/${encodeURIComponent(ea.id)}`, { method: 'DELETE' }, true);
                        if (!res.ok) {
                          const j = await res.json();
                          setErrorMsg(j.error || 'Failed to delete EA.');
                        }
                        await loadOverview();
                      }}
                      className="p-1 text-red-600"
                      title="Delete Uploaded EA"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Assign EA / Backend Strategy Form (Strict User + Account Isolation) */}
      <form
        onSubmit={handleAssign}
        className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
      >
        <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
          Assign Strategy or EA to Account (Starts Inactive · Auto-Trade Permission Controlled by Admin)
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
          <select
            required
            value={assignUserId}
            onChange={(e) => setAssignUserId(e.target.value)}
            className="h-9 px-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            {data?.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName} ({u.email})
              </option>
            ))}
          </select>

          <select
            required
            value={assignAccountId}
            onChange={(e) => setAssignAccountId(e.target.value)}
            className="h-9 px-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            {userAccounts.length === 0 && <option value="">No accounts for user</option>}
            {userAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                #{a.accountNumber} · {a.brokerName} [{(a.platform || 'mt5').toUpperCase()} / {a.actualAccountType}]
              </option>
            ))}
          </select>

          <select
            value={assignEngine}
            onChange={(e) => {
              const next = e.target.value as typeof assignEngine;
              setAssignEngine(next);
              if (next === 'BACKEND_METAAPI') setAssignEaId('');
            }}
            className="h-9 px-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            <option value="AUTO">Hybrid Auto Router</option>
            <option value="BACKEND_METAAPI">Backend Strategy Engine (MetaApi)</option>
            <option value="WINDOWS_VPS">Dedicated Windows VPS</option>
            <option value="METAAPI_G1">MetaApi G1 (MT4 only)</option>
          </select>

          <select
            value={assignEaId}
            onChange={(e) => setAssignEaId(e.target.value)}
            className="h-9 px-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            {assignEngine === 'BACKEND_METAAPI' && (
              <option value="">Strategy Only (No External EA)</option>
            )}
            {(data?.registry ?? [])
              .filter((ea) => ea.isActive)
              .map((ea) => (
                <option key={ea.id} value={ea.id}>
                  {ea.name} ({ea.platform.toUpperCase()})
                </option>
              ))}
          </select>

          <select
            value={assignStrategy}
            onChange={(e) => setAssignStrategy(e.target.value)}
            className="h-9 px-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            {strategyOptions
              .filter((s) => s.isActive || s.code === assignStrategy)
              .map((s: any) => (
                <option key={s.code} value={s.code}>
                  {s.code}
                  {s.code !== 'NONE'
                    ? s.classification === 'ELIGIBLE' && s.liveApproved
                      ? ' [ELIGIBLE · Live OK]'
                      : ` [${s.classification || 'UNVERIFIED'} · Demo Only]`
                    : ' [Monitor Only]'}
                </option>
              ))}
          </select>

          <select
            value={assignPresetName}
            onChange={(e) => setAssignPresetName(e.target.value)}
            className="h-9 px-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            <option value="Demo_Conservative">Preset: Demo_Conservative</option>
            <option value="Demo_Balanced">Preset: Demo_Balanced</option>
            <option value="XMT_Scalper_v3_Default">Preset: XMT_Scalper_v3_Default</option>
          </select>

          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              value={assignSymbol}
              onChange={(e) => setAssignSymbol(e.target.value.toUpperCase())}
              placeholder="EURUSD"
              className="h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
            />
            <select
              value={assignTimeframe}
              onChange={(e) => setAssignTimeframe(e.target.value)}
              className="h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
            >
              {['M1', 'M5', 'M15', 'M30', 'H1', 'H4'].map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={!assignAccountId || (compatibility && !compatibility.compatible)}
            className="h-9 px-3 bg-[#1E88E5] disabled:opacity-50 text-white font-semibold rounded-lg flex items-center justify-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            Assign
          </button>
        </div>

        {compatibility && (
          <div
            className={`text-[11px] px-3 py-2 rounded-lg flex items-center gap-2 ${
              compatibility.compatible
                ? 'bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                : 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-300'
            }`}
          >
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span>
              Router Check → Engine: <strong>{compatibility.selectedEngine}</strong> — {compatibility.reason}
            </span>
          </div>
        )}
      </form>

      {/* Isolated Account EA Assignments Table */}
      <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
            Account-Isolated EA & Strategy Assignments ({data?.assignments.length ?? 0})
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-100 dark:border-slate-800">
              <tr>
                <th className="px-4 py-2.5">User / Account</th>
                <th className="px-4 py-2.5">EA & Engine</th>
                <th className="px-4 py-2.5">Strategy & Live Gate</th>
                <th className="px-4 py-2.5">State / Auto Permission</th>
                <th className="px-4 py-2.5 text-right">Lifecycle & Risk Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(data?.assignments ?? []).map((a) => {
                const latestDep = data?.deployments.find((d) => d.assignmentId === a.id);
                const isReal = a.actualAccountType === 'real';
                return (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {a.userEmail}
                      </div>
                      <div className="font-mono-num text-slate-500">
                        #{a.accountNumber} · {a.brokerName} ({a.actualAccountType.toUpperCase()})
                      </div>
                      {a.instanceId && (
                        <div className="text-[10px] font-mono-num text-slate-400">
                          Instance: {a.instanceId} · Magic #{a.magicNumber ?? 740001}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900 dark:text-white">{a.eaName}</div>
                      <div className="font-mono-num text-[11px] text-[#1E88E5]">
                        {a.platform.toUpperCase()} · {a.executionEngine} · {a.symbol} {a.timeframe}
                      </div>
                      {a.lastSignalSummary && (
                        <div className="text-[10px] text-slate-400 truncate max-w-[220px]" title={a.lastSignalSummary}>
                          {a.lastSignalSummary}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 space-y-1.5">
                      <select
                        value={a.selectedStrategy || 'NONE'}
                        onChange={(e) => updateStrategy(a.id, e.target.value)}
                        className="h-7 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-[11px] font-semibold"
                      >
                        {strategyOptions
                          .filter((s) => s.isActive || s.code === a.selectedStrategy)
                          .map((s: any) => (
                            <option key={s.code} value={s.code}>
                              {s.code}
                              {s.code !== 'NONE' && s.classification
                                ? ` (${s.classification === 'ELIGIBLE' && s.liveApproved ? 'Live OK' : s.classification})`
                                : ''}
                            </option>
                          ))}
                      </select>
                      <div className="flex items-center gap-1.5">
                        {isReal ? (
                          <button
                            type="button"
                            onClick={() => toggleLiveApproval(a.id, Boolean(a.liveApproved))}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase inline-flex items-center gap-1 ${
                              a.liveApproved
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                            }`}
                          >
                            {a.liveApproved ? (
                              <>
                                <ShieldCheck className="w-3 h-3" /> Live Approved
                              </>
                            ) : (
                              <>
                                <Lock className="w-3 h-3" /> Approve Live Trading
                              </>
                            )}
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400">Demo environment</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 space-y-1">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase inline-block ${
                          a.activationStatus === 'active'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                            : a.activationStatus === 'emergency_stopped' || latestDep?.status === 'failed'
                              ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                              : latestDep?.status === 'pending' || latestDep?.status === 'deploying'
                                ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {a.activationStatus} · {a.runtimeState || 'WAITING_AUTHORIZATION'}
                      </span>
                      <div>
                        <button
                          type="button"
                          onClick={() => toggleTradingPermission(a.id, !a.tradingEnabled)}
                          title="Admin-only automated trading permission. When OFF, the user keeps normal manual MT5 trading."
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded inline-flex items-center gap-1 ${
                            a.tradingEnabled
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                          }`}
                        >
                          {a.tradingEnabled ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <XCircle className="w-3 h-3 text-amber-500" />
                          )}
                          <span>{a.tradingEnabled ? 'Auto-Trade: ON' : 'Auto-Trade: OFF (Manual OK)'}</span>
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                      {a.activationStatus !== 'active' && a.activationStatus !== 'revoked' && (
                        <button
                          type="button"
                          onClick={() => triggerLifecycle(a.id, a.activationStatus === 'paused' ? 'resume' : 'activate')}
                          className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold inline-flex items-center gap-1"
                          title="Activate EA / Strategy"
                        >
                          <Play className="w-3 h-3" />
                          {a.activationStatus === 'paused' ? 'Resume' : 'Activate'}
                        </button>
                      )}
                      {a.activationStatus === 'active' && (
                        <button
                          type="button"
                          onClick={() => triggerLifecycle(a.id, 'pause')}
                          className="px-2 py-1 rounded bg-amber-500 text-white font-semibold inline-flex items-center gap-1"
                          title="Pause EA / Strategy"
                        >
                          <Pause className="w-3 h-3" />
                          Pause
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => triggerLifecycle(a.id, 'emergency-stop')}
                        className="px-2 py-1 rounded bg-red-600 text-white font-semibold inline-flex items-center gap-1"
                        title="Emergency Stop"
                      >
                        <OctagonAlert className="w-3 h-3" />
                        E-Stop
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerLifecycle(a.id, 'revoke')}
                        className="px-2 py-1 rounded bg-slate-200 dark:bg-slate-800 font-semibold"
                        title="Revoke"
                      >
                        Revoke
                      </button>
                      <button
                        type="button"
                        onClick={() => openConfigEditor(a)}
                        className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="EA Preset Configuration"
                      >
                        <Settings2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openRiskEditor(a)}
                        className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-amber-600"
                        title="Account Risk Guard"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/admin/ea/sync-broker/${a.brokerAccountId}`, { method: 'POST' }, true);
                          await loadOverview();
                        }}
                        className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-[#1E88E5]"
                        title="Sync Broker Snapshot"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/admin/ea/assignments/${a.id}`, { method: 'DELETE' }, true);
                          await loadOverview();
                        }}
                        className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-red-600"
                        title="Delete Assignment"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Windows VPS Workers */}
      <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
            <Server className="w-3.5 h-3.5" />
            Windows VPS MT4 Workers ({data?.workers.length ?? 0})
          </span>
          <button
            type="button"
            onClick={() => setWorkerModalOpen(true)}
            className="px-3 py-1.5 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg"
          >
            + Register VPS Worker
          </button>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {(data?.workers ?? []).map((w) => (
            <div key={w.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {w.hostname} <span className="font-mono-num text-slate-500">({w.workerKey})</span>
                </div>
                <div className="text-slate-500 font-mono-num text-[11px]">
                  {w.region} · {w.mt4TerminalPath} · Data: {w.mt4DataDir}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    w.status === 'online'
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {w.status} ({w.activeTerminals} MT4)
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/admin/ea/workers/${w.id}`, { method: 'DELETE' }, true);
                    await loadOverview();
                  }}
                  className="text-red-600 p-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* EA Execution Logs & MT5 Append-Only Trade Events */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 text-xs font-bold uppercase tracking-wide text-slate-500">
            EA Deployment & Execution Logs ({data?.logs.length ?? 0})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono-num max-h-72 overflow-y-auto">
            {(data?.logs ?? []).map((l) => (
              <div key={l.id} className="px-4 py-2 flex items-start justify-between gap-3">
                <div>
                  <span
                    className={`font-bold uppercase mr-2 ${
                      l.level === 'error'
                        ? 'text-red-500'
                        : l.level === 'warn'
                          ? 'text-amber-500'
                          : 'text-[#1E88E5]'
                    }`}
                  >
                    [{l.executionEngine}] {l.eventType}
                  </span>
                  <span className="text-slate-800 dark:text-slate-200">{l.message}</span>
                </div>
                <span className="text-slate-400 shrink-0">{new Date(l.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-[#141923] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 text-xs font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-emerald-500" />
            Append-Only MT5 Trade Events ({data?.tradeEvents?.length ?? 0})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono-num max-h-72 overflow-y-auto">
            {(data?.tradeEvents ?? []).length === 0 ? (
              <div className="px-4 py-6 text-center text-slate-400">
                No MT5 OnTradeTransaction events reported yet.
              </div>
            ) : (
              (data?.tradeEvents ?? []).map((ev) => (
                <div key={ev.id} className="px-4 py-2 flex items-start justify-between gap-3">
                  <div>
                    <span className="font-bold text-[#1E88E5] mr-2">
                      {ev.symbol || 'TX'} #{ev.orderTicket || ev.dealTicket}
                    </span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {ev.message} (retcode {ev.retcode})
                    </span>
                  </div>
                  <span className="text-slate-400 shrink-0">{new Date(ev.createdAt).toLocaleString()}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Create / Edit Strategy Modal */}
      {strategyModalOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={saveStrategy}
            className="w-full max-w-md bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800 text-xs"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {editingStrategyCode ? `Edit Strategy · ${editingStrategyCode}` : 'Create Trading Strategy'}
            </h3>
            {!editingStrategyCode && (
              <input
                type="text"
                required
                placeholder="Code (e.g. SCALP_EMA_M5)"
                value={strategyForm.code}
                onChange={(e) => setStrategyForm({ ...strategyForm, code: e.target.value.toUpperCase() })}
                className="w-full h-9 px-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
              />
            )}
            <input
              type="text"
              required
              placeholder="Strategy Name"
              value={strategyForm.name}
              onChange={(e) => setStrategyForm({ ...strategyForm, name: e.target.value })}
              className="w-full h-9 px-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <input
              type="text"
              placeholder="Description"
              value={strategyForm.description}
              onChange={(e) => setStrategyForm({ ...strategyForm, description: e.target.value })}
              className="w-full h-9 px-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={strategyForm.baseEngine}
                onChange={(e) => setStrategyForm({ ...strategyForm, baseEngine: e.target.value as any })}
                className="h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                {BASE_ENGINES.map((b) => (
                  <option key={b} value={b}>
                    Engine: {b}
                  </option>
                ))}
              </select>
              <select
                value={strategyForm.timeframe}
                onChange={(e) => setStrategyForm({ ...strategyForm, timeframe: e.target.value })}
                className="h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
              >
                {['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'].map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              placeholder="Allowed Symbols (comma-separated, blank for all)"
              value={strategyForm.allowedSymbols}
              onChange={(e) => setStrategyForm({ ...strategyForm, allowedSymbols: e.target.value })}
              className="w-full h-9 px-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
            />
            <div className="grid grid-cols-4 gap-2">
              <label className="space-y-1">
                <span className="text-slate-500">Lot</span>
                <input
                  type="number"
                  step="0.01"
                  value={strategyForm.lotSize}
                  onChange={(e) => setStrategyForm({ ...strategyForm, lotSize: Number(e.target.value) })}
                  className="w-full h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">SL pts</span>
                <input
                  type="number"
                  value={strategyForm.stopLossPoints}
                  onChange={(e) => setStrategyForm({ ...strategyForm, stopLossPoints: Number(e.target.value) })}
                  className="w-full h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">TP pts</span>
                <input
                  type="number"
                  value={strategyForm.takeProfitPoints}
                  onChange={(e) => setStrategyForm({ ...strategyForm, takeProfitPoints: Number(e.target.value) })}
                  className="w-full h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Trail pts</span>
                <input
                  type="number"
                  value={strategyForm.trailingStopPoints}
                  onChange={(e) => setStrategyForm({ ...strategyForm, trailingStopPoints: Number(e.target.value) })}
                  className="w-full h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
                />
              </label>
            </div>
            <label className="flex items-center justify-between p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
              <span>Strategy Active</span>
              <input
                type="checkbox"
                checked={strategyForm.isActive}
                onChange={(e) => setStrategyForm({ ...strategyForm, isActive: e.target.checked })}
                className="w-4 h-4 accent-[#1E88E5]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setStrategyModalOpen(false)} className="px-3 py-2">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E88E5] text-white font-semibold rounded-lg">
                Save Strategy
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Upload EX4 / EX5 Modal */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={submitEaUpload}
            className="w-full max-w-md bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800 text-xs"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Upload Expert Advisor (.ex4 / .ex5)
            </h3>
            <p className="text-[11px] text-slate-500">
              Uploaded binaries are SHA-256 verified and stored securely. They are routed strictly to compatible cloud MT4/MT5 hosting (MetaApi G1 or Windows VPS) and never executed on the backend server.
            </p>
            <input
              type="file"
              accept=".ex4,.ex5"
              required
              onChange={(e) => handleUploadFileSelect(e.target.files?.[0])}
              className="w-full text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#1E88E5] file:text-white file:font-semibold"
            />
            <input
              type="text"
              required
              placeholder="Display Name"
              value={uploadForm.name}
              onChange={(e) => setUploadForm({ ...uploadForm, name: e.target.value })}
              className="w-full h-9 px-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Version (e.g. 1.0)"
                value={uploadForm.version}
                onChange={(e) => setUploadForm({ ...uploadForm, version: e.target.value })}
                className="h-9 px-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
              />
              <select
                value={uploadForm.defaultTimeframe}
                onChange={(e) => setUploadForm({ ...uploadForm, defaultTimeframe: e.target.value })}
                className="h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
              >
                {['M1', 'M5', 'M15', 'M30', 'H1', 'H4'].map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              placeholder="Description"
              value={uploadForm.description}
              onChange={(e) => setUploadForm({ ...uploadForm, description: e.target.value })}
              className="w-full h-9 px-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <label className="flex items-center justify-between p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
              <span>Requires DLL Imports (Windows VPS only)</span>
              <input
                type="checkbox"
                checked={uploadForm.requiresDll}
                onChange={(e) => setUploadForm({ ...uploadForm, requiresDll: e.target.checked })}
                className="w-4 h-4 accent-[#1E88E5]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setUploadModalOpen(false)} className="px-3 py-2">
                Cancel
              </button>
              <button
                type="submit"
                disabled={!uploadForm.contentBase64}
                className="px-4 py-2 bg-[#1E88E5] disabled:opacity-50 text-white font-semibold rounded-lg"
              >
                Verify & Upload
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Config Preset Modal */}
      {configAssignment && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={saveConfig}
            className="w-full max-w-md bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              EA Configuration · #{configAssignment.accountNumber}
            </h3>
            <input
              type="text"
              required
              value={configPresetName}
              onChange={(e) => setConfigPresetName(e.target.value)}
              className="w-full h-9 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <label className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900">
              <span>Preserve Original EX4 Internal Defaults</span>
              <input
                type="checkbox"
                checked={configUseDefaults}
                onChange={(e) => setConfigUseDefaults(e.target.checked)}
                className="w-4 h-4 accent-[#1E88E5]"
              />
            </label>
            <textarea
              rows={5}
              value={configParamsJson}
              onChange={(e) => setConfigParamsJson(e.target.value)}
              className="w-full p-2.5 text-xs font-mono-num bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfigAssignment(null)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg">
                Save Preset
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Risk Settings Modal */}
      {riskAccount && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={saveRisk}
            className="w-full max-w-md bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-amber-500" />
              Risk Controls · #{riskAccount.accountNumber}
            </h3>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="space-y-1">
                <span className="text-slate-500">Max Lot Size</span>
                <input
                  type="number"
                  step="0.01"
                  value={riskForm.maxLotSize}
                  onChange={(e) => setRiskForm({ ...riskForm, maxLotSize: Number(e.target.value) })}
                  className="w-full h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Max Open Positions</span>
                <input
                  type="number"
                  value={riskForm.maxOpenPositions}
                  onChange={(e) => setRiskForm({ ...riskForm, maxOpenPositions: Number(e.target.value) })}
                  className="w-full h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Max Daily Loss ($)</span>
                <input
                  type="number"
                  value={riskForm.maxDailyLoss}
                  onChange={(e) => setRiskForm({ ...riskForm, maxDailyLoss: Number(e.target.value) })}
                  className="w-full h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Max Drawdown (%)</span>
                <input
                  type="number"
                  step="0.5"
                  value={riskForm.maxDrawdownPct}
                  onChange={(e) => setRiskForm({ ...riskForm, maxDrawdownPct: Number(e.target.value) })}
                  className="w-full h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Max Spread (pts)</span>
                <input
                  type="number"
                  value={riskForm.maxSpreadPoints}
                  onChange={(e) => setRiskForm({ ...riskForm, maxSpreadPoints: Number(e.target.value) })}
                  className="w-full h-9 px-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
                />
              </label>
              <label className="flex items-center gap-2 pt-5">
                <input
                  type="checkbox"
                  checked={riskForm.emergencyStop}
                  onChange={(e) => setRiskForm({ ...riskForm, emergencyStop: e.target.checked })}
                  className="w-4 h-4 accent-red-600"
                />
                <span className="text-red-600 font-semibold">Emergency Stop</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRiskAccount(null)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg">
                Save Risk Guard
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Register Worker Modal */}
      {workerModalOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/api/admin/ea/workers', { method: 'POST', body: JSON.stringify(workerForm) }, true);
              setWorkerModalOpen(false);
              await loadOverview();
            }}
            className="w-full max-w-md bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-3 border border-slate-200 dark:border-slate-800"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Register Windows VPS Worker</h3>
            <input
              type="text"
              required
              placeholder="Worker Key"
              value={workerForm.workerKey}
              onChange={(e) => setWorkerForm({ ...workerForm, workerKey: e.target.value })}
              className="w-full h-9 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Hostname"
              value={workerForm.hostname}
              onChange={(e) => setWorkerForm({ ...workerForm, hostname: e.target.value })}
              className="w-full h-9 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="MT4 terminal.exe Path"
              value={workerForm.mt4TerminalPath}
              onChange={(e) => setWorkerForm({ ...workerForm, mt4TerminalPath: e.target.value })}
              className="w-full h-9 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
            />
            <input
              type="text"
              required
              placeholder="MT4 Data Directory"
              value={workerForm.mt4DataDir}
              onChange={(e) => setWorkerForm({ ...workerForm, mt4DataDir: e.target.value })}
              className="w-full h-9 px-3 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setWorkerModalOpen(false)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E88E5] text-white text-xs font-semibold rounded-lg">
                Save Worker
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Strategy Screening Gate & Per-User Isolation Inspection Modal */}
      {inspectRanking && inspectRanking.evaluation && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#1A1F29] rounded-2xl p-5 space-y-4 border border-slate-200 dark:border-slate-800 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  {inspectRanking.strategy.name} ({inspectRanking.strategy.code})
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      CLASSIFICATION_BADGE[inspectRanking.classification]
                    }`}
                  >
                    {inspectRanking.classification}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Source: {inspectRanking.evaluation.dataSource} · Bars: {inspectRanking.evaluation.barsAnalyzed} · Costs: {inspectRanking.evaluation.spreadPoints} pts spread, ${inspectRanking.evaluation.commissionPerLotUsd}/lot commission, {inspectRanking.evaluation.slippagePoints} pts slippage
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectRanking(null)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[
                {
                  label: 'Minimum 200 completed backtest trades',
                  passed: inspectRanking.evaluation.screeningChecks.minTrades200,
                  detail: `${inspectRanking.evaluation.backtestTrades} trades`,
                },
                {
                  label: 'Profit factor above 1.30',
                  passed: inspectRanking.evaluation.screeningChecks.profitFactorAbove130,
                  detail: `PF ${inspectRanking.evaluation.backtestProfitFactor.toFixed(2)}`,
                },
                {
                  label: 'Maximum drawdown below 15%',
                  passed: inspectRanking.evaluation.screeningChecks.maxDrawdownBelow15,
                  detail: `IS ${inspectRanking.evaluation.backtestMaxDrawdownPct}% / OOS ${inspectRanking.evaluation.oosMaxDrawdownPct}% / Demo ${inspectRanking.evaluation.demoMaxDrawdownPct}%`,
                },
                {
                  label: 'Positive net expectancy after costs',
                  passed: inspectRanking.evaluation.screeningChecks.positiveNetExpectancy,
                  detail: `$${inspectRanking.evaluation.backtestExpectancy.toFixed(2)} / trade`,
                },
                {
                  label: 'Positive out-of-sample (30%) performance',
                  passed: inspectRanking.evaluation.screeningChecks.positiveOutOfSample,
                  detail: `${inspectRanking.evaluation.oosTrades} trades, $${inspectRanking.evaluation.oosNetProfit.toFixed(2)}`,
                },
                {
                  label: '48 consecutive hours (2 days) verified forward demo',
                  passed: inspectRanking.evaluation.screeningChecks.forwardDemo48Hours,
                  detail: `${(inspectRanking.evaluation.demoHoursCompleted ?? 0).toFixed(1)}h / ${inspectRanking.evaluation.demoRequiredHours ?? 48}h (${(inspectRanking.evaluation.demoRemainingHours ?? 48).toFixed(1)}h left) · ${inspectRanking.evaluation.demoTrades} demo trades${
                    inspectRanking.evaluation.demoExecutionSources?.length
                      ? ` · ${inspectRanking.evaluation.demoExecutionSources.join(', ')}`
                      : ''
                  }`,
                },
              ].map((gate) => (
                <div
                  key={gate.label}
                  className={`p-2.5 rounded-lg border flex items-start justify-between gap-2 ${
                    gate.passed
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900'
                      : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="font-semibold text-slate-800 dark:text-slate-100">{gate.label}</div>
                    <div className="text-[11px] font-mono-num text-slate-500">{gate.detail}</div>
                  </div>
                  {gate.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                </div>
              ))}
            </div>

            {inspectRanking.evaluation.demoTimerResetReason && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200 text-[11px]">
                <strong>48h Demo Timer Reset Notice:</strong> {inspectRanking.evaluation.demoTimerResetReason}
              </div>
            )}

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 space-y-1">
              <div className="font-bold text-[11px] uppercase text-slate-500">Validation Reasons</div>
              {inspectRanking.evaluation.reasons.map((r, i) => (
                <div key={i} className="text-[11px] text-slate-700 dark:text-slate-300">
                  • {r}
                </div>
              ))}
              <div className="text-[10px] text-slate-400 pt-1">
                Win rate tracked accurately ({inspectRanking.evaluation.backtestWinRate}% IS / {inspectRanking.evaluation.oosWinRate}% OOS) with no arbitrary minimum enforced.
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-bold text-[11px] uppercase text-slate-500">
                Isolated Per-User Forward Demo & Live Performance ({inspectRanking.evaluation.perUserMetrics.length})
              </div>
              {inspectRanking.evaluation.perUserMetrics.length === 0 ? (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 text-slate-400 text-[11px]">
                  No isolated user demo/live trades recorded for {inspectRanking.strategy.code} yet.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500">
                      <tr>
                        <th className="px-3 py-1.5">User / Account</th>
                        <th className="px-3 py-1.5">Env</th>
                        <th className="px-3 py-1.5">Trades</th>
                        <th className="px-3 py-1.5">Net Profit</th>
                        <th className="px-3 py-1.5">PF</th>
                        <th className="px-3 py-1.5">Max DD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-num">
                      {inspectRanking.evaluation.perUserMetrics.map((m) => (
                        <tr key={m.brokerAccountId}>
                          <td className="px-3 py-1.5">
                            {m.userEmail} (#{m.accountNumber})
                          </td>
                          <td className="px-3 py-1.5 uppercase">{m.actualAccountType}</td>
                          <td className="px-3 py-1.5">{m.trades}</td>
                          <td className={m.netProfit >= 0 ? 'px-3 py-1.5 text-emerald-600' : 'px-3 py-1.5 text-red-500'}>
                            ${m.netProfit.toFixed(2)}
                          </td>
                          <td className="px-3 py-1.5">{m.profitFactor.toFixed(2)}</td>
                          <td className="px-3 py-1.5">{m.maxDrawdownPct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex justify-between items-center pt-1 text-[10px] text-slate-400">
              <span>{inspectRanking.evaluation.disclaimer}</span>
              <button
                type="button"
                onClick={() => setInspectRanking(null)}
                className="px-3 py-1.5 bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-white rounded-lg text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
