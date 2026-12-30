import MetaApi from 'metaapi.cloud-sdk/esm-node';
import type {
  MetaApiCloudType,
  OrderRecord,
  PositionRecord,
  TradingAccountRecord,
  TradingHistoryRecord,
} from '../../db/schema.ts';
import {
  decryptCredentials,
  generateTicketNumber,
} from '../services/crypto.ts';
import { marketData, type CandleBar, TIMEFRAME_SECONDS } from '../services/marketData.ts';
import { store } from '../services/store.ts';
import {
  calculatePositionProfitUsd,
  calculateRequiredMarginUsd,
  type ClosePositionParams,
  type ConnectBrokerParams,
  type IBrokerAdapter,
  type ModifyPositionParams,
  type PlaceOrderParams,
} from './adapter.ts';

export interface CustomEaDeployResult {
  confirmed: boolean;
  supported: boolean;
  metaapiCloudType: MetaApiCloudType | null;
  targetRef: string | null;
  details: Record<string, unknown>;
  error: string | null;
}

export interface BrokerSyncResult {
  syncedAt: string;
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  positionsCount: number;
  ordersCount: number;
  connectionStatus: 'connected' | 'disconnected' | 'error' | 'connecting';
  metaapiCloudType: MetaApiCloudType | null;
}

const sdkClients = new Map<string, MetaApi>();

export function mapMt4TimeframeToMetaApi(timeframe: string): string {
  const tf = timeframe.trim().toUpperCase();
  switch (tf) {
    case 'M1':
    case '1M':
      return '1m';
    case 'M2':
    case '2M':
      return '2m';
    case 'M3':
    case '3M':
      return '3m';
    case 'M4':
    case '4M':
      return '4m';
    case 'M5':
    case '5M':
      return '5m';
    case 'M6':
    case '6M':
      return '6m';
    case 'M10':
    case '10M':
      return '10m';
    case 'M12':
    case '12M':
      return '12m';
    case 'M15':
    case '15M':
      return '15m';
    case 'M20':
    case '20M':
      return '20m';
    case 'M30':
    case '30M':
      return '30m';
    case 'H1':
    case '1H':
      return '1h';
    case 'H2':
    case '2H':
      return '2h';
    case 'H3':
    case '3H':
      return '3h';
    case 'H4':
    case '4H':
      return '4h';
    case 'H6':
    case '6H':
      return '6h';
    case 'H8':
    case '8H':
      return '8h';
    case 'H12':
    case '12H':
      return '12h';
    case 'D1':
    case '1D':
      return '1d';
    case 'W1':
    case '1W':
      return '1w';
    case 'MN':
    case 'MN1':
    case '1MN':
      return '1mn';
    default:
      return '1h';
  }
}

export function buildMetaApiKeywords(params: {
  brokerName: string;
  brokerCompany?: string;
  serverName: string;
}): string[] {
  const brokerRoot = params.brokerName
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/[\s-]+/)[0];
  const serverPrefix = params.serverName.split(/[-_\s]+/)[0]?.trim();
  const companyTokens = (params.brokerCompany ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  // MetaApi enforces a strict maxItems limit on keywords; keep at most 3 high-signal terms
  return Array.from(
    new Set(
      [
        companyTokens[0],
        brokerRoot || params.brokerName.trim(),
        params.serverName.trim(),
        serverPrefix,
      ].filter((k): k is string => Boolean(k && k.length >= 2))
    )
  ).slice(0, 3);
}

function extractValidationDetails(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const details = (err as any).details;
  if (!details) return '';
  if (Array.isArray(details)) {
    const parts = details
      .map((item: any) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const field = item.parameter || item.path || item.field || item.instancePath;
          const msg = item.message || item.msg || JSON.stringify(item);
          return field ? `${String(field)}: ${String(msg)}` : String(msg);
        }
        return String(item);
      })
      .filter(Boolean);
    return parts.join('; ');
  }
  if (typeof details === 'object') {
    return Object.entries(details as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join('; ');
  }
  return String(details);
}

export function formatMetaApiConnectError(
  errOrMessage: unknown,
  params: { serverName: string; platform?: 'mt4' | 'mt5'; brokerName?: string }
): string {
  const msg =
    typeof errOrMessage === 'string'
      ? errOrMessage
      : String((errOrMessage as any)?.message ?? '');
  const details = typeof errOrMessage === 'string' ? '' : extractValidationDetails(errOrMessage);
  const platformLabel = (params.platform ?? 'mt5').toUpperCase();
  const isCredentialOrProfileErr =
    /servers\.dat|broker\.srv|provisioning profile|not able to connect to your broker/i.test(msg);

  if (isCredentialOrProfileErr) {
    const refMatch = msg.match(/\(([0-9a-f]{16,})\)/i);
    const refTag = refMatch ? ` [Ref: ${refMatch[1]}]` : '';
    const serverLower = params.serverName.toLowerCase();
    const derivHint = serverLower.includes('deriv')
      ? ' For Deriv, use your MT5 trading password from Trader\'s Hub (not your Deriv web login password) and confirm whether your account is on DerivSVG-Demo, DerivSVG-Server, DerivSVG-Server-02, or DerivSVG-Server-03.'
      : '';
    const fileHint = platformLabel === 'MT4' ? 'broker.srv' : 'servers.dat';

    return `MetaApi could not log into ${params.serverName} (${platformLabel}). Check that: (1) the exact ${platformLabel} server name matches your broker dashboard, (2) you entered your ${platformLabel} trading password (not your web portal password), or (3) if your broker is unlisted in MetaApi, upload ${fileHint} to a Provisioning Profile at app.metaapi.cloud and set its Profile ID in Server & Account Setup.${derivHint}${refTag}`;
  }

  const isBillingOrTopUpErr =
    /top up your account|awaitDeposit|insufficient.*(balance|funds|credit)|payment required/i.test(msg);

  if (isBillingOrTopUpErr) {
    const refMatch = msg.match(/\(([0-9a-f]{16,})\)/i);
    const refTag = refMatch ? ` [Ref: ${refMatch[1]}]` : '';
    return `Account ${params.serverName} (${platformLabel}) was registered automatically on MetaApi using your single METAAPI_TOKEN, but MetaApi paused cloud terminal deployment because your MetaApi billing balance needs a top-up at app.metaapi.cloud.${refTag}`;
  }

  if (details) {
    const cleanMsg = msg.replace(/\s*Request URL:.*$/i, '').trim();
    return `${cleanMsg || `MetaApi validation failed for ${params.serverName}`} — ${details}`;
  }

  return msg || `Failed to connect ${platformLabel} account on ${params.serverName}.`;
}

