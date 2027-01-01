import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Menu,
  Crosshair,
  PlusSquare,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Trash2,
  ArrowLeft,
  ArrowRight,
  EyeOff,
  Eye,
  Settings as SettingsIcon,
  Hand,
  ArrowUpDown,
  MoreHorizontal,
  ZoomIn,
  ZoomOut,
  RefreshCw,
} from 'lucide-react';
import { useTerminal } from '../../context/TerminalContext';
import type { CandleBarClient } from '../../types/mt5';
import {
  calculateFloatingProfitUsd,
  clampLotSize,
  getVolumePrecision,
} from '../../utils/mt5Math';

const MINUTES_TFS = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M10', 'M12', 'M15', 'M20', 'M30'];
const HOURS_TFS = ['H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'H12'];
const DAYS_TFS = ['D1', 'W1', 'MN'];

const TF_SECONDS: Record<string, number> = {
  M1: 60,
  M2: 120,
  M3: 180,
  M4: 240,
  M5: 300,
  M6: 360,
  M10: 600,
  M12: 720,
  M15: 900,
  M20: 1200,
  M30: 1800,
  H1: 3600,
  H2: 7200,
  H3: 10800,
  H4: 14400,
  H6: 21600,
  H8: 28800,
  H12: 43200,
  D1: 86400,
  W1: 604800,
  MN: 2592000,
};

function alignTimestamp(nowSec: number, tf: string): number {
  const stepSec = TF_SECONDS[tf] ?? 300;
  if (stepSec >= 2592000) {
    const d = new Date(nowSec * 1000);
    return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
  }
  if (stepSec === 604800) {
    const dayAligned = nowSec - (nowSec % 86400);
    const dow = (new Date(dayAligned * 1000).getUTCDay() + 6) % 7;
    return dayAligned - dow * 86400;
  }
  return nowSec - (nowSec % stepSec);
}

function formatCountdown(periodSec: number): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const rem = Math.max(0, periodSec - (nowSec % periodSec));
  if (rem >= 3600) {
    const hrs = Math.floor(rem / 3600);
    const mins = Math.floor((rem % 3600) / 60);
    const secs = rem % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const mins = Math.floor(rem / 60);
  const secs = rem % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeNiceStep(range: number, targetSteps = 8): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const rough = range / targetSteps;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  let niceNorm = 1;
  if (norm >= 5) niceNorm = 5;
  else if (norm >= 2.5) niceNorm = 2.5;
  else if (norm >= 2) niceNorm = 2;
  else niceNorm = 1;
  return niceNorm * mag;
}

function computeSma(bars: CandleBarClient[], period: number): Array<number | null> {
  return bars.map((_, i) => {
    if (i < period - 1) return null;
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += bars[j].close;
    return sum / period;
  });
}

function computeEmaValues(values: number[], period: number): Array<number | null> {
  const k = 2 / (period + 1);
  const out: Array<number | null> = [];
  let prev: number | null = null;
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      out.push(null);
    } else if (i === period - 1) {
      const sma = values.slice(0, period).reduce((s, v) => s + v, 0) / period;
      prev = sma;
      out.push(sma);
    } else if (prev !== null) {
      prev = values[i] * k + prev * (1 - k);
      out.push(prev);
    }
  }
  return out;
}

function computeRsi(bars: CandleBarClient[], period = 14): Array<number | null> {
  const out: Array<number | null> = [null];
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < bars.length; i++) {
    const diff = bars[i].close - bars[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    if (i <= period) {
      avgGain += gain;
      avgLoss += loss;
      if (i === period) {
        avgGain /= period;
        avgLoss /= period;
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        out.push(100 - 100 / (1 + rs));
      } else {
        out.push(null);
      }
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      out.push(100 - 100 / (1 + rs));
    }
  }
  return out;
}

function computeMacd(
  bars: CandleBarClient[],
  fast = 12,
  slow = 26,
  signal = 9
): {
  macd: Array<number | null>;
  signal: Array<number | null>;
  hist: Array<number | null>;
} {
  const closes = bars.map((b) => b.close);
  const emaFast = computeEmaValues(closes, fast);
  const emaSlow = computeEmaValues(closes, slow);
  const macd: Array<number | null> = closes.map((_, i) => {
    const f = emaFast[i];
    const s = emaSlow[i];
    return f !== null && s !== null ? f - s : null;
  });

  const validMacd: number[] = [];
  const validIndices: number[] = [];
  macd.forEach((v, idx) => {
    if (v !== null) {
      validMacd.push(v);
      validIndices.push(idx);
    }
  });

  const sigRaw = computeEmaValues(validMacd, signal);
  const sigOut: Array<number | null> = new Array(bars.length).fill(null);
  const histOut: Array<number | null> = new Array(bars.length).fill(null);

  sigRaw.forEach((sv, k) => {
    const idx = validIndices[k];
    sigOut[idx] = sv;
    const mv = macd[idx];
    if (sv !== null && mv !== null) {
      histOut[idx] = mv - sv;
    }
  });

  return { macd, signal: sigOut, hist: histOut };
}

