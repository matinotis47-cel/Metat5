import { marketData, type SymbolSpec } from './marketData.ts';
import { tradeDerivClient } from './tradeDerivClient.ts';

export interface BrokerInstrumentEntry {
  brokerSymbol: string;
  terminalSymbol: string | null;
  derivSymbol: string | null;
  displayName: string;
  market: string;
  offered: boolean;
  tradable: boolean;
  digits?: number;
  contractSize?: number;
  minVolume?: number;
  maxVolume?: number;
  volumeStep?: number;
  pipSize?: number;
  tickSize?: number;
  aliases: string[];
}

export interface InstrumentCatalogSnapshot {
  status: 'live' | 'stale' | 'unconfigured' | 'unavailable';
  fetchedAt: string | null;
  error: string | null;
  entries: BrokerInstrumentEntry[];
}

const CATALOG_FRESH_TTL_MS = 60_000;
const CATALOG_FAILURE_BACKOFF_MS = 15_000;

function normalizeKey(raw: string | undefined | null): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s/_-]+/g, '');
}

function readOptionalNum(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function readOptionalBool(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const low = v.trim().toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes' || low === 'open' || low === 'active') return true;
    if (low === 'false' || low === '0' || low === 'no' || low === 'closed' || low === 'disabled' || low === 'inactive') {
      return false;
    }
  }
  return fallback;
}