const brokerSymbolCache = new Map<string, { brokerSymbol: string; cachedAt: number }>();

/**
 * MetaApi Cloud Adapter (Official metaapi.cloud-sdk)
 * Supports authorized MT4 (cloud-g1 / cloud-g2) and MT5 broker servers
 * plus G1 Custom Expert Advisor deployment when supported by MetaApi & broker.
 */
export class MetaApiBrokerAdapter implements IBrokerAdapter {
  public readonly type = 'metaapi' as const;

  public isConfigured(): boolean {
    return Boolean(process.env.METAAPI_TOKEN?.trim());
  }

  private getToken(): string {
    const token = process.env.METAAPI_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'MetaApi connectivity requires METAAPI_TOKEN to be configured in server environment variables.'
      );
    }
    return token;
  }

  private getSdk(token = this.getToken()): MetaApi {
    let client = sdkClients.get(token);
    if (!client) {
      client = new MetaApi(token, {
        application: 'mt5-hybrid-terminal',
        requestTimeout: 30,
        connectTimeout: 60,
      });
      sdkClients.set(token, client);
    }
    return client;
  }

  private async findMatchingProvisioningProfileId(
    api: MetaApi,
    platform: 'mt4' | 'mt5',
    keywords: string[],
    serverName: string
  ): Promise<string | undefined> {
    try {
      const profiles = await api.provisioningProfileApi.getProvisioningProfilesWithInfiniteScrollPagination({
        version: platform === 'mt4' ? 4 : 5,
        status: 'active',
      });
      if (!Array.isArray(profiles) || profiles.length === 0) return undefined;

      const needles = [serverName, ...keywords].map((n) => n.toLowerCase()).filter((n) => n.length >= 3);
      const exact = profiles.find((p: any) => {
        const name = String(p.name ?? '').toLowerCase();
        return needles.some((needle) => name.includes(needle));
      });
      return exact?.id;
    } catch {
      return undefined;
    }
  }

  async connectAccount(params: ConnectBrokerParams) {
    const token = this.getToken();
    if (!params.password) {
      throw new Error('Broker account password is required for MetaTrader server login.');
    }

    const cleanLogin = String(params.accountNumber ?? '').trim();
    const cleanServerName = String(params.serverName ?? '').trim();
    const platform = params.platform ?? 'mt5';
    if (!/^\d+$/.test(cleanLogin)) {
      throw new Error(
        `MetaTrader ${platform.toUpperCase()} Login must contain digits only (received "${cleanLogin}").`
      );
    }

    const api = this.getSdk(token);
    const cloudType: MetaApiCloudType =
      params.metaapiCloudType ?? (platform === 'mt4' ? 'cloud-g1' : 'cloud-g2');
    const isVercel = Boolean(process.env.VERCEL);
    const deadlineMs = Date.now() + (isVercel ? 16_000 : 75_000);

    // Reuse an already-provisioned MetaApi account matching login + server when present
    let account: any = null;
    try {
      const filtered = await api.metatraderAccountApi.getAccountsWithInfiniteScrollPagination({
        query: cleanLogin,
      });
      account = filtered.find(
        (a: any) =>
          String(a.login) === cleanLogin &&
          String(a.server).toLowerCase() === cleanServerName.toLowerCase()
      );
      if (!account) {
        const all = await api.metatraderAccountApi.getAccountsWithInfiniteScrollPagination();
        account = all.find(
          (a: any) =>
            String(a.login) === cleanLogin &&
            String(a.server).toLowerCase() === cleanServerName.toLowerCase()
        );
      }
    } catch {
      // Proceed to create if listing isn't available
    }

    const keywords = buildMetaApiKeywords({
      brokerName: params.brokerName,
      brokerCompany: params.brokerCompany,
      serverName: cleanServerName,
    });
    const explicitProfileId =
      params.provisioningProfileId?.trim() ||
      process.env.METAAPI_PROVISIONING_PROFILE_ID?.trim() ||
      undefined;

    let justRedeployed = false;
    if (!account) {
      const reliability = (
        process.env.METAAPI_RELIABILITY === 'high' ? 'high' : 'regular'
      ) as 'high' | 'regular';

      const buildCreatePayload = (profileId?: string, includeKeywords = true) => ({
        name: (params.accountName || `${params.brokerName} ${cleanLogin}`).trim().slice(0, 120),
        type: cloudType,
        login: cleanLogin,
        password: params.password!,
        server: cleanServerName,
        platform,
        reliability,
        magic: 55005,
        quoteStreamingIntervalInSeconds: 2.5,
        ...(includeKeywords && keywords.length > 0 ? { keywords } : {}),
        ...(profileId ? { provisioningProfileId: profileId } : {}),
        ...(cloudType === 'cloud-g1' ? { symbol: 'EURUSD' } : {}),
      });

      const createWithFallback = async (profileId?: string) => {
        try {
          return await api.metatraderAccountApi.createAccount(buildCreatePayload(profileId, true));
        } catch (firstErr: any) {
          const isValidation =
            firstErr?.name === 'ValidationError' ||
            firstErr?.status === 400 ||
            /validation failed/i.test(String(firstErr?.message ?? ''));
          if (isValidation) {
            const detailStr = extractValidationDetails(firstErr).toLowerCase();
            if (!detailStr || detailStr.includes('keyword')) {
              return await api.metatraderAccountApi.createAccount(
                buildCreatePayload(profileId, false)
              );
            }
          }
          throw firstErr;
        }
      };

      try {
        account = await createWithFallback(explicitProfileId);
      } catch (err: any) {
        const rawMsg = String(err?.message ?? '');
        if (!explicitProfileId && /servers\.dat|broker\.srv|provisioning profile/i.test(rawMsg)) {
          const matchedProfileId = await this.findMatchingProvisioningProfileId(
            api,
            platform,
            keywords,
            cleanServerName
          );
          if (matchedProfileId) {
            try {
              account = await createWithFallback(matchedProfileId);
            } catch (retryErr: any) {
              throw new Error(formatMetaApiConnectError(retryErr, { ...params, serverName: cleanServerName }));
            }
          } else {
            throw new Error(formatMetaApiConnectError(err, { ...params, serverName: cleanServerName }));
          }
        } else {
          throw new Error(formatMetaApiConnectError(err, { ...params, serverName: cleanServerName }));
        }
      }
      justRedeployed = true;
    } else if (account.connectionStatus !== 'CONNECTED') {
      const userAccounts = await store.listAccountsByUser(params.userId);
      const localMatch = userAccounts.find(
        (a) =>
          a.externalAccountRef === account.id ||
          (a.accountNumber === String(params.accountNumber) &&
            a.serverName.toLowerCase() === params.serverName.toLowerCase())
      );
      const prevPass = localMatch ? this.getDecryptedPassword(localMatch) : null;
      const createdMs =
        account.createdAt instanceof Date ? account.createdAt.getTime() : Date.now();
      const staleDisconnected =
        account.state === 'DEPLOYED' &&
        account.connectionStatus === 'DISCONNECTED_FROM_BROKER' &&
        Date.now() - createdMs > 120_000;

      if ((prevPass !== null && prevPass !== params.password) || staleDisconnected) {
        try {
          await account.update({
            name: account.name || params.accountName || `${params.brokerName} ${cleanLogin}`,
            password: params.password,
            server: cleanServerName,
            magic: account.magic || 55005,
          });
          await account.redeploy();
        } catch (deployErr: any) {
          throw new Error(formatMetaApiConnectError(deployErr, { ...params, serverName: cleanServerName }));
        }
        justRedeployed = true;
      }
    }

    try {
      if (account.state === 'DEPLOY_FAILED' || account.state === 'REDEPLOY_FAILED') {
        await account.redeploy();
        justRedeployed = true;
      } else if (account.state !== 'DEPLOYED' && account.state !== 'DEPLOYING') {
        await account.deploy();
        justRedeployed = true;
      }
    } catch (deployErr: any) {
      throw new Error(formatMetaApiConnectError(deployErr, { ...params, serverName: cleanServerName }));
    }

    while (Date.now() < deadlineMs) {
      if (account.state === 'DEPLOY_FAILED' || account.state === 'REDEPLOY_FAILED') {
        throw new Error(
          `MetaApi deployment failed for ${params.serverName} (${account.id}). Verify server name and MT credentials.`
        );
      }
      if (account.state === 'DEPLOYED' && account.connectionStatus === 'CONNECTED') {
        break;
      }
      const sleepMs = Math.min(1500, Math.max(250, deadlineMs - Date.now()));
      if (sleepMs <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, sleepMs));
      try {
        await account.reload();
      } catch {
        // Ignore transient reload error and continue within budget
      }
    }

    if (account.state === 'DEPLOY_FAILED' || account.state === 'REDEPLOY_FAILED') {
      throw new Error(
        `MetaApi deployment failed for ${params.serverName} (${account.id}). Verify server name and MT credentials.`
      );
    }

    if (account.state === 'DEPLOYED' && account.connectionStatus === 'CONNECTED') {
      const remSec = Math.max(5, Math.floor((deadlineMs - Date.now()) / 1000));
      try {
        const connection = account.getRPCConnection();
        await connection.connect();
        await connection.waitSynchronized(remSec);
        const info = await connection.getAccountInformation();

        return {
          balance: Number(info.balance ?? 0),
          equity: Number(info.equity ?? info.balance ?? 0),
          margin: Number(info.margin ?? 0),
          freeMargin: Number(info.freeMargin ?? info.equity ?? 0),
          leverage: Number(info.leverage ?? params.leverage ?? 100),
          currency: String(info.currency ?? params.currency ?? 'USD'),
          externalAccountRef: account.id,
          connectionStatus: 'connected' as const,
          metaapiCloudType: (account.type as MetaApiCloudType) ?? cloudType,
          message: `Connected ${platform.toUpperCase()} account to ${params.serverName} via MetaApi (${account.type})`,
        };
      } catch {
        // Terminal is connected to broker, RPC state sync still completing
      }
    }

    const createdMs = account.createdAt instanceof Date ? account.createdAt.getTime() : Date.now();
    if (
      !justRedeployed &&
      account.state === 'DEPLOYED' &&
      account.connectionStatus === 'DISCONNECTED_FROM_BROKER' &&
      Date.now() - createdMs > 150_000
    ) {
      throw new Error(
        `Broker server ${params.serverName} could not authenticate login ${params.accountNumber} (${account.connectionStatus}, MetaApi ID: ${account.id}). Verify your MT${platform === 'mt4' ? '4' : '5'} password and exact server name.`
      );
    }

    return {
      balance: 0,
      equity: 0,
      margin: 0,
      freeMargin: 0,
      leverage: Number(params.leverage ?? 100),
      currency: String(params.currency ?? 'USD'),
      externalAccountRef: account.id,
      connectionStatus: 'connecting' as const,
      metaapiCloudType: (account.type as MetaApiCloudType) ?? cloudType,
      message: `Cloud terminal provisioned (${account.id}) for ${params.serverName}; completing broker handshake...`,
    };
  }

  /**
   * Resolves broker-specific symbol suffixes (e.g. Exness EURUSDm, Pepperstone EURUSD.r, IC Markets EURUSD.a)
   * and common CFD index aliases against the connected broker's live symbol list.
   */
  private async resolveBrokerSymbol(
    connection: any,
    canonicalSymbol: string,
    cacheScope?: string
  ): Promise<string> {
    const cacheKey = cacheScope ? `${cacheScope}:${canonicalSymbol.toUpperCase()}` : null;
    if (cacheKey) {
      const cached = brokerSymbolCache.get(cacheKey);
      if (cached && Date.now() - cached.cachedAt < 10 * 60_000) {
        return cached.brokerSymbol;
      }
    }

    try {
      const symbols = (await connection.getSymbols()) as string[] | undefined;
      if (!Array.isArray(symbols) || symbols.length === 0) return canonicalSymbol;

      const byLower = new Map<string, string>(symbols.map((s) => [s.toLowerCase(), s]));
      const exact = byLower.get(canonicalSymbol.toLowerCase());
      if (exact) {
        if (cacheKey) brokerSymbolCache.set(cacheKey, { brokerSymbol: exact, cachedAt: Date.now() });
        return exact;
      }

      const aliasRoots: Record<string, string[]> = {
        US30: ['US30', 'DJ30', 'WS30', 'US30Cash'],
        US100: ['US100', 'USTEC', 'NAS100', 'NDX100'],
        SPX500: ['SPX500', 'US500', 'SP500'],
        GER40: ['GER40', 'DE40', 'DAX40', 'GER30'],
        UK100: ['UK100', 'FTSE100'],
      };
      const roots = aliasRoots[canonicalSymbol.toUpperCase()] ?? [canonicalSymbol];
      const suffixes = ['', 'm', 'c', '.a', '.r', '.raw', '.ecn', '.pro', '.std', 'micro', '#', '+', '.i', '_i'];

      for (const root of roots) {
        for (const suffix of suffixes) {
          const found = byLower.get(`${root}${suffix}`.toLowerCase());
          if (found) {
            if (cacheKey) brokerSymbolCache.set(cacheKey, { brokerSymbol: found, cachedAt: Date.now() });
            return found;
          }
        }
      }
      return canonicalSymbol;
    } catch {
      return canonicalSymbol;
    }
  }

  /**
   * Fetches authentic broker historical OHLCV candles from MetaApi for a connected MT4/MT5 account.
   * Respects a strict 4.5s timeout so charts seamlessly fall back to live exchange feeds if broker terminal is busy.
   */
  async getHistoricalCandles(
    account: TradingAccountRecord,
    canonicalSymbol: string,
    timeframe: string,
    count: number
  ): Promise<{ candles: CandleBar[]; source: string } | null> {
    if (!this.isConfigured() || !account.externalAccountRef || account.connectionStatus !== 'connected') {
      return null;
    }

    const spec = marketData.getSpec(canonicalSymbol);
    const digits = spec?.digits ?? 5;
    const tf = timeframe.trim().toUpperCase();
    const metaTf = mapMt4TimeframeToMetaApi(tf);
    const stepSec = TIMEFRAME_SECONDS[tf] ?? 3600;

    try {
      const api = this.getSdk();
      const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500));

      const fetchWork = (async (): Promise<{ candles: CandleBar[]; source: string } | null> => {
        const mtAccount = await api.metatraderAccountApi.getAccount(account.externalAccountRef!);
        if (mtAccount.state !== 'DEPLOYED' || mtAccount.connectionStatus !== 'CONNECTED') {
          return null;
        }

        const connection = mtAccount.getRPCConnection();
        await connection.connect();
        const brokerSymbol = await this.resolveBrokerSymbol(
          connection,
          canonicalSymbol,
          account.externalAccountRef!
        );

        const startTime = new Date(Date.now() - Math.max(count + 12, 180) * stepSec * 1000);
        const raw = await mtAccount.getHistoricalCandles(brokerSymbol, metaTf, startTime, count);
        if (!Array.isArray(raw) || raw.length === 0) {
          return null;
        }

        const bars: CandleBar[] = raw
          .map((c: any) => ({
            time: Math.floor(new Date(c.time).getTime() / 1000),
            open: Number(Number(c.open).toFixed(digits)),
            high: Number(Number(c.high).toFixed(digits)),
            low: Number(Number(c.low).toFixed(digits)),
            close: Number(Number(c.close).toFixed(digits)),
            volume: Math.max(1, Math.round(Number(c.tickVolume ?? c.volume ?? 1))),
          }))
          .filter((b) => Number.isFinite(b.time) && b.open > 0 && b.close > 0)
          .sort((a, b) => a.time - b.time)
          .slice(-count);

        if (bars.length === 0) return null;

        // Also update live bid/ask if RPC terminal has a current symbol price cached
        try {
          const priceObj = await connection.getSymbolPrice(brokerSymbol, false);
          if (priceObj && Number(priceObj.bid) > 0) {
            marketData.updateExternalQuote(
              canonicalSymbol,
              Number(priceObj.bid),
              Number(priceObj.ask) > Number(priceObj.bid) ? Number(priceObj.ask) : null,
              `MetaApi (${account.serverName})`
            );
          }
        } catch {
          // Optional quote refresh
        }

        const merged = marketData.mergeQuoteIntoCandles(canonicalSymbol, tf, bars);
        return {
          candles: merged,
          source: `MetaApi (${account.serverName} · ${brokerSymbol})`,
        };
      })();

      return await Promise.race([fetchWork, timeoutPromise]);
    } catch {
      return null;
    }
  }

  /**
   * Refreshes real-time broker quotes for requested symbols on a connected MetaApi account.
   */
  async getBrokerQuotes(account: TradingAccountRecord, symbols: string[]): Promise<void> {
    if (!this.isConfigured() || !account.externalAccountRef || account.connectionStatus !== 'connected') {
      return;
    }
    try {
      const api = this.getSdk();
      const timeoutPromise = new Promise<void>((resolve) => setTimeout(resolve, 2500));
      const work = (async () => {
        const mtAccount = await api.metatraderAccountApi.getAccount(account.externalAccountRef!);
        if (mtAccount.state !== 'DEPLOYED' || mtAccount.connectionStatus !== 'CONNECTED') return;
        const connection = mtAccount.getRPCConnection();
        await connection.connect();
        await Promise.allSettled(
          symbols.slice(0, 12).map(async (sym) => {
            const brokerSymbol = await this.resolveBrokerSymbol(
              connection,
              sym,
              account.externalAccountRef!
            );
            const priceObj = await connection.getSymbolPrice(brokerSymbol, false);
            if (priceObj && Number(priceObj.bid) > 0) {
              marketData.updateExternalQuote(
                sym,
                Number(priceObj.bid),
                Number(priceObj.ask) > Number(priceObj.bid) ? Number(priceObj.ask) : null,
                `MetaApi (${account.serverName})`
              );
            }
          })
        );
      })();
      await Promise.race([work, timeoutPromise]);
    } catch {
      // Non-fatal fallback to public feeds
    }
  }

  /**
   * Inspects whether a connected account supports official MetaApi Custom EA deployment
   * (requires MT4 version === 4 and cloud-g1 architecture without DLL dependencies).
   */
  async inspectCustomEaSupport(account: TradingAccountRecord, requiresDll: boolean): Promise<{
    supported: boolean;
    metaapiCloudType: MetaApiCloudType | null;
    reason: string;
  }> {
    if (account.platform !== 'mt4') {
      return {
        supported: false,
        metaapiCloudType: account.metaapiCloudType ?? null,
        reason: 'MT4 EX4 binaries cannot run on MT5 accounts.',
      };
    }
    if (requiresDll) {
      return {
        supported: false,
        metaapiCloudType: account.metaapiCloudType ?? null,
        reason: 'MetaApi cloud EAs do not permit DLL imports; Windows VPS MT4 execution required.',
      };
    }
    if (!this.isConfigured()) {
      return {
        supported: false,
        metaapiCloudType: account.metaapiCloudType ?? null,
        reason: 'METAAPI_TOKEN is not configured; routing MT4 EX4 execution to Windows VPS.',
      };
    }
    if (account.adapterType !== 'metaapi' || !account.externalAccountRef) {
      return {
        supported: false,
        metaapiCloudType: account.metaapiCloudType ?? null,
        reason: 'Account is not provisioned with a MetaApi externalAccountRef; routing to Windows VPS.',
      };
    }

    try {
      const api = this.getSdk();
      const mtAccount = await api.metatraderAccountApi.getAccount(account.externalAccountRef);
      const cloudType = (mtAccount.type as MetaApiCloudType) ?? null;
      if (mtAccount.version !== 4) {
        return {
          supported: false,
          metaapiCloudType: cloudType,
          reason: `MetaApi account version is MT${mtAccount.version}; EX4 requires MT4.`,
        };
      }
      if (mtAccount.type !== 'cloud-g1') {
        return {
          supported: false,
          metaapiCloudType: cloudType,
          reason: `MetaApi account type is ${mtAccount.type}; custom EA uploads require cloud-g1 (falling back to Windows VPS).`,
        };
      }
      return {
        supported: true,
        metaapiCloudType: 'cloud-g1',
        reason: 'Confirmed MetaApi MT4 cloud-g1 account ready for official custom EA upload.',
      };
    } catch (err: any) {
      return {
        supported: false,
        metaapiCloudType: account.metaapiCloudType ?? null,
        reason: err?.message || 'Unable to verify MetaApi G1 compatibility; falling back to Windows VPS.',
      };
    }
  }

  /**
   * Attempts official MetaApi Custom EA provisioning & EX4 upload on MT4 cloud-g1.
   * Never fabricates success: checks account version/type, uploads real EX4 bytes, and reloads state.
   */
  async deployCustomEa(params: {
    account: TradingAccountRecord;
    expertId: string;
    symbol: string;
    timeframe: string;
    presetIni: string;
    ex4Buffer: Buffer;
    requiresDll: boolean;
  }): Promise<CustomEaDeployResult> {
    const check = await this.inspectCustomEaSupport(params.account, params.requiresDll);
    if (!check.supported || !params.account.externalAccountRef) {
      return {
        confirmed: false,
        supported: false,
        metaapiCloudType: check.metaapiCloudType,
        targetRef: params.account.externalAccountRef ?? null,
        details: { reason: check.reason },
        error: check.reason,
      };
    }

    try {
      const api = this.getSdk();
      const mtAccount = await api.metatraderAccountApi.getAccount(params.account.externalAccountRef);
      if (mtAccount.state !== 'DEPLOYED') {
        await mtAccount.deploy();
        await mtAccount.waitDeployed(120);
      }
      await mtAccount.waitConnected(90);

      const period = mapMt4TimeframeToMetaApi(params.timeframe);
      const presetBase64 = Buffer.from(params.presetIni, 'utf8').toString('base64');

      const ea = await mtAccount.createExpertAdvisor(params.expertId, {
        period,
        symbol: params.symbol,
        preset: presetBase64,
      });

      await ea.uploadFile(params.ex4Buffer);
      await ea.reload();

      if (!ea.fileUploaded) {
        return {
          confirmed: false,
          supported: true,
          metaapiCloudType: 'cloud-g1',
          targetRef: `${mtAccount.id}:${params.expertId}`,
          details: { fileUploaded: false, period, symbol: params.symbol },
          error: 'MetaApi accepted EA descriptor but EX4 upload confirmation was false.',
        };
      }

      return {
        confirmed: true,
        supported: true,
        metaapiCloudType: 'cloud-g1',
        targetRef: `${mtAccount.id}:${params.expertId}`,
        details: {
          expertId: ea.expertId,
          symbol: ea.symbol,
          period: ea.period,
          fileUploaded: ea.fileUploaded,
          connectionStatus: mtAccount.connectionStatus,
        },
        error: null,
      };
    } catch (err: any) {
      const msg = err?.message || 'MetaApi custom EA upload rejected';
      const unsupported =
        /not supported|cloud-g1|cloud-g2|dll|forbidden|403|400/i.test(msg);
      return {
        confirmed: false,
        supported: !unsupported,
        metaapiCloudType: check.metaapiCloudType,
        targetRef: params.account.externalAccountRef ?? null,
        details: { sdkError: msg },
        error: msg,
      };
    }
  }

  async removeCustomEa(account: TradingAccountRecord, expertId: string): Promise<{ removed: boolean; error: string | null }> {
    if (!this.isConfigured() || !account.externalAccountRef) {
      return { removed: false, error: 'MetaApi account or token unavailable.' };
    }
    try {
      const api = this.getSdk();
      const mtAccount = await api.metatraderAccountApi.getAccount(account.externalAccountRef);
      const ea = await mtAccount.getExpertAdvisor(expertId);
      await ea.remove();
      return { removed: true, error: null };
    } catch (err: any) {
      return { removed: false, error: err?.message || 'MetaApi EA removal skipped' };
    }
  }

  /**
   * Synchronizes genuine broker balance, equity, margin, open positions, and pending orders
   * from MetaApi SDK into UnifiedStore idempotently.
   */
  async syncAccountSnapshot(account: TradingAccountRecord): Promise<BrokerSyncResult> {
    const token = this.getToken();
    if (!account.externalAccountRef) {
      throw new Error('Missing MetaApi externalAccountRef on account.');
    }

    const isVercel = Boolean(process.env.VERCEL);
    const deadlineMs = Date.now() + (isVercel ? 12_000 : 45_000);

    const api = this.getSdk(token);
    const mtAccount = await api.metatraderAccountApi.getAccount(account.externalAccountRef);
    const metaapiCloudType = (mtAccount.type as MetaApiCloudType) ?? account.metaapiCloudType ?? null;

    if (mtAccount.state === 'UNDEPLOYED' || mtAccount.state === 'CREATED' || mtAccount.state === 'DRAFT') {
      await mtAccount.deploy();
    } else if (mtAccount.state === 'DEPLOY_FAILED' || mtAccount.state === 'REDEPLOY_FAILED') {
      await store.updateAccount(account.id, { connectionStatus: 'error', metaapiCloudType });
      throw new Error(
        `MetaApi deployment failed for ${account.serverName}. Verify your server name and trading credentials.`
      );
    }

    while (Date.now() < deadlineMs) {
      const currentState = mtAccount.state as string;
      if (currentState === 'DEPLOYED' && mtAccount.connectionStatus === 'CONNECTED') {
        break;
      }
      if (currentState === 'DEPLOY_FAILED' || currentState === 'REDEPLOY_FAILED') {
        await store.updateAccount(account.id, { connectionStatus: 'error', metaapiCloudType });
        throw new Error(`MetaApi deployment failed for ${account.serverName}.`);
      }
      const sleepMs = Math.min(1500, Math.max(250, deadlineMs - Date.now()));
      if (sleepMs <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, sleepMs));
      try {
        await mtAccount.reload();
      } catch {
        // Ignore transient reload failure
      }
    }

    if (mtAccount.state !== 'DEPLOYED' || mtAccount.connectionStatus !== 'CONNECTED') {
      const createdMs =
        mtAccount.createdAt instanceof Date ? mtAccount.createdAt.getTime() : Date.now();
      const pendingStatus =
        mtAccount.state === 'DEPLOYED' &&
        mtAccount.connectionStatus === 'DISCONNECTED_FROM_BROKER' &&
        Date.now() - createdMs > 150_000
          ? 'disconnected'
          : 'connecting';

      await store.updateAccount(account.id, {
        connectionStatus: pendingStatus,
        metaapiCloudType,
      });

      return {
        syncedAt: new Date().toISOString(),
        balance: account.balance,
        equity: account.equity,
        margin: account.margin,
        freeMargin: account.freeMargin,
        positionsCount: (await store.listPositionsByAccount(account.id)).length,
        ordersCount: (await store.listOrdersByAccount(account.id)).filter((o) => o.status === 'pending').length,
        connectionStatus: pendingStatus,
        metaapiCloudType,
      };
    }

    const connection = mtAccount.getRPCConnection();
    await connection.connect();
    const syncWaitSec = Math.max(8, Math.floor((deadlineMs - Date.now()) / 1000));
    await connection.waitSynchronized(syncWaitSec);

    const [info, brokerPositions, brokerOrders] = await Promise.all([
      connection.getAccountInformation(),
      connection.getPositions(),
      connection.getOrders(),
    ]);

    const existingPositions = await store.listPositionsByAccount(account.id);
    const seenExtPosIds = new Set<string>();

    for (const bp of brokerPositions) {
      const extId = String(bp.id);
      seenExtPosIds.add(extId);
      const side = String(bp.type).includes('BUY') ? 'buy' : 'sell';
      const existing = existingPositions.find((p) => p.externalPositionId === extId);

      if (existing) {
        await store.updatePosition(existing.id, {
          currentPrice: Number(bp.currentPrice ?? existing.currentPrice),
          stopLoss: bp.stopLoss ?? null,
          takeProfit: bp.takeProfit ?? null,
          swap: Number(bp.swap ?? 0),
          profit: Number(bp.profit ?? 0),
        });
      } else {
        const order = await store.createOrder({
          ticketNumber: Number(bp.id) || generateTicketNumber(),
          accountId: account.id,
          userId: account.userId,
          symbol: bp.symbol,
          side,
          type: 'market',
          volume: Number(bp.volume),
          requestedPrice: Number(bp.openPrice),
          stopLoss: bp.stopLoss ?? null,
          takeProfit: bp.takeProfit ?? null,
          deviation: 10,
          comment: bp.comment ?? 'MetaApi Sync',
          status: 'filled',
          externalOrderId: extId,
          filledPrice: Number(bp.openPrice),
          filledAt: bp.time ? new Date(bp.time).toISOString() : new Date().toISOString(),
        });
        await store.createPosition({
          ticketNumber: order.ticketNumber,
          accountId: account.id,
          userId: account.userId,
          orderId: order.id,
          symbol: bp.symbol,
          side,
          volume: Number(bp.volume),
          openPrice: Number(bp.openPrice),
          currentPrice: Number(bp.currentPrice ?? bp.openPrice),
          stopLoss: bp.stopLoss ?? null,
          takeProfit: bp.takeProfit ?? null,
          swap: Number(bp.swap ?? 0),
          commission: Number(bp.commission ?? 0),
          profit: Number(bp.profit ?? 0),
          comment: bp.comment ?? 'MetaApi Sync',
          externalPositionId: extId,
        });
      }
    }

    // Close out local records that are no longer open on broker
    for (const lp of existingPositions) {
      if (lp.externalPositionId && !seenExtPosIds.has(lp.externalPositionId)) {
        await store.createHistoryRecord({
          dealTicket: generateTicketNumber(),
          orderTicket: lp.ticketNumber,
          positionTicket: lp.ticketNumber,
          accountId: account.id,
          userId: account.userId,
          symbol: lp.symbol,
          side: lp.side,
          entryType: 'out',
          volume: lp.volume,
          openPrice: lp.openPrice,
          closePrice: lp.currentPrice,
          stopLoss: lp.stopLoss,
          takeProfit: lp.takeProfit,
          swap: lp.swap,
          commission: lp.commission,
          profit: lp.profit,
          comment: lp.comment,
          openedAt: lp.openedAt,
          closedAt: new Date().toISOString(),
        });
        await store.deletePosition(lp.id);
      }
    }

    const existingOrders = await store.listOrdersByAccount(account.id);
    for (const bo of brokerOrders) {
      const extOrderId = String(bo.id);
      if (existingOrders.some((o) => o.externalOrderId === extOrderId)) continue;
      const orderTypeRaw = String(bo.type || '');
      const side = orderTypeRaw.includes('SELL') ? 'sell' : 'buy';
      const mappedType = orderTypeRaw.includes('LIMIT')
        ? side === 'buy'
          ? 'buy_limit'
          : 'sell_limit'
        : orderTypeRaw.includes('STOP')
          ? side === 'buy'
            ? 'buy_stop'
            : 'sell_stop'
          : 'market';
      await store.createOrder({
        ticketNumber: Number(bo.id) || generateTicketNumber(),
        accountId: account.id,
        userId: account.userId,
        symbol: bo.symbol,
        side,
        type: mappedType,
        volume: Number(bo.volume),
        requestedPrice: Number(bo.openPrice ?? 0),
        stopLoss: bo.stopLoss ?? null,
        takeProfit: bo.takeProfit ?? null,
        deviation: 10,
        comment: bo.comment ?? 'MetaApi Sync',
        status: 'pending',
        externalOrderId: extOrderId,
        filledPrice: null,
        filledAt: null,
      });
    }

    const balance = Number(info.balance ?? account.balance);
    const equity = Number(info.equity ?? balance);
    const margin = Number(info.margin ?? 0);
    const freeMargin = Number(info.freeMargin ?? equity - margin);
    const marginLevel = margin > 0 ? Number(((equity / margin) * 100).toFixed(2)) : 0;
    const connectionStatus =
      mtAccount.connectionStatus === 'CONNECTED' ? 'connected' : 'disconnected';

    await store.updateAccount(account.id, {
      balance,
      equity,
      margin,
      freeMargin,
      marginLevel,
      connectionStatus,
      metaapiCloudType,
    });

    return {
      syncedAt: new Date().toISOString(),
      balance,
      equity,
      margin,
      freeMargin,
      positionsCount: brokerPositions.length,
      ordersCount: brokerOrders.length,
      connectionStatus,
      metaapiCloudType,
    };
  }

  async placeOrder(params: PlaceOrderParams) {
    const token = this.getToken();
    const { account, symbol, side, type, volume } = params;
    if (!account.externalAccountRef) {
      throw new Error('Missing MetaApi external account reference.');
    }

    const api = this.getSdk(token);
    const mtAccount = await api.metatraderAccountApi.getAccount(account.externalAccountRef);
    const connection = mtAccount.getRPCConnection();
    await connection.connect();
    await connection.waitSynchronized(process.env.VERCEL ? 20 : 60);

    const brokerSymbol = await this.resolveBrokerSymbol(connection, symbol, account.externalAccountRef);
    const options = { comment: params.comment || 'MT5 Terminal' };
    let result;
    if (type === 'market') {
      result =
        side === 'buy'
          ? await connection.createMarketBuyOrder(
              brokerSymbol,
              volume,
              params.stopLoss ?? undefined,
              params.takeProfit ?? undefined,
              options
            )
          : await connection.createMarketSellOrder(
              brokerSymbol,
              volume,
              params.stopLoss ?? undefined,
              params.takeProfit ?? undefined,
              options
            );
    } else if (type === 'buy_limit') {
      result = await connection.createLimitBuyOrder(
        brokerSymbol,
        volume,
        params.requestedPrice ?? 0,
        params.stopLoss ?? undefined,
        params.takeProfit ?? undefined,
        options
      );
    } else if (type === 'sell_limit') {
      result = await connection.createLimitSellOrder(
        brokerSymbol,
        volume,
        params.requestedPrice ?? 0,
        params.stopLoss ?? undefined,
        params.takeProfit ?? undefined,
        options
      );
    } else if (type === 'buy_stop') {
      result = await connection.createStopBuyOrder(
        brokerSymbol,
        volume,
        params.requestedPrice ?? 0,
        params.stopLoss ?? undefined,
        params.takeProfit ?? undefined,
        options
      );
    } else {
      result = await connection.createStopSellOrder(
        brokerSymbol,
        volume,
        params.requestedPrice ?? 0,
        params.stopLoss ?? undefined,
        params.takeProfit ?? undefined,
        options
      );
    }

    let brokerPos: any = null;
    if (type === 'market' && result.positionId && typeof connection.getPosition === 'function') {
      try {
        brokerPos = await connection.getPosition(result.positionId);
      } catch {
        // Non-fatal if broker position query lags slightly; fall back to current quote
      }
    }

    const quote = marketData.getQuote(symbol);
    const fillPrice =
      Number(brokerPos?.openPrice) ||
      (side === 'buy' ? quote?.ask ?? params.requestedPrice ?? 1 : quote?.bid ?? params.requestedPrice ?? 1);
    const currentPrice = Number(brokerPos?.currentPrice) || fillPrice;

    const order = await store.createOrder({
      ticketNumber: Number(result.orderId) || generateTicketNumber(),
      accountId: account.id,
      userId: account.userId,
      symbol,
      side,
      type,
      volume,
      requestedPrice: params.requestedPrice ?? fillPrice,
      stopLoss: params.stopLoss ?? null,
      takeProfit: params.takeProfit ?? null,
      deviation: params.deviation ?? 10,
      comment: params.comment ?? '',
      status: type === 'market' ? 'filled' : 'pending',
      externalOrderId: result.orderId ?? null,
      filledPrice: type === 'market' ? fillPrice : null,
      filledAt: type === 'market' ? new Date().toISOString() : null,
    });

    let position: PositionRecord | undefined;
    if (type === 'market') {
      position = await store.createPosition({
        ticketNumber: order.ticketNumber,
        accountId: account.id,
        userId: account.userId,
        orderId: order.id,
        symbol,
        side,
        volume,
        openPrice: fillPrice,
        currentPrice,
        stopLoss: params.stopLoss ?? null,
        takeProfit: params.takeProfit ?? null,
        swap: Number(brokerPos?.swap ?? 0),
        commission: Number(brokerPos?.commission ?? 0),
        profit: Number(brokerPos?.profit ?? 0),
        comment: params.comment ?? '',
        externalPositionId: result.positionId ?? result.orderId ?? null,
      });
    }

    const updatedAccount = await this.recalculateAccount(account);
    return { order, position, updatedAccount };
  }

  async modifyPosition(params: ModifyPositionParams): Promise<PositionRecord> {
    const token = this.getToken();
    const { account, position, stopLoss, takeProfit } = params;
    if (!account.externalAccountRef || !position.externalPositionId) {
      throw new Error('Cannot modify position: missing MetaApi account or external position reference.');
    }
    const api = this.getSdk(token);
    const mtAccount = await api.metatraderAccountApi.getAccount(account.externalAccountRef);
    const connection = mtAccount.getRPCConnection();
    await connection.connect();
    await connection.waitSynchronized(process.env.VERCEL ? 20 : 60);
    await connection.modifyPosition(
      position.externalPositionId,
      stopLoss ?? undefined,
      takeProfit ?? undefined
    );
    const updated = await store.updatePosition(position.id, { stopLoss, takeProfit });
    if (!updated) throw new Error('Position not found');
    return updated;
  }

  async closePosition(params: ClosePositionParams): Promise<{
    history: TradingHistoryRecord;
    updatedAccount: TradingAccountRecord;
  }> {
    const token = this.getToken();
    const { account, position } = params;
    if (!account.externalAccountRef || !position.externalPositionId) {
      throw new Error('Cannot close position: missing MetaApi account or external position reference.');
    }
    const api = this.getSdk(token);
    const mtAccount = await api.metatraderAccountApi.getAccount(account.externalAccountRef);
    const connection = mtAccount.getRPCConnection();
    await connection.connect();
    await connection.waitSynchronized(process.env.VERCEL ? 20 : 60);
    await connection.closePosition(position.externalPositionId, {
      comment: 'Terminal Close',
    });

    let brokerInfo: any = null;
    try {
      brokerInfo = await connection.getAccountInformation();
    } catch {
      // Fall back to computed local delta if broker info call is throttled
    }

    const quote = marketData.getQuote(position.symbol);
    const closePrice =
      position.side === 'buy' ? quote?.bid ?? position.currentPrice : quote?.ask ?? position.currentPrice;
    const realizedProfit = calculatePositionProfitUsd(
      position.symbol,
      position.side,
      position.volume,
      position.openPrice,
      closePrice
    );

    const history = await store.createHistoryRecord({
      dealTicket: generateTicketNumber(),
      orderTicket: position.ticketNumber,
      positionTicket: position.ticketNumber,
      accountId: account.id,
      userId: account.userId,
      symbol: position.symbol,
      side: position.side,
      entryType: 'out',
      volume: position.volume,
      openPrice: position.openPrice,
      closePrice,
      stopLoss: position.stopLoss,
      takeProfit: position.takeProfit,
      swap: position.swap,
      commission: position.commission,
      profit: realizedProfit,
      comment: position.comment,
      openedAt: position.openedAt,
      closedAt: new Date().toISOString(),
    });

    await store.deletePosition(position.id);
    const newBalance =
      typeof brokerInfo?.balance === 'number'
        ? Number(brokerInfo.balance.toFixed(2))
        : Number((account.balance + realizedProfit + position.swap + position.commission).toFixed(2));
    const updatedAccount = await this.recalculateAccount({ ...account, balance: newBalance });
    return { history, updatedAccount };
  }

  async cancelPendingOrder(account: TradingAccountRecord, order: OrderRecord): Promise<OrderRecord> {
    const token = this.getToken();
    if (!account.externalAccountRef || !order.externalOrderId) {
      throw new Error('Cannot cancel pending order: missing MetaApi account or external order reference.');
    }
    const api = this.getSdk(token);
    const mtAccount = await api.metatraderAccountApi.getAccount(account.externalAccountRef);
    const connection = mtAccount.getRPCConnection();
    await connection.connect();
    await connection.waitSynchronized(process.env.VERCEL ? 20 : 60);
    await connection.cancelOrder(order.externalOrderId);
    const updated = await store.updateOrder(order.id, { status: 'cancelled' });
    if (!updated) throw new Error('Order not found');
    return updated;
  }

  private async recalculateAccount(account: TradingAccountRecord): Promise<TradingAccountRecord> {
    const positions = await store.listPositionsByAccount(account.id);
    let totalProfit = 0;
    let totalMargin = 0;
    for (const p of positions) {
      totalProfit += p.profit;
      totalMargin += calculateRequiredMarginUsd(p.symbol, p.volume, p.openPrice, account.leverage);
    }
    const equity = Number((account.balance + account.credit + totalProfit).toFixed(2));
    const margin = Number(totalMargin.toFixed(2));
    const freeMargin = Number((equity - margin).toFixed(2));
    const marginLevel = margin > 0 ? Number(((equity / margin) * 100).toFixed(2)) : 0;
    const saved = await store.updateAccount(account.id, {
      balance: account.balance,
      equity,
      margin,
      freeMargin,
      marginLevel,
    });
    return saved ?? account;
  }

  public getDecryptedPassword(account: TradingAccountRecord): string | null {
    if (!account.encryptedCredentials) return null;
    const parsed = decryptCredentials<{ password?: string }>(account.encryptedCredentials);
    return parsed.password ?? null;
  }
}

export const metaApiAdapter = new MetaApiBrokerAdapter();