export const ChartsScreen: React.FC = () => {
  const {
    token,
    user,
    specs,
    quotes,
    positions,
    orders,
    activeAccount,
    selectedSymbol,
    setSelectedSymbol,
    chartTimeframe,
    setChartTimeframe,
    setDrawerOpen,
    setNewOrderSymbol,
    setBrokerLoginOpen,
    setActiveTab,
    setSettingsView,
    apiFetch,
    refreshTradingState,
    refreshAccounts,
    updatePreferences,
    isDark,
  } = useTerminal();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [candles, setCandles] = useState<CandleBarClient[]>([]);
  const [chartSource, setChartSource] = useState<string>('');
  const [loading, setLoading] = useState(false);

  const [crosshairActive, setCrosshairActive] = useState(false);
  const [crosshairPos, setCrosshairPos] = useState<{ x: number; y: number } | null>(null);
  const [crosshairAnchor, setCrosshairAnchor] = useState<{
    barIdx: number;
    price: number;
  } | null>(null);

  const [indicatorsScreenOpen, setIndicatorsScreenOpen] = useState(false);
  const [addIndicatorMenuOpen, setAddIndicatorMenuOpen] = useState(false);
  const [indicatorsHidden, setIndicatorsHidden] = useState(false);

  const [symbolPickerOpen, setSymbolPickerOpen] = useState(false);
  const [timeframeModalOpen, setTimeframeModalOpen] = useState(false);
  const [topRibbonOpen, setTopRibbonOpen] = useState(false);

  const [oneClickOpen, setOneClickOpen] = useState(user?.preferences?.oneClickTrading ?? false);
  const [oneClickLot, setOneClickLot] = useState(user?.preferences?.defaultLotSize ?? 0.1);
  const [oneClickBusy, setOneClickBusy] = useState(false);
  const [chartOrderError, setChartOrderError] = useState<string | null>(null);

  // Order-on-chart dock (matches screenshot 222413 bottom bar)
  const [chartOrderDockOpen, setChartOrderDockOpen] = useState(false);
  const [chartOrderType, setChartOrderType] = useState<
    'market' | 'buy_limit' | 'sell_limit' | 'buy_stop' | 'sell_stop' | 'buy_stop_limit' | 'sell_stop_limit'
  >('buy_limit');
  const [chartOrderPrice, setChartOrderPrice] = useState<number | null>(null);
  const [chartOrderSl, setChartOrderSl] = useState<number | null>(null);
  const [chartOrderTp, setChartOrderTp] = useState<number | null>(null);
  const [editingChartSlTp, setEditingChartSlTp] = useState<'sl' | 'tp' | null>(null);
  const [pinnedTfs, setPinnedTfs] = useState<string[]>(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1', 'MN']);

  const [showSma20, setShowSma20] = useState(false);
  const [showEma50, setShowEma50] = useState(false);
  const [showBb, setShowBb] = useState(false);
  const [showRsi, setShowRsi] = useState(false);
  const [showMacd, setShowMacd] = useState(false);

  const [visibleCount, setVisibleCount] = useState(72);
  const [panOffset, setPanOffset] = useState(0);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const countdownRef = useRef<string>('01:50');
  const bidBoxRef = useRef<{
    yBid: number;
    plotW: number;
    rightMargin: number;
    plotH: number;
  } | null>(null);
  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<{ startX: number; startPan: number } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; visibleCount: number } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = useRef(false);

  const spec = specs[selectedSymbol];
  const liveQuote = quotes[selectedSymbol];
  const watchlist = user?.watchlistSymbols ?? Object.keys(specs);
  const digits = spec?.digits ?? 5;
  const lotPrecision = getVolumePrecision(spec?.volumeStep ?? 0.01);

  useEffect(() => {
    if (spec) {
      setOneClickLot((prev) => clampLotSize(prev, spec));
    }
  }, [spec]);

  // Track chart container size once per resize instead of recalculating canvas dimensions on every tick
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize((prev) =>
        Math.abs(prev.width - rect.width) >= 0.5 || Math.abs(prev.height - rect.height) >= 0.5
          ? { width: rect.width, height: rect.height }
          : prev
      );
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [indicatorsScreenOpen]);

  // Live bar countdown timer: repaints only the tiny 12px countdown strip without full chart redraw
  useEffect(() => {
    const paintCountdown = () => {
      const periodSec = TF_SECONDS[chartTimeframe] ?? 300;
      const next = formatCountdown(periodSec);
      countdownRef.current = next;
      const box = bidBoxRef.current;
      const canvas = canvasRef.current;
      if (!box || !canvas || box.yBid < 0 || box.yBid > box.plotH) return;
      if (document.visibilityState === 'hidden') return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#268C7F';
      ctx.fillRect(box.plotW + 1, box.yBid + 10, box.rightMargin - 2, 12);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '9px "Roboto", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(next, box.plotW + 4, box.yBid + 19);
      ctx.restore();
    };
    paintCountdown();
    const id = setInterval(paintCountdown, 1000);
    return () => clearInterval(id);
  }, [chartTimeframe]);

  const candleRequestSeqRef = useRef(0);
  const candleAbortRef = useRef<AbortController | null>(null);

  const loadCandles = useCallback(
    async (silent = false) => {
      if (!token) return;
      const reqId = ++candleRequestSeqRef.current;
      if (candleAbortRef.current) {
        candleAbortRef.current.abort();
      }
      const controller = new AbortController();
      candleAbortRef.current = controller;
      if (!silent) setLoading(true);
      try {
        const accountParam = activeAccount?.id
          ? `&accountId=${encodeURIComponent(activeAccount.id)}`
          : '';
        const res = await fetch(
          `/api/market/candles?symbol=${encodeURIComponent(selectedSymbol)}&timeframe=${encodeURIComponent(
            chartTimeframe
          )}&count=220${accountParam}`,
          { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal }
        );
        if (reqId !== candleRequestSeqRef.current) return;
        if (res.ok) {
          const data = (await res.json()) as {
            candles: CandleBarClient[];
            source?: string;
          };
          if (reqId !== candleRequestSeqRef.current) return;
          const ordered = Array.isArray(data.candles)
            ? [...data.candles]
                .filter((b) => Number.isFinite(b.time) && Number.isFinite(b.close))
                .sort((a, b) => a.time - b.time)
                .filter((b, idx, arr) => idx === 0 || b.time > arr[idx - 1].time)
            : [];
          setCandles(ordered);
          if (data.source) setChartSource(data.source);
          if (!silent) setPanOffset(0);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      } finally {
        if (reqId === candleRequestSeqRef.current && !silent) setLoading(false);
      }
    },
    [token, selectedSymbol, chartTimeframe, activeAccount?.id]
  );

  useEffect(() => {
    void loadCandles(false);
    const refreshId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadCandles(true);
      }
    }, 15_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadCandles(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(refreshId);
      document.removeEventListener('visibilitychange', onVisibility);
      if (candleAbortRef.current) {
        candleAbortRef.current.abort();
        candleAbortRef.current = null;
      }
    };
  }, [loadCandles]);

  // Real-time tick update + exact candle rollover on active bar using tick timestamp
  useEffect(() => {
    if (!liveQuote) return;
    if (liveQuote.symbol !== selectedSymbol) return;
    if (liveQuote.isLive === false || liveQuote.stale || liveQuote.marketClosed) return;
    if (!Number.isFinite(liveQuote.bid) || liveQuote.bid <= 0) return;

    const stepSec = TF_SECONDS[chartTimeframe] ?? 300;
    const quoteMs = liveQuote.timestamp ? Date.parse(liveQuote.timestamp) : NaN;
    const tickSec = Number.isFinite(quoteMs) ? Math.floor(quoteMs / 1000) : Math.floor(Date.now() / 1000);
    const alignedTick = alignTimestamp(tickSec, chartTimeframe);

    setCandles((prev) => {
      if (prev.length === 0) return prev;
      const copy = [...prev];
      const last = { ...copy[copy.length - 1] };
      if (alignedTick < last.time) {
        // Out-of-order historical tick: ignore to prevent corrupted bars
        return prev;
      }
      if (alignedTick === last.time) {
        last.close = liveQuote.bid;
        last.high = Math.max(last.high, liveQuote.bid);
        last.low = Math.min(last.low, liveQuote.bid);
        last.volume = (last.volume || 1) + 1;
        copy[copy.length - 1] = last;
        return copy;
      }
      if (alignedTick > last.time && alignedTick - last.time <= stepSec * 4) {
        copy.push({
          time: alignedTick,
          open: last.close,
          high: Math.max(last.close, liveQuote.bid),
          low: Math.min(last.close, liveQuote.bid),
          close: liveQuote.bid,
          volume: 1,
        });
        return copy.slice(-240);
      }
      return prev;
    });
  }, [
    liveQuote?.symbol,
    liveQuote?.bid,
    liveQuote?.timestamp,
    liveQuote?.isLive,
    liveQuote?.stale,
    liveQuote?.marketClosed,
    selectedSymbol,
    chartTimeframe,
  ]);

  // Reset chart order preview price when toggling order dock
  useEffect(() => {
    if (chartOrderDockOpen && liveQuote && chartOrderPrice === null) {
      const offset = (spec?.tickSize ?? 0.0001) * 80;
      setChartOrderPrice(Number((liveQuote.bid - offset).toFixed(digits)));
    }
  }, [chartOrderDockOpen, liveQuote, chartOrderPrice, spec, digits]);

  // Clear crosshair anchor when exiting crosshair or switching symbol/TF
  useEffect(() => {
    if (!crosshairActive) {
      setCrosshairAnchor(null);
      setCrosshairPos(null);
    }
  }, [crosshairActive, selectedSymbol, chartTimeframe]);

  const indicators = useMemo(() => {
    return {
      sma20: computeSma(candles, 20),
      ema50: computeEmaValues(
        candles.map((b) => b.close),
        50
      ),
      rsi14: computeRsi(candles, 14),
      macd: computeMacd(candles, 12, 26, 9),
    };
  }, [candles]);

  const activePositions = useMemo(
    () => positions.filter((p) => p.symbol === selectedSymbol),
    [positions, selectedSymbol]
  );

  const pendingOrders = useMemo(
    () => orders.filter((o) => o.symbol === selectedSymbol && o.status === 'pending'),
    [orders, selectedSymbol]
  );

  const sliceMeta = useMemo(() => {
    const maxPan = Math.max(0, candles.length - visibleCount);
    const clampedPan = Math.min(Math.max(0, panOffset), maxPan);
    const endIdx = candles.length - clampedPan;
    const startIdx = Math.max(0, endIdx - visibleCount);
    return { startIdx, endIdx, slice: candles.slice(startIdx, endIdx) };
  }, [candles, visibleCount, panOffset]);

  const inspectedInfo = useMemo(() => {
    const { startIdx, slice } = sliceMeta;
    if (slice.length === 0) return null;
    const containerW = containerRef.current?.getBoundingClientRect().width ?? 360;
    const plotW = Math.max(80, containerW - 68);
    const barWidth = (plotW * 0.88) / slice.length;

    let localIdx = slice.length - 1;
    if (crosshairActive && crosshairPos) {
      localIdx = Math.min(slice.length - 1, Math.max(0, Math.floor(crosshairPos.x / barWidth)));
    }
    const globalIdx = startIdx + localIdx;
    const bar = slice[localIdx];
    return {
      bar,
      globalIdx,
      sma20: indicators.sma20[globalIdx] ?? null,
      ema50: indicators.ema50[globalIdx] ?? null,
      rsi14: indicators.rsi14[globalIdx] ?? null,
      macdVal: indicators.macd.macd[globalIdx] ?? null,
      macdSig: indicators.macd.signal[globalIdx] ?? null,
    };
  }, [sliceMeta, crosshairActive, crosshairPos, indicators]);

  // Canvas chart renderer matching MT5 Android AMOLED screenshots 222310 / 222401 / 222428
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const W = containerSize.width || container.getBoundingClientRect().width;
    const H = containerSize.height || container.getBoundingClientRect().height;
    if (W <= 0 || H <= 0) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }

    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.floor(W * dpr);
      const targetH = Math.floor(H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bidBoxRef.current = null;
    const scheme = user?.preferences?.chartColorScheme ?? 'green_on_black';
    const chartType = user?.preferences?.chartType ?? 'candlesticks';
    const showAsk = user?.preferences?.showAskLine ?? true;
    const showLevels = user?.preferences?.showTradeLevels ?? true;
    const showVol = user?.preferences?.showVolumes ?? false;

    const useBlack = scheme === 'green_on_black' || isDark;
    const bgColor = useBlack ? '#000000' : '#FFFFFF';
    const gridColor = useBlack ? '#23272F' : '#EDF0F4';
    const textColor = useBlack ? '#9CA3AF' : '#64748B';
    const bullColor =
      scheme === 'black_on_white' && !isDark
        ? '#FFFFFF'
        : useBlack
          ? '#26A69A'
          : '#2196F3';
    const bearColor =
      scheme === 'black_on_white' && !isDark
        ? '#111827'
        : '#EF5350';
    const bullBorder = scheme === 'black_on_white' && !isDark ? '#111827' : bullColor;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, W, H);

    if (candles.length === 0) return;

    const rightMargin = 68;
    const bottomAxisHeight = 22;
    const activeOscCount =
      (!indicatorsHidden && showRsi ? 1 : 0) + (!indicatorsHidden && showMacd ? 1 : 0);
    const singlePaneH = activeOscCount === 2 ? Math.floor(H * 0.16) : Math.floor(H * 0.21);
    const rsiHeight = !indicatorsHidden && showRsi ? singlePaneH : 0;
    const macdHeight = !indicatorsHidden && showMacd ? singlePaneH : 0;
    const plotW = Math.max(80, W - rightMargin);
    const plotH = Math.max(80, H - bottomAxisHeight - rsiHeight - macdHeight);

    const { startIdx, slice } = sliceMeta;
    if (slice.length === 0) return;

    let minPrice = Infinity;
    let maxPrice = -Infinity;
    let maxVol = 1;
    for (const bar of slice) {
      if (bar.low < minPrice) minPrice = bar.low;
      if (bar.high > maxPrice) maxPrice = bar.high;
      if (bar.volume > maxVol) maxVol = bar.volume;
    }
    const rawRange = maxPrice - minPrice;
    const pad = rawRange * 0.1 || (spec?.tickSize ?? 0.001) * 10;
    minPrice -= pad;
    maxPrice += pad;

    const priceToY = (p: number) =>
      plotH - ((p - minPrice) / (maxPrice - minPrice)) * (plotH - 16) - 8;
    const yToPrice = (y: number) =>
      minPrice + ((plotH - 8 - y) / (plotH - 16)) * (maxPrice - minPrice);

    // Nice rounded price gridlines matching MT5 Y-axis steps
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.font = '10px "Roboto", "Inter", monospace';
    ctx.fillStyle = textColor;
    ctx.textAlign = 'left';

    const priceStep = computeNiceStep(maxPrice - minPrice, 8);
    const firstGridPrice = Math.ceil(minPrice / priceStep) * priceStep;
    for (let gp = firstGridPrice; gp <= maxPrice; gp += priceStep) {
      const y = Math.floor(priceToY(gp)) + 0.5;
      if (y < 10 || y > plotH - 6) continue;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.fillText(gp.toFixed(digits), plotW + 5, y + 3);
    }

    const barWidth = (plotW * 0.88) / slice.length; // leave clean empty right margin like MT5
    const timeStep = Math.max(1, Math.floor(slice.length / 4));
    for (let i = 0; i < slice.length; i += timeStep) {
      const x = Math.floor(i * barWidth + barWidth / 2) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, plotH + rsiHeight + macdHeight);
      ctx.stroke();
      const d = new Date(slice[i].time * 1000);
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const label =
        (TF_SECONDS[chartTimeframe] ?? 300) >= 86400
          ? `${d.getDate()} ${monthNames[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`
          : `${d.getDate()} ${monthNames[d.getMonth()]} ${String(d.getHours()).padStart(
              2,
              '0'
            )}:${String(d.getMinutes()).padStart(2, '0')}`;
      ctx.fillText(label, Math.max(2, x - 24), H - 6);
    }
    ctx.setLineDash([]);

    // Volume bars
    if (showVol) {
      for (let i = 0; i < slice.length; i++) {
        const b = slice[i];
        const vh = (b.volume / maxVol) * (plotH * 0.14);
        const x = i * barWidth + barWidth * 0.2;
        const w = Math.max(1.5, barWidth * 0.6);
        ctx.fillStyle = b.close >= b.open ? 'rgba(38,166,154,0.22)' : 'rgba(239,83,80,0.22)';
        ctx.fillRect(x, plotH - vh, w, vh);
      }
    }

    // Price bars / candlesticks / line
    if (chartType === 'line') {
      ctx.strokeStyle = '#26A69A';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      slice.forEach((b, i) => {
        const x = i * barWidth + barWidth / 2;
        const y = priceToY(b.close);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    } else {
      const bodyW = Math.max(2, barWidth * 0.65);
      for (let i = 0; i < slice.length; i++) {
        const b = slice[i];
        const cx = Math.floor(i * barWidth + barWidth / 2) + 0.5;
        const yOpen = priceToY(b.open);
        const yClose = priceToY(b.close);
        const yHigh = priceToY(b.high);
        const yLow = priceToY(b.low);
        const isBull = b.close >= b.open;

        ctx.strokeStyle = isBull ? bullBorder : bearColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, yHigh);
        ctx.lineTo(cx, yLow);
        ctx.stroke();

        if (chartType === 'bars') {
          ctx.beginPath();
          ctx.moveTo(cx - bodyW / 2, yOpen);
          ctx.lineTo(cx, yOpen);
          ctx.moveTo(cx, yClose);
          ctx.lineTo(cx + bodyW / 2, yClose);
          ctx.stroke();
        } else {
          const top = Math.min(yOpen, yClose);
          const height = Math.max(1.5, Math.abs(yClose - yOpen));
          ctx.fillStyle = isBull ? bullColor : bearColor;
          ctx.fillRect(cx - bodyW / 2, top, bodyW, height);
          if (scheme === 'black_on_white' && !isDark && isBull) {
            ctx.strokeStyle = bullBorder;
            ctx.strokeRect(cx - bodyW / 2, top, bodyW, height);
          }
        }
      }
    }

    // Overlays
    if (!indicatorsHidden) {
      const drawOverlayLine = (series: Array<number | null>, color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < slice.length; i++) {
          const val = series[startIdx + i];
          if (val === null || val === undefined) continue;
          const x = i * barWidth + barWidth / 2;
          const y = priceToY(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      };

      if (showSma20) drawOverlayLine(indicators.sma20, '#F59E0B');
      if (showEma50) drawOverlayLine(indicators.ema50, '#8B5CF6');
      if (showBb) {
        const upper: Array<number | null> = [];
        const lower: Array<number | null> = [];
        for (let idx = 0; idx < candles.length; idx++) {
          const mean = indicators.sma20[idx];
          if (mean === null || idx < 19) {
            upper.push(null);
            lower.push(null);
          } else {
            const seg = candles.slice(idx - 19, idx + 1);
            const variance = seg.reduce((s, b) => s + (b.close - mean) ** 2, 0) / 20;
            const sd = Math.sqrt(variance);
            upper.push(mean + 2 * sd);
            lower.push(mean - 2 * sd);
          }
        }
        drawOverlayLine(upper, '#06B6D4');
        drawOverlayLine(lower, '#06B6D4');
      }
    }

    // Chart order preview line (matches blue BUY LIMIT line in screenshot 222413)
    if (chartOrderDockOpen && chartOrderPrice !== null) {
      const yOrder = priceToY(chartOrderPrice);
      if (yOrder >= 0 && yOrder <= plotH) {
        const orderColor = chartOrderType.startsWith('sell') ? '#EF5350' : '#2196F3';
        ctx.strokeStyle = orderColor;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, yOrder);
        ctx.lineTo(plotW, yOrder);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = orderColor;
        ctx.font = '10px "Roboto", sans-serif';
        const tag = `${chartOrderType.replace('_', ' ').toUpperCase()} ${oneClickLot}`;
        ctx.fillText(tag, 6, yOrder - 4);

        ctx.strokeStyle = orderColor;
        ctx.fillStyle = '#000000';
        ctx.fillRect(plotW + 1, yOrder - 8, rightMargin - 3, 16);
        ctx.strokeRect(plotW + 1, yOrder - 8, rightMargin - 3, 16);
        ctx.fillStyle = orderColor;
        ctx.fillText(chartOrderPrice.toFixed(digits), plotW + 5, yOrder + 3);
      }
    }

    // Active position & pending order levels with live floating PnL
    if (showLevels) {
      for (const pos of activePositions) {
        const liveClose = liveQuote
          ? pos.side === 'buy'
            ? liveQuote.bid
            : liveQuote.ask
          : pos.currentPrice;
        const floatingPnl = calculateFloatingProfitUsd({
          side: pos.side,
          volume: pos.volume,
          openPrice: pos.openPrice,
          currentPrice: liveClose,
          spec,
          quotes,
        });
        const totalPosPnl = Number((floatingPnl + pos.swap + pos.commission).toFixed(2));
        const pnlColor = totalPosPnl >= 0 ? '#2196F3' : '#EF5350';
        const pnlLabel = `${totalPosPnl >= 0 ? '+' : ''}${totalPosPnl.toFixed(2)}`;

        const drawLevel = (price: number | null, label: string, color: string, pillBg?: string) => {
          if (price === null) return;
          const y = priceToY(price);
          if (y < 0 || y > plotH) return;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          if (pillBg) {
            ctx.font = 'bold 10px "Roboto", monospace';
            const textW = ctx.measureText(label).width;
            ctx.fillStyle = pillBg;
            ctx.fillRect(4, y - 14, textW + 8, 13);
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(label, 8, y - 4);
          } else {
            ctx.font = '10px "Roboto", sans-serif';
            ctx.fillStyle = color;
            ctx.fillText(label, 6, y - 3);
          }
        };
        drawLevel(
          pos.openPrice,
          `${pos.side.toUpperCase()} ${pos.volume}  ${pnlLabel}`,
          pnlColor,
          pnlColor
        );
        drawLevel(pos.stopLoss, pos.stopLoss !== null ? `SL ${pos.stopLoss.toFixed(digits)}` : 'SL', '#EF5350');
        drawLevel(pos.takeProfit, pos.takeProfit !== null ? `TP ${pos.takeProfit.toFixed(digits)}` : 'TP', '#26A69A');
      }

      for (const ord of pendingOrders) {
        const y = priceToY(ord.requestedPrice);
        if (y >= 0 && y <= plotH) {
          ctx.strokeStyle = '#2196F3';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#2196F3';
          ctx.fillText(`${ord.type.replace('_', ' ').toUpperCase()} ${ord.volume}`, 6, y - 3);
        }
      }
    }

    // Live Ask & Bid Lines + Green/Teal Countdown Tag
    if (liveQuote) {
      if (showAsk) {
        const yAsk = Math.floor(priceToY(liveQuote.ask)) + 0.5;
        if (yAsk >= 0 && yAsk <= plotH) {
          ctx.strokeStyle = '#EF5350';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, yAsk);
          ctx.lineTo(plotW, yAsk);
          ctx.stroke();
        }
      }

      const yBid = Math.floor(priceToY(liveQuote.bid)) + 0.5;
      if (yBid >= 0 && yBid <= plotH) {
        ctx.strokeStyle = '#26A69A';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, yBid);
        ctx.lineTo(plotW, yBid);
        ctx.stroke();

        ctx.fillStyle = '#268C7F';
        ctx.fillRect(plotW + 1, yBid - 2, rightMargin - 2, 24);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 10px "Roboto", monospace';
        ctx.fillText(liveQuote.bid.toFixed(digits), plotW + 4, yBid + 8);
        ctx.font = '9px "Roboto", monospace';
        ctx.fillText(countdownRef.current, plotW + 4, yBid + 19);
        bidBoxRef.current = { yBid, plotW, rightMargin, plotH };
      }
    }

    // RSI Sub-pane
    if (!indicatorsHidden && showRsi) {
      const rsiTop = plotH + 4;
      const rsiH = rsiHeight - 8;
      ctx.strokeStyle = gridColor;
      ctx.strokeRect(0, rsiTop, plotW, rsiH);
      ctx.fillStyle = textColor;
      const latestRsi = indicators.rsi14[candles.length - 1];
      ctx.fillText(
        `RSI(14)${latestRsi !== null ? ` ${latestRsi.toFixed(2)}` : ''}`,
        6,
        rsiTop + 11
      );

      const rsiToY = (r: number) => rsiTop + rsiH - (r / 100) * rsiH;
      ctx.setLineDash([2, 3]);
      [70, 30].forEach((lvl) => {
        const y = rsiToY(lvl);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.fillText(String(lvl), plotW + 5, y + 3);
      });
      ctx.setLineDash([]);

      ctx.strokeStyle = '#2196F3';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < slice.length; i++) {
        const val = indicators.rsi14[startIdx + i];
        if (val === null || val === undefined) continue;
        const x = i * barWidth + barWidth / 2;
        const y = rsiToY(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }

    // MACD(12, 26, 9) Sub-pane
    if (!indicatorsHidden && showMacd) {
      const macdTop = plotH + rsiHeight + 4;
      const macdH = macdHeight - 8;
      ctx.strokeStyle = gridColor;
      ctx.strokeRect(0, macdTop, plotW, macdH);

      let maxAbs = 0;
      for (let i = 0; i < slice.length; i++) {
        const idx = startIdx + i;
        const m = indicators.macd.macd[idx];
        const s = indicators.macd.signal[idx];
        const h = indicators.macd.hist[idx];
        if (m !== null) maxAbs = Math.max(maxAbs, Math.abs(m));
        if (s !== null) maxAbs = Math.max(maxAbs, Math.abs(s));
        if (h !== null) maxAbs = Math.max(maxAbs, Math.abs(h));
      }
      maxAbs = maxAbs || 0.001;
      const midY = macdTop + macdH / 2;
      const valToY = (v: number) => midY - (v / maxAbs) * (macdH * 0.42);

      // Zero line
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(plotW, midY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Histogram bars
      for (let i = 0; i < slice.length; i++) {
        const hVal = indicators.macd.hist[startIdx + i];
        if (hVal === null || hVal === undefined) continue;
        const x = i * barWidth + barWidth * 0.22;
        const w = Math.max(1.5, barWidth * 0.56);
        const yVal = valToY(hVal);
        ctx.fillStyle = hVal >= 0 ? 'rgba(38,166,154,0.55)' : 'rgba(239,83,80,0.55)';
        ctx.fillRect(x, Math.min(midY, yVal), w, Math.max(1, Math.abs(yVal - midY)));
      }

      // MACD & Signal lines
      const drawSubLine = (arr: Array<number | null>, color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < slice.length; i++) {
          const val = arr[startIdx + i];
          if (val === null || val === undefined) continue;
          const x = i * barWidth + barWidth / 2;
          const y = valToY(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      };
      drawSubLine(indicators.macd.macd, '#2196F3');
      drawSubLine(indicators.macd.signal, '#EF5350');

      ctx.fillStyle = textColor;
      const lastMacd = indicators.macd.macd[candles.length - 1];
      const lastSig = indicators.macd.signal[candles.length - 1];
      ctx.fillText(
        `MACD(12,26,9)${
          lastMacd !== null && lastSig !== null
            ? ` ${lastMacd.toFixed(Math.min(digits, 4))} / ${lastSig.toFixed(Math.min(digits, 4))}`
            : ''
        }`,
        6,
        macdTop + 11
      );
    }

    // Crosshair + Point-to-Point Delta Ruler (exact MT5 screenshot 222428)
    if (crosshairActive && crosshairPos) {
      const cx = Math.min(crosshairPos.x, plotW);
      const cy = Math.min(crosshairPos.y, plotH);
      ctx.strokeStyle = useBlack ? '#D1D5DB' : '#334155';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, plotH);
      ctx.moveTo(0, cy);
      ctx.lineTo(plotW, cy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Blue center +
      ctx.strokeStyle = '#2196F3';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy);
      ctx.lineTo(cx + 8, cy);
      ctx.moveTo(cx, cy - 8);
      ctx.lineTo(cx, cy + 8);
      ctx.stroke();

      const p = yToPrice(cy);
      const barIdx = Math.min(slice.length - 1, Math.max(0, Math.floor(cx / barWidth)));
      const globalBarIdx = startIdx + barIdx;

      // Optional Ruler Measurement Line (Anchor -> Current Crosshair)
      if (crosshairAnchor) {
        const anchorLocalIdx = crosshairAnchor.barIdx - startIdx;
        const ax = anchorLocalIdx * barWidth + barWidth / 2;
        const ay = priceToY(crosshairAnchor.price);
        ctx.strokeStyle = '#2196F3';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#2196F3';
        ctx.beginPath();
        ctx.arc(ax, ay, 3.5, 0, Math.PI * 2);
        ctx.fill();

        const barsDiff = globalBarIdx - crosshairAnchor.barIdx;
        const pointsDiff = Math.round((p - crosshairAnchor.price) / (spec?.tickSize ?? 0.0001));
        const pctDiff = crosshairAnchor.price > 0 ? ((p - crosshairAnchor.price) / crosshairAnchor.price) * 100 : 0;
        const rulerLabel = `${barsDiff} / ${pointsDiff >= 0 ? '+' : ''}${pointsDiff} / ${pctDiff.toFixed(2)}%`;
        const boxW = Math.max(130, rulerLabel.length * 6.2 + 12);
        const bx = Math.min(plotW - boxW - 4, Math.max(6, cx + 10));
        const by = Math.max(24, Math.min(plotH - 22, cy - 22));
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(bx, by, boxW, 18);
        ctx.strokeStyle = '#2196F3';
        ctx.strokeRect(bx, by, boxW, 18);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '10px "Roboto", monospace';
        ctx.fillText(rulerLabel, bx + 6, by + 12);
      }

      ctx.fillStyle = '#E5E7EB';
      ctx.fillRect(plotW + 1, cy - 8, rightMargin - 2, 16);
      ctx.fillStyle = '#000000';
      ctx.font = 'bold 10px "Roboto", monospace';
      ctx.fillText(p.toFixed(digits), plotW + 4, cy + 3);

      const d = new Date(slice[barIdx].time * 1000);
      const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const dtText = `${dayNames[d.getDay()]} ${d.getDate()} ${monthNames[d.getMonth()]} '${String(
        d.getFullYear()
      ).slice(2)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      ctx.fillStyle = '#E5E7EB';
      ctx.fillRect(Math.max(4, Math.min(plotW - 120, cx - 58)), H - 18, 118, 15);
      ctx.fillStyle = '#000000';
      ctx.font = '10px "Roboto", sans-serif';
      ctx.fillText(dtText, Math.max(8, Math.min(plotW - 116, cx - 54)), H - 7);
    }

    // Vertical right axis divider
    ctx.strokeStyle = gridColor;
    ctx.beginPath();
    ctx.moveTo(plotW, 0);
    ctx.lineTo(plotW, H);
    ctx.stroke();
    });

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [
    candles,
    sliceMeta,
    liveQuote,
    spec,
    visibleCount,
    panOffset,
    containerSize,
    crosshairActive,
    crosshairPos,
    crosshairAnchor,
    showSma20,
    showEma50,
    showBb,
    showRsi,
    showMacd,
    indicatorsHidden,
    activePositions,
    pendingOrders,
    user?.preferences,
    isDark,
    chartTimeframe,
    indicators,
    chartOrderDockOpen,
    chartOrderPrice,
    chartOrderType,
    oneClickLot,
    digits,
    quotes,
  ]);

  const handlePointerDown = (e: React.PointerEvent) => {
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Multi-touch pinch zoom detection
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStartRef.current = { dist, visibleCount };
      dragRef.current = null;
      return;
    }

    if (crosshairActive && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      setCrosshairPos({ x, y });
      return;
    }
    dragRef.current = { startX: e.clientX, startPan: panOffset };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Handle active 2-finger pinch zoom
    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (dist > 10 && pinchStartRef.current.dist > 10) {
        const scale = pinchStartRef.current.dist / dist;
        const nextCount = Math.round(pinchStartRef.current.visibleCount * scale);
        setVisibleCount(Math.max(20, Math.min(180, nextCount)));
      }
      return;
    }

    if (crosshairActive && containerRef.current && e.buttons === 1) {
      const rect = containerRef.current.getBoundingClientRect();
      setCrosshairPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      return;
    }
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const candleShift = Math.round(dx / 8);
    setPanOffset(
      Math.max(0, Math.min(Math.max(0, candles.length - visibleCount), dragRef.current.startPan + candleShift))
    );
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    dragRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent) => {
    setVisibleCount((prev) => Math.max(20, Math.min(180, prev + (e.deltaY > 0 ? 6 : -6))));
  };

  const setRulerAnchorAtCrosshair = () => {
    if (!crosshairActive || !crosshairPos || !inspectedInfo || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const plotH = Math.max(80, rect.height - 22);
    const { slice } = sliceMeta;
    let minP = Infinity;
    let maxP = -Infinity;
    for (const bar of slice) {
      if (bar.low < minP) minP = bar.low;
      if (bar.high > maxP) maxP = bar.high;
    }
    const pad = (maxP - minP) * 0.1 || (spec?.tickSize ?? 0.001) * 10;
    minP -= pad;
    maxP += pad;
    const priceAtCursor = minP + ((plotH - 8 - crosshairPos.y) / (plotH - 16)) * (maxP - minP);
    setCrosshairAnchor((prev) =>
      prev ? null : { barIdx: inspectedInfo.globalIdx, price: priceAtCursor }
    );
  };

  const togglePinTimeframe = (tf: string) => {
    setPinnedTfs((prev) =>
      prev.includes(tf) ? prev.filter((x) => x !== tf) : [...prev, tf]
    );
  };

  const handleTfPointerDown = (tf: string) => {
    longPressFiredRef.current = false;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      longPressFiredRef.current = true;
      togglePinTimeframe(tf);
    }, 520);
  };

  const handleTfPointerEnd = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const executeOneClick = async (side: 'buy' | 'sell') => {
    if (!activeAccount) {
      setBrokerLoginOpen(true);
      return;
    }
    setChartOrderError(null);
    setOneClickBusy(true);
    try {
      const clampedVol = clampLotSize(oneClickLot, spec);
      const res = await apiFetch('/api/trading/orders', {
        method: 'POST',
        body: JSON.stringify({
          accountId: activeAccount.id,
          symbol: selectedSymbol,
          side,
          type: 'market',
          volume: clampedVol,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setChartOrderError(data.error || 'Order rejected.');
        return;
      }
      await Promise.all([refreshTradingState(), refreshAccounts()]);
    } catch {
      setChartOrderError('Network error while sending order.');
    } finally {
      setOneClickBusy(false);
    }
  };

  const submitChartOrderDock = async () => {
    if (!activeAccount) {
      setBrokerLoginOpen(true);
      return;
    }
    setChartOrderError(null);
    setOneClickBusy(true);
    try {
      const side: 'buy' | 'sell' = chartOrderType.startsWith('sell') ? 'sell' : 'buy';
      const clampedVol = clampLotSize(oneClickLot, spec);
      const res = await apiFetch('/api/trading/orders', {
        method: 'POST',
        body: JSON.stringify({
          accountId: activeAccount.id,
          symbol: selectedSymbol,
          side,
          type: chartOrderType,
          volume: clampedVol,
          requestedPrice: chartOrderType === 'market' ? undefined : chartOrderPrice ?? undefined,
          stopLoss: chartOrderSl,
          takeProfit: chartOrderTp,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setChartOrderError(data.error || 'Order rejected.');
        return;
      }
      await Promise.all([refreshTradingState(), refreshAccounts()]);
      setChartOrderDockOpen(false);
      setActiveTab('trade');
    } catch {
      setChartOrderError('Network error while placing order.');
    } finally {
      setOneClickBusy(false);
    }
  };

  // Full-screen "Indicators on Step Index, M5" screen (exact screenshot 222420)
  if (indicatorsScreenOpen) {
    return (
      <div className="flex flex-col h-full bg-white dark:bg-[#000000]">
        <header className="h-14 px-2 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => setIndicatorsScreenOpen(false)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-900 dark:text-white"
              aria-label="Back to chart"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="text-[17px] font-medium text-slate-900 dark:text-white truncate">
              Indicators on {selectedSymbol}, {chartTimeframe}
            </h1>
          </div>
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setIndicatorsHidden((v) => !v)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 dark:text-slate-300"
              aria-label="Toggle visibility"
            >
              {indicatorsHidden ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSma20(false);
                setShowEma50(false);
                setShowBb(false);
                setShowRsi(false);
                setShowMacd(false);
              }}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 dark:text-slate-300"
              aria-label="Remove all indicators"
            >
              <Trash2 className="w-5 h-5" />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-2 space-y-4">
          <div>
            <div className="flex items-center justify-between py-2">
              <span className="text-xs font-bold uppercase tracking-wide text-[#2196F3]">
                MAIN CHART & OSCILLATORS
              </span>
              <button
                type="button"
                onClick={() => setAddIndicatorMenuOpen((v) => !v)}
                className="text-[#2196F3] font-serif italic text-[20px] font-bold flex items-center"
                aria-label="Add indicator"
              >
                <span>f</span>
                <span className="text-xs not-italic ml-0.5">+</span>
              </button>
            </div>

            {addIndicatorMenuOpen && (
              <div className="bg-slate-50 dark:bg-[#1C2026] rounded-xl border border-slate-200 dark:border-white/10 divide-y divide-slate-100 dark:divide-white/5 mb-3">
                {[
                  { label: 'Moving Average (SMA 20)', val: showSma20, setter: setShowSma20 },
                  { label: 'Exponential MA (EMA 50)', val: showEma50, setter: setShowEma50 },
                  { label: 'Bollinger Bands (20, 2)', val: showBb, setter: setShowBb },
                  { label: 'Relative Strength Index (RSI 14)', val: showRsi, setter: setShowRsi },
                  { label: 'MACD (12, 26, 9)', val: showMacd, setter: setShowMacd },
                ].map((item) => (
                  <label
                    key={item.label}
                    className="px-4 py-3 flex items-center justify-between text-sm text-slate-900 dark:text-white cursor-pointer"
                  >
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={item.val}
                      onChange={(e) => item.setter(e.target.checked)}
                      className="w-4 h-4 accent-[#2196F3]"
                    />
                  </label>
                ))}
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-white/5">
              {showSma20 && (
                <div className="py-3 flex items-center justify-between text-sm text-slate-900 dark:text-white">
                  <span>Moving Average (20)</span>
                  <button type="button" onClick={() => setShowSma20(false)} className="text-[#EF5350]">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
              {showEma50 && (
                <div className="py-3 flex items-center justify-between text-sm text-slate-900 dark:text-white">
                  <span>Exponential Moving Average (50)</span>
                  <button type="button" onClick={() => setShowEma50(false)} className="text-[#EF5350]">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
              {showBb && (
                <div className="py-3 flex items-center justify-between text-sm text-slate-900 dark:text-white">
                  <span>Bollinger Bands (20, 2)</span>
                  <button type="button" onClick={() => setShowBb(false)} className="text-[#EF5350]">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
              {showRsi && (
                <div className="py-3 flex items-center justify-between text-sm text-slate-900 dark:text-white">
                  <span>Relative Strength Index (14)</span>
                  <button type="button" onClick={() => setShowRsi(false)} className="text-[#EF5350]">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
              {showMacd && (
                <div className="py-3 flex items-center justify-between text-sm text-slate-900 dark:text-white">
                  <span>MACD (12, 26, 9)</span>
                  <button type="button" onClick={() => setShowMacd(false)} className="text-[#EF5350]">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isDownTick = liveQuote?.direction === 'down';
  const oneClickBtnColor = isDownTick
    ? 'bg-[#C62828] active:bg-[#B71C1C]'
    : 'bg-[#1565C0] active:bg-[#0D47A1]';

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#000000]">
      {/* Exact Screenshot 222401 Top Timeframe Ribbon OR Standard Chart Header */}
      {topRibbonOpen ? (
        <header className="h-12 bg-white dark:bg-[#000000] px-2 flex items-center justify-between gap-1 shrink-0">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {pinnedTfs.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => {
                  setChartTimeframe(tf);
                  setTopRibbonOpen(false);
                }}
                className={`px-2 py-1 text-[13px] font-medium whitespace-nowrap ${
                  chartTimeframe === tf ? 'text-[#2196F3]' : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setTopRibbonOpen(false);
              setSettingsView('charts');
              setActiveTab('settings');
            }}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-600 dark:text-slate-300"
            aria-label="Chart settings"
          >
            <SettingsIcon className="w-5 h-5" />
          </button>
        </header>
      ) : (
        <header className="h-12 bg-white dark:bg-[#000000] px-1.5 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-800 dark:text-white lg:hidden"
            aria-label="Menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="flex-1 flex items-center px-1 gap-2">
            {crosshairActive && crosshairPos && (
              <button
                type="button"
                onClick={setRulerAnchorAtCrosshair}
                className={`px-2 py-1 rounded text-[11px] font-medium border ${
                  crosshairAnchor
                    ? 'border-[#2196F3] bg-[#2196F3]/15 text-[#2196F3]'
                    : 'border-slate-300 dark:border-white/20 text-slate-500 dark:text-slate-300'
                }`}
              >
                {crosshairAnchor ? 'Clear Ruler' : 'Ruler A→B'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() =>
                void updatePreferences({ showAskLine: !(user?.preferences?.showAskLine ?? true) })
              }
              title="Toggle Ask price line"
              className={`min-h-[32px] px-1.5 rounded text-[11px] font-semibold border transition-colors ${
                user?.preferences?.showAskLine ?? true
                  ? 'border-[#EF5350]/60 text-[#EF5350] bg-[#EF5350]/10'
                  : 'border-slate-300 dark:border-white/15 text-slate-400'
              }`}
            >
              Ask
            </button>
            <button
              type="button"
              onClick={() => setCrosshairActive((v) => !v)}
              title="Crosshair"
              className={`min-h-[44px] min-w-[42px] flex items-center justify-center ${
                crosshairActive ? 'text-[#2196F3]' : 'text-slate-700 dark:text-white'
              }`}
            >
              <Crosshair className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setIndicatorsScreenOpen(true)}
              title="Indicators"
              className="min-h-[44px] min-w-[42px] flex items-center justify-center text-slate-700 dark:text-white font-serif italic text-[19px] font-semibold"
            >
              ƒ
            </button>
            <button
              type="button"
              onClick={() => setTimeframeModalOpen(true)}
              title="Timeframe"
              className="min-h-[44px] min-w-[42px] flex items-center justify-center text-[14px] font-medium text-slate-900 dark:text-white"
            >
              {chartTimeframe}
            </button>
            <button
              type="button"
              onClick={() => setOneClickOpen((v) => !v)}
              title="One-Click Trading"
              className="min-h-[44px] min-w-[42px] flex items-center justify-center"
            >
              <span className="w-5 h-5 rounded-full border-2 border-[#2196F3] flex items-center justify-center overflow-hidden">
                <span className="w-1/2 h-full bg-[#2196F3]" />
                <span className="w-1/2 h-full bg-[#EF5350]" />
              </span>
            </button>
            <button
              type="button"
              onClick={() => setChartOrderDockOpen((v) => !v)}
              onDoubleClick={() => setNewOrderSymbol(selectedSymbol)}
              title="Trade on chart"
              className="min-h-[44px] min-w-[42px] flex items-center justify-center text-[#2196F3]"
            >
              <PlusSquare className="w-5 h-5" />
            </button>
          </div>
        </header>
      )}

      {/* One-Click Trading Header Strip (exact screenshots 222413 blue / 222428 red down-tick) */}
      {oneClickOpen && liveQuote && (
        <div className="grid grid-cols-3 h-11 shrink-0 border-y border-white/10">
          <button
            type="button"
            disabled={oneClickBusy}
            onClick={() => void executeOneClick('sell')}
            className={`${oneClickBtnColor} text-white px-2.5 flex flex-col justify-center text-left transition-colors`}
          >
            <span className="text-[9px] uppercase tracking-wider opacity-85 leading-none">SELL</span>
            <span className="text-[14px] font-semibold tabular-nums leading-tight">
              {liveQuote.bid.toFixed(digits)}
            </span>
          </button>
          <div className="bg-white dark:bg-[#000000] flex items-center justify-between px-2 border-x border-slate-200 dark:border-white/10">
            <button
              type="button"
              onClick={() =>
                setOneClickLot((l) => clampLotSize(l - (spec?.volumeStep ?? 0.01), spec))
              }
              className="p-1 text-slate-400 hover:text-white"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
            <span className="text-[13px] font-medium text-slate-900 dark:text-white tabular-nums">
              {oneClickLot.toFixed(lotPrecision)}
            </span>
            <button
              type="button"
              onClick={() =>
                setOneClickLot((l) => clampLotSize(l + (spec?.volumeStep ?? 0.01), spec))
              }
              className="p-1 text-slate-400 hover:text-white"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            disabled={oneClickBusy}
            onClick={() => void executeOneClick('buy')}
            className={`${oneClickBtnColor} text-white px-2.5 flex flex-col justify-center text-right transition-colors`}
          >
            <span className="text-[9px] uppercase tracking-wider opacity-85 leading-none">BUY</span>
            <span className="text-[14px] font-semibold tabular-nums leading-tight">
              {liveQuote.ask.toFixed(digits)}
            </span>
          </button>
        </div>
      )}

      {chartOrderError && (
        <div className="px-3 py-1.5 bg-red-950/80 border-b border-red-900 text-[11px] text-red-200 flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">{chartOrderError}</span>
          <button
            type="button"
            onClick={() => setChartOrderError(null)}
            className="text-red-300 font-semibold shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Interactive Chart Area */}
      <div className="relative flex-1 min-h-0" ref={containerRef}>
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={() => {
            if (crosshairActive) setRulerAnchorAtCrosshair();
          }}
          onWheel={handleWheel}
          className="w-full h-full touch-none block cursor-crosshair"
        />

        {/* Top-left Symbol Dropdown Trigger + TF + OHLC Bar Readout (exact MT5 screenshot 222310 / 222355) */}
        <div className="absolute top-1.5 left-1.5 z-10 max-w-[78%]">
          <button
            type="button"
            onClick={() => setSymbolPickerOpen((v) => !v)}
            className="flex items-center gap-1 text-[12px] leading-tight text-left"
          >
            <span className="font-semibold text-[#2196F3]">{selectedSymbol}</span>
            <span className="text-[9px] text-[#2196F3]">▾</span>
            <span className="font-medium text-slate-900 dark:text-white ml-0.5">
              {chartTimeframe}
            </span>
            {chartSource && (
              <span className="ml-1.5 text-[10px] text-slate-400 dark:text-[#6B7280] truncate max-w-[140px]">
                · {chartSource}
              </span>
            )}
            {liveQuote?.marketClosed ? (
              <span className="ml-1.5 text-[10px] font-medium text-amber-500 shrink-0">
                · Market closed
              </span>
            ) : !liveQuote || liveQuote.isLive === false || liveQuote.stale ? (
              <span className="ml-1.5 text-[10px] font-medium text-amber-500 shrink-0">
                · Delayed
              </span>
            ) : (
              <span
                className="ml-1.5 inline-flex items-center gap-1 text-[10px] font-medium text-emerald-500 shrink-0"
                title="Live tick feed active"
              >
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Live
              </span>
            )}
          </button>
          <div className="pointer-events-none text-[11px] text-slate-400 dark:text-[#D1D5DB] leading-tight mt-0.5">
            {spec?.description || selectedSymbol}
          </div>

          {(user?.preferences?.showOhlc ?? true) && inspectedInfo?.bar && (
            <div className="pointer-events-none text-[10px] font-mono-num text-slate-500 dark:text-[#9CA3AF] leading-tight mt-0.5 tabular-nums">
              O:{inspectedInfo.bar.open.toFixed(digits)}{' '}
              H:{inspectedInfo.bar.high.toFixed(digits)}{' '}
              L:{inspectedInfo.bar.low.toFixed(digits)}{' '}
              C:{inspectedInfo.bar.close.toFixed(digits)}
            </div>
          )}

          {!indicatorsHidden && (showSma20 || showEma50 || showBb) && inspectedInfo && (
            <div className="pointer-events-none flex flex-wrap gap-2 text-[10px] font-mono-num leading-tight mt-0.5">
              {showSma20 && inspectedInfo.sma20 !== null && (
                <span className="text-[#F59E0B]">
                  MA(20): {inspectedInfo.sma20.toFixed(digits)}
                </span>
              )}
              {showEma50 && inspectedInfo.ema50 !== null && (
                <span className="text-[#8B5CF6]">
                  EMA(50): {inspectedInfo.ema50.toFixed(digits)}
                </span>
              )}
              {showBb && inspectedInfo.sma20 !== null && (
                <span className="text-[#06B6D4]">BB(20,2)</span>
              )}
            </div>
          )}

          {symbolPickerOpen && (
            <div className="mt-1 w-52 max-h-72 overflow-y-auto bg-white dark:bg-[#22262E] rounded-xl shadow-2xl border border-slate-200 dark:border-white/10 divide-y divide-slate-100 dark:divide-white/5">
              {watchlist.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => {
                    setSelectedSymbol(sym);
                    setSymbolPickerOpen(false);
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-[13px] font-medium ${
                    sym === selectedSymbol
                      ? 'text-[#2196F3] bg-blue-500/10'
                      : 'text-[#2196F3] hover:bg-white/5'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Bottom-right Zoom / Scroll-to-Latest / Timeframe Ribbon Toggle */}
        <div className="absolute bottom-7 right-[72px] z-10 flex items-center gap-1">
          {panOffset > 0 && (
            <button
              type="button"
              onClick={() => setPanOffset(0)}
              className="w-7 h-7 rounded-full bg-slate-200/80 dark:bg-[#1C2026]/90 border border-slate-300 dark:border-white/15 flex items-center justify-center text-slate-700 dark:text-white"
              aria-label="Scroll to latest"
              title="Scroll to latest candle"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setVisibleCount((prev) => Math.max(20, prev - 10))}
            className="w-7 h-7 rounded-full bg-slate-200/70 dark:bg-[#1C2026]/80 border border-slate-300/60 dark:border-white/10 flex items-center justify-center text-slate-600 dark:text-slate-300"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setVisibleCount((prev) => Math.min(180, prev + 10))}
            className="w-7 h-7 rounded-full bg-slate-200/70 dark:bg-[#1C2026]/80 border border-slate-300/60 dark:border-white/10 flex items-center justify-center text-slate-600 dark:text-slate-300"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setTopRibbonOpen((v) => !v)}
          className="absolute bottom-7 right-1.5 z-10 px-2 py-1 text-slate-400 dark:text-white/80 hover:text-white"
          aria-label="Toggle timeframe bar"
        >
          <MoreHorizontal className="w-5 h-5" />
        </button>

        {loading && candles.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">
            Loading live market chart...
          </div>
        )}

        {!loading && candles.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center px-6">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {chartSource || 'Live market candles temporarily unavailable for this instrument.'}
            </div>
            <button
              type="button"
              onClick={() => void loadCandles(false)}
              className="px-3.5 py-1.5 rounded-full bg-[#2196F3] text-white text-xs font-medium inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Feed
            </button>
          </div>
        )}
      </div>

      {/* Bottom Order-on-Chart Bar (exact screenshot 222413 bottom) */}
      {chartOrderDockOpen && (
        <div className="bg-white dark:bg-[#14171D] border-t border-slate-200 dark:border-white/10 px-3 py-2.5 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setNewOrderSymbol(selectedSymbol)}
              className="flex items-center gap-1.5 text-[14px] font-medium text-slate-900 dark:text-white"
            >
              <span>{selectedSymbol}</span>
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
            </button>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const base = chartOrderPrice ?? liveQuote?.bid ?? 0;
                  setEditingChartSlTp((v) => (v === 'sl' ? null : 'sl'));
                  if (!chartOrderSl && base > 0) {
                    setChartOrderSl(Number((base - (spec?.tickSize ?? 0.0001) * 150).toFixed(digits)));
                  }
                }}
                className="w-8 h-8 rounded-full border border-[#EF5350] text-[#EF5350] text-[11px] font-semibold flex items-center justify-center"
              >
                SL
              </button>
              <button
                type="button"
                onClick={() => {
                  const base = chartOrderPrice ?? liveQuote?.ask ?? 0;
                  setEditingChartSlTp((v) => (v === 'tp' ? null : 'tp'));
                  if (!chartOrderTp && base > 0) {
                    setChartOrderTp(Number((base + (spec?.tickSize ?? 0.0001) * 150).toFixed(digits)));
                  }
                }}
                className="w-8 h-8 rounded-full border border-[#26A69A] text-[#26A69A] text-[11px] font-semibold flex items-center justify-center"
              >
                TP
              </button>
              <button
                type="button"
                disabled={oneClickBusy}
                onClick={() => void submitChartOrderDock()}
                className="w-8 h-8 flex items-center justify-center text-[#2196F3]"
                aria-label="Place order"
              >
                <ArrowRight className="w-5 h-5" />
              </button>
            </div>
          </div>

          {editingChartSlTp && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-400 uppercase font-semibold">{editingChartSlTp}:</span>
              <input
                type="number"
                step={spec?.tickSize ?? 0.0001}
                value={editingChartSlTp === 'sl' ? chartOrderSl ?? '' : chartOrderTp ?? ''}
                onChange={(e) => {
                  const val = e.target.value ? Number(e.target.value) : null;
                  if (editingChartSlTp === 'sl') setChartOrderSl(val);
                  else setChartOrderTp(val);
                }}
                className="flex-1 h-8 px-2 bg-black border border-white/15 rounded text-white font-mono-num"
              />
            </div>
          )}

          <div className="flex items-center gap-4 overflow-x-auto no-scrollbar text-[13px] pt-0.5">
            {(
              [
                ['market', 'Market Execution'],
                ['buy_limit', 'Buy Limit'],
                ['sell_limit', 'Sell Limit'],
                ['buy_stop', 'Buy Stop'],
                ['sell_stop', 'Sell Stop'],
                ['buy_stop_limit', 'Buy Stop Limit'],
                ['sell_stop_limit', 'Sell Stop Limit'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setChartOrderType(k)}
                className={`whitespace-nowrap font-medium ${
                  chartOrderType === k ? 'text-[#2196F3]' : 'text-slate-400 dark:text-[#9CA3AF]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Timeframe Selection Modal (exact screenshot 222413 with long-press pin on all groups) */}
      {timeframeModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-5"
          onClick={() => setTimeframeModalOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#232730] rounded-2xl p-5 space-y-5 shadow-2xl border border-slate-200 dark:border-white/10"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="text-center text-[13px] font-semibold text-slate-900 dark:text-white mb-3">
                Minutes
              </div>
              <div className="grid grid-cols-5 gap-2">
                {MINUTES_TFS.map((tf) => {
                  const active = chartTimeframe === tf;
                  const pinned = pinnedTfs.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      onPointerDown={() => handleTfPointerDown(tf)}
                      onPointerUp={handleTfPointerEnd}
                      onPointerLeave={handleTfPointerEnd}
                      onClick={() => {
                        if (longPressFiredRef.current) return;
                        setChartTimeframe(tf);
                        setTimeframeModalOpen(false);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        togglePinTimeframe(tf);
                      }}
                      className={`h-9 rounded text-[12px] font-medium border ${
                        active
                          ? 'bg-[#2196F3] text-white border-[#2196F3]'
                          : pinned
                            ? 'bg-transparent text-slate-800 dark:text-white border-[#2196F3]/80'
                            : 'bg-slate-100 dark:bg-[#313641] text-slate-700 dark:text-slate-200 border-transparent'
                      }`}
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-center text-[13px] font-semibold text-slate-900 dark:text-white mb-3">
                Hours
              </div>
              <div className="grid grid-cols-5 gap-2">
                {HOURS_TFS.map((tf) => {
                  const active = chartTimeframe === tf;
                  const pinned = pinnedTfs.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      onPointerDown={() => handleTfPointerDown(tf)}
                      onPointerUp={handleTfPointerEnd}
                      onPointerLeave={handleTfPointerEnd}
                      onClick={() => {
                        if (longPressFiredRef.current) return;
                        setChartTimeframe(tf);
                        setTimeframeModalOpen(false);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        togglePinTimeframe(tf);
                      }}
                      className={`h-9 rounded text-[12px] font-medium border ${
                        active
                          ? 'bg-[#2196F3] text-white border-[#2196F3]'
                          : pinned
                            ? 'bg-transparent text-slate-800 dark:text-white border-[#2196F3]/80'
                            : 'bg-slate-100 dark:bg-[#313641] text-slate-700 dark:text-slate-200 border-transparent'
                      }`}
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-center text-[13px] font-semibold text-slate-900 dark:text-white mb-3">
                Days
              </div>
              <div className="flex items-center justify-center gap-2">
                {DAYS_TFS.map((tf) => {
                  const active = chartTimeframe === tf;
                  const pinned = pinnedTfs.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      onPointerDown={() => handleTfPointerDown(tf)}
                      onPointerUp={handleTfPointerEnd}
                      onPointerLeave={handleTfPointerEnd}
                      onClick={() => {
                        if (longPressFiredRef.current) return;
                        setChartTimeframe(tf);
                        setTimeframeModalOpen(false);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        togglePinTimeframe(tf);
                      }}
                      className={`w-16 h-9 rounded text-[12px] font-medium border ${
                        active
                          ? 'bg-[#2196F3] text-white border-[#2196F3]'
                          : pinned
                            ? 'bg-transparent text-slate-800 dark:text-white border-[#2196F3]/80'
                            : 'bg-slate-100 dark:bg-[#313641] text-slate-700 dark:text-slate-200 border-transparent'
                      }`}
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-slate-100 dark:bg-[#1B1E26] rounded-xl px-3 py-2.5 flex items-center gap-3 text-[11px] text-slate-500 dark:text-[#9CA3AF]">
              <Hand className="w-5 h-5 text-slate-300 shrink-0" />
              <span>Long-press a timeframe to add or remove it from the chart menu</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