function parseBrokerInstrument(raw: Record<string, any>): BrokerInstrumentEntry | null {
  const brokerSymbol = String(
    raw.brokerSymbol ??
      raw.broker_symbol ??
      raw.symbol ??
      raw.code ??
      raw.instrument ??
      raw.ticker ??
      ''
  ).trim();
  if (!brokerSymbol) return null;

  const rawDeriv = String(
    raw.derivSymbol ?? raw.deriv_symbol ?? raw.underlyingSymbol ?? raw.underlying_symbol ?? ''
  ).trim();
  const rawMt5 = String(raw.mt5Symbol ?? raw.mt5_symbol ?? raw.terminalSymbol ?? raw.terminal_symbol ?? '').trim();
  const displayName = String(raw.displayName ?? raw.display_name ?? raw.name ?? brokerSymbol).trim();

  const candidateLookupKeys = [brokerSymbol, rawDeriv, rawMt5, displayName].filter(Boolean);
  let matchedSpec: SymbolSpec | undefined;
  for (const cand of candidateLookupKeys) {
    const resolved = marketData.resolveSymbol(cand);
    if (resolved) {
      matchedSpec = marketData.getSpec(resolved);
      if (matchedSpec) break;
    }
  }

  const aliases = Array.from(
    new Set(
      [
        brokerSymbol,
        rawDeriv,
        rawMt5,
        ...(Array.isArray(raw.aliases) ? raw.aliases.filter((a: unknown): a is string => typeof a === 'string') : []),
      ]
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  const rawStatus = String(raw.status ?? '').trim().toLowerCase();
  const offered =
    raw.offered !== undefined
      ? readOptionalBool(raw.offered, true)
      : raw.enabled !== undefined
        ? readOptionalBool(raw.enabled, true)
        : raw.isActive !== undefined
          ? readOptionalBool(raw.isActive, true)
          : raw.is_active !== undefined
            ? readOptionalBool(raw.is_active, true)
            : rawStatus !== 'disabled' && rawStatus !== 'removed' && rawStatus !== 'inactive';

  const tradable =
    offered &&
    (raw.tradable !== undefined
      ? readOptionalBool(raw.tradable, true)
      : raw.tradeable !== undefined
        ? readOptionalBool(raw.tradeable, true)
        : raw.isTradingSuspended !== undefined
          ? !readOptionalBool(raw.isTradingSuspended, false)
          : raw.is_trading_suspended !== undefined
            ? !readOptionalBool(raw.is_trading_suspended, false)
            : rawStatus !== 'suspended' && rawStatus !== 'close_only' && rawStatus !== 'readonly');

  const digits = readOptionalNum(raw.digits ?? raw.precision);
  const contractSize = readOptionalNum(raw.contractSize ?? raw.contract_size);
  const minVolume = readOptionalNum(raw.minVolume ?? raw.min_volume ?? raw.minLot ?? raw.min_lot);
  const maxVolume = readOptionalNum(raw.maxVolume ?? raw.max_volume ?? raw.maxLot ?? raw.max_lot);
  const volumeStep = readOptionalNum(raw.volumeStep ?? raw.volume_step ?? raw.lotStep ?? raw.lot_step);
  const pipSize = readOptionalNum(raw.pipSize ?? raw.pip_size ?? raw.pip);
  const tickSize = readOptionalNum(raw.tickSize ?? raw.tick_size ?? raw.point);

  return {
    brokerSymbol,
    terminalSymbol: matchedSpec?.symbol ?? null,
    derivSymbol: rawDeriv || matchedSpec?.derivSymbol || null,
    displayName,
    market: String(raw.market ?? raw.category ?? raw.assetClass ?? matchedSpec?.category ?? 'unknown').trim(),
    offered,
    tradable,
    digits: digits !== undefined && digits >= 0 && digits <= 10 ? Math.floor(digits) : undefined,
    contractSize: contractSize !== undefined && contractSize > 0 ? contractSize : undefined,
    minVolume: minVolume !== undefined && minVolume > 0 ? minVolume : undefined,
    maxVolume: maxVolume !== undefined && maxVolume > 0 ? maxVolume : undefined,
    volumeStep: volumeStep !== undefined && volumeStep > 0 ? volumeStep : undefined,
    pipSize: pipSize !== undefined && pipSize > 0 ? pipSize : undefined,
    tickSize: tickSize !== undefined && tickSize > 0 ? tickSize : undefined,
    aliases,
  };
}

function extractRawInstruments(payload: Record<string, any>): Array<Record<string, any>> {
  const candidates = [
    payload.instruments,
    payload.symbols,
    payload.active_symbols,
    payload.items,
    payload.data?.instruments,
    payload.data?.symbols,
    payload.data,
  ];
  for (const cand of candidates) {
    if (Array.isArray(cand)) {
      return cand.filter((item): item is Record<string, any> => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
    }
  }
  return [];
}

class TradeDerivInstrumentCatalogService {
  private entries: BrokerInstrumentEntry[] = [];
  private byNormalizedKey = new Map<string, BrokerInstrumentEntry>();
  private fetchedAtMs = 0;
  private lastFailureAtMs = 0;
  private lastError: string | null = null;
  private inflight: Promise<InstrumentCatalogSnapshot> | null = null;

  private rebuildIndex(entries: BrokerInstrumentEntry[]): void {
    const map = new Map<string, BrokerInstrumentEntry>();
    for (const entry of entries) {
      const keys = [
        entry.brokerSymbol,
        entry.terminalSymbol ?? '',
        entry.derivSymbol ?? '',
        entry.displayName,
        ...entry.aliases,
      ];
      for (const k of keys) {
        const norm = normalizeKey(k);
        if (norm && !map.has(norm)) {
          map.set(norm, entry);
        }
      }
    }
    this.entries = entries;
    this.byNormalizedKey = map;
  }

  public clearCache(): void {
    this.entries = [];
    this.byNormalizedKey.clear();
    this.fetchedAtMs = 0;
    this.lastFailureAtMs = 0;
    this.lastError = null;
  }

  public getSnapshotSync(): InstrumentCatalogSnapshot {
    if (!tradeDerivClient.isConfigured()) {
      return { status: 'unconfigured', fetchedAt: null, error: null, entries: [] };
    }
    if (this.entries.length === 0) {
      return {
        status: 'unavailable',
        fetchedAt: null,
        error: this.lastError,
        entries: [],
      };
    }
    const fresh = Date.now() - this.fetchedAtMs < CATALOG_FRESH_TTL_MS;
    return {
      status: fresh ? 'live' : 'stale',
      fetchedAt: new Date(this.fetchedAtMs).toISOString(),
      error: this.lastError,
      entries: this.entries,
    };
  }

  public async getCatalog(forceRefresh = false): Promise<InstrumentCatalogSnapshot> {
    if (!tradeDerivClient.isConfigured()) {
      return { status: 'unconfigured', fetchedAt: null, error: null, entries: [] };
    }
    const now = Date.now();
    if (!forceRefresh && this.entries.length > 0 && now - this.fetchedAtMs < CATALOG_FRESH_TTL_MS) {
      return this.getSnapshotSync();
    }
    if (!forceRefresh && this.lastFailureAtMs > 0 && now - this.lastFailureAtMs < CATALOG_FAILURE_BACKOFF_MS) {
      return this.getSnapshotSync();
    }
    if (this.inflight) return this.inflight;

    this.inflight = (async () => {
      try {
        const res = await tradeDerivClient.getInstruments();
        if (!res.ok) {
          this.lastFailureAtMs = Date.now();
          this.lastError = res.error;
          return this.getSnapshotSync();
        }
        const rawList = extractRawInstruments(res.data);
        const parsed = rawList
          .map((item) => parseBrokerInstrument(item))
          .filter((item): item is BrokerInstrumentEntry => item !== null);
        this.rebuildIndex(parsed);
        this.fetchedAtMs = Date.now();
        this.lastFailureAtMs = 0;
        this.lastError = null;
        return {
          status: 'live' as const,
          fetchedAt: new Date(this.fetchedAtMs).toISOString(),
          error: null,
          entries: this.entries,
        };
      } catch (err: any) {
        this.lastFailureAtMs = Date.now();
        this.lastError = err?.message ? String(err.message).slice(0, 160) : 'Catalog fetch failed.';
        return this.getSnapshotSync();
      } finally {
        this.inflight = null;
      }
    })();

    return this.inflight;
  }

  public lookupEntry(symbol: string, spec?: SymbolSpec): BrokerInstrumentEntry | null {
    const candidates = [symbol, spec?.symbol ?? '', spec?.derivSymbol ?? '', spec?.description ?? ''];
    for (const cand of candidates) {
      const norm = normalizeKey(cand);
      if (!norm) continue;
      const hit = this.byNormalizedKey.get(norm);
      if (hit) return hit;
    }
    return null;
  }

  /**
   * Resolves a terminal symbol against the authoritative TradeDeriv broker instrument catalog.
   * Fail-closed when the broker catalog is live/populated and explicitly omits or disables the symbol.
   * Never invents broker specs or bypasses broker rejection.
   */
  public async resolveForExecution(symbol: string): Promise<{
    catalogStatus: InstrumentCatalogSnapshot['status'];
    allowed: boolean;
    brokerSymbol: string;
    entry: BrokerInstrumentEntry | null;
    reason?: string;
    code?: string;
  }> {
    const spec = marketData.getSpec(symbol);
    const catalog = await this.getCatalog();

    if (catalog.status === 'unconfigured') {
      return {
        catalogStatus: 'unconfigured',
        allowed: false,
        brokerSymbol: symbol,
        entry: null,
        reason: 'Broker integration is not configured.',
        code: 'broker_not_configured',
      };
    }

    // If the broker catalog is unreachable or returned empty list, defer to broker API validation rather than inventing availability
    if (catalog.entries.length === 0) {
      return {
        catalogStatus: catalog.status,
        allowed: true,
        brokerSymbol: spec?.derivSymbol && !marketData.getSpec(spec.derivSymbol) ? spec.derivSymbol : symbol,
        entry: null,
      };
    }

    const entry = this.lookupEntry(symbol, spec);
    if (!entry) {
      return {
        catalogStatus: catalog.status,
        allowed: false,
        brokerSymbol: symbol,
        entry: null,
        reason: `Instrument "${symbol}" is not offered by the broker.`,
        code: 'INSTRUMENT_NOT_OFFERED',
      };
    }
    if (!entry.offered) {
      return {
        catalogStatus: catalog.status,
        allowed: false,
        brokerSymbol: entry.brokerSymbol,
        entry,
        reason: `Instrument "${symbol}" is currently disabled by the broker.`,
        code: 'INSTRUMENT_NOT_OFFERED',
      };
    }
    if (!entry.tradable) {
      return {
        catalogStatus: catalog.status,
        allowed: false,
        brokerSymbol: entry.brokerSymbol,
        entry,
        reason: `Instrument "${symbol}" is temporarily suspended or not tradable.`,
        code: 'INSTRUMENT_NOT_TRADABLE',
      };
    }
    return {
      catalogStatus: catalog.status,
      allowed: true,
      brokerSymbol: entry.brokerSymbol,
      entry,
    };
  }
}

export const instrumentCatalog = new TradeDerivInstrumentCatalogService();
