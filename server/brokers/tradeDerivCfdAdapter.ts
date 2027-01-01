import crypto from 'node:crypto';
import type {
  OrderRecord,
  PositionRecord,
  TradingAccountRecord,
  TradingHistoryRecord,
} from '../../db/schema.ts';
import { generateTicketNumber } from '../services/crypto.ts';
import { instrumentCatalog } from '../services/instrumentCatalog.ts';
import { marketData } from '../services/marketData.ts';
import { store } from '../services/store.ts';
import { tradeDerivClient, getTradeDerivS2SConfig } from '../services/tradeDerivClient.ts';
import {
  BrokerExecutionError,
  calculatePositionProfitUsd,
  calculateRequiredMarginUsd,
  type ClosePositionParams,
  type ConnectBrokerParams,
  type IBrokerAdapter,
  type ModifyPositionParams,
  type PlaceOrderParams,
} from './adapter.ts';

function isExplicitLocalInternalMode(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    getTradeDerivS2SConfig().executionMode === 'local_internal'
  );
}

function isVolumeStepAligned(volume: number, step: number): boolean {
  if (!Number.isFinite(step) || step <= 0) return true;
  const ratio = volume / step;
  return Math.abs(ratio - Math.round(ratio)) < 1e-6;
}

const DEFAULT_WITHDRAWAL_SAFE_MARGIN_LEVEL_PCT = 120;
const STALE_QUOTE_MAX_AGE_MS = 60_000;

function isQuoteStale(updatedAt: string | undefined): boolean {
  if (process.env.TRADE_DERIV_REJECT_STALE_QUOTES === 'false') return false;
  if (!updatedAt) return false;
  const ts = Date.parse(updatedAt);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts > STALE_QUOTE_MAX_AGE_MS;
}

export function calculateWithdrawableAmount(
  balance: number,
  equity: number,
  usedMargin: number,
  safeMarginLevelPct = DEFAULT_WITHDRAWAL_SAFE_MARGIN_LEVEL_PCT
): number {
  const requiredEquityFloor = usedMargin > 0 ? (usedMargin * Math.max(100, safeMarginLevelPct)) / 100 : 0;
  const byEquity = equity - requiredEquityFloor;
  const byBalance = balance - usedMargin;
  return Math.max(0, Number(Math.min(byEquity, byBalance).toFixed(2)));
}

/**
 * TRADE DERIV Internal CFD Execution Engine
 * - Uses official Deriv PUBLIC market prices exclusively for live quotes & ticks.
 * - Executes genuine internal platform CFD trades against the user's actual TRADE DERIV CFD allocation.
 * - NEVER grants fabricated $10,000 demo balances.
 * - NEVER connects to official Deriv OAuth, tokens, balances, deposits, withdrawals, or trade execution.
 * - Writes immutable append-only ledger entries for executions, margin reservations/releases, fees, and closes.
 */
export class TradeDerivCfdAdapter implements IBrokerAdapter {
  public readonly type = 'trade_deriv_cfd' as const;

  async connectAccount(params: ConnectBrokerParams) {
    const leverage = Math.max(1, Math.min(2000, params.leverage ?? 100));
    const currency = (params.currency || 'USD').trim().toUpperCase().slice(0, 8);
    // Real TRADE DERIV CFD accounts always start at 0.00 unless synced from TRADE DERIV S2S
    let syncedBalance = 0;
    let syncedCurrency = currency;
    let syncedLeverage = leverage;
    let statusMessage =
      'Connected to TRADE-DERIV-CFD (awaiting authoritative CFD wallet allocation; no demo funds granted).';

    if (params.userId && tradeDerivClient.isConfigured()) {
      const user = await store.getUserById(params.userId);
      const extId = user?.externalUserId;
      if (extId) {
        const res = await tradeDerivClient.fetchAuthoritativeCfdAccount(extId);
        if (res.ok) {
          syncedBalance = res.snapshot.allocatedBalance;
          syncedCurrency = res.snapshot.currency;
          syncedLeverage = res.snapshot.leverage ?? leverage;
          statusMessage = `Connected & synced to TRADE-DERIV-CFD (${syncedBalance.toFixed(2)} ${syncedCurrency}).`;
        }
      }
    }

    return {
      balance: syncedBalance,
      equity: syncedBalance,
      margin: 0,
      freeMargin: syncedBalance,
      leverage: syncedLeverage,
      currency: syncedCurrency,
      externalAccountRef: null,
      connectionStatus: 'connected' as const,
      metaapiCloudType: null,
      message: statusMessage,
    };
  }

  async placeOrder(params: PlaceOrderParams) {
    const { account, symbol, side, type, volume } = params;
    const spec = marketData.getSpec(symbol);
    const quote = marketData.getQuote(symbol);
    if (!spec || !quote) {
      throw new Error(`Symbol ${symbol} is not available for trading.`);
    }
    if (quote.isLive === false || quote.feedSource === 'Initializing Live Feed') {
      throw new Error(
        `Live public market quote for ${symbol} is not yet available. Wait for the Deriv public feed to initialize.`
      );
    }
    if (isQuoteStale(quote.timestamp)) {
      throw new Error(
        `Market quote for ${symbol} is stale (>60s old). Order rejected until live pricing resumes.`
      );
    }
    if (quote.marketClosed) {
      throw new BrokerExecutionError(
        `Market is currently closed for ${symbol}.`,
        422,
        { code: 'MARKET_CLOSED' }
      );
    }
    if (!Number.isFinite(volume) || volume < spec.minVolume || volume > spec.maxVolume) {
      throw new Error(`Volume must be between ${spec.minVolume} and ${spec.maxVolume} lots.`);
    }
    if (!isVolumeStepAligned(volume, spec.volumeStep)) {
      throw new Error(`Volume must be a multiple of ${spec.volumeStep} lots for ${symbol}.`);
    }

    const marketFillPrice = side === 'buy' ? quote.ask : quote.bid;
    const execPrice = type === 'market' ? marketFillPrice : params.requestedPrice ?? marketFillPrice;
    const isStopLimit = type === 'buy_stop_limit' || type === 'sell_stop_limit';
    const limitPrice = isStopLimit ? params.limitPrice ?? null : null;

    if (type !== 'market' && (!Number.isFinite(execPrice) || execPrice <= 0)) {
      throw new Error('Pending order requires a valid positive trigger price.');
    }
    if (isStopLimit) {
      if (limitPrice === null || !Number.isFinite(limitPrice) || limitPrice <= 0) {
        throw new Error(`${type} requires a valid positive limitPrice.`);
      }
      if (type === 'buy_stop_limit' && limitPrice > execPrice) {
        throw new Error('Invalid Buy Stop Limit: limit price should be at or below stop trigger price.');
      }
      if (type === 'sell_stop_limit' && limitPrice < execPrice) {
        throw new Error('Invalid Sell Stop Limit: limit price should be at or above stop trigger price.');
      }
    }

    const refPriceForRisk = limitPrice ?? execPrice;
    const requiredMargin = calculateRequiredMarginUsd(
      symbol,
      volume,
      refPriceForRisk,
      account.leverage
    );

    const isLocalInternal = isExplicitLocalInternalMode();
    if (isLocalInternal) {
      if (account.balance <= 0) {
        throw new Error(
          'Insufficient TRADE DERIV CFD allocation (balance is 0.00). Transfer funds to CFDs in TRADE DERIV first.'
        );
      }
      if (requiredMargin > account.freeMargin) {
        throw new Error(
          `Insufficient free margin (required ${requiredMargin.toFixed(2)} ${account.currency}, free ${account.freeMargin.toFixed(2)} ${account.currency}).`
        );
      }
    }

    if (params.stopLoss !== null && params.stopLoss !== undefined) {
      if (side === 'buy' && params.stopLoss >= refPriceForRisk) {
        throw new Error('Invalid Stop Loss: Buy Stop Loss must be below entry price.');
      }
      if (side === 'sell' && params.stopLoss <= refPriceForRisk) {
        throw new Error('Invalid Stop Loss: Sell Stop Loss must be above entry price.');
      }
    }
    if (params.takeProfit !== null && params.takeProfit !== undefined) {
      if (side === 'buy' && params.takeProfit <= refPriceForRisk) {
        throw new Error('Invalid Take Profit: Buy Take Profit must be above entry price.');
      }
      if (side === 'sell' && params.takeProfit >= refPriceForRisk) {
        throw new Error('Invalid Take Profit: Sell Take Profit must be below entry price.');
      }
    }

    const feeConfig = await store.getPaperTradingConfig();
    const commission = Number((-volume * feeConfig.commissionPerLotUsd).toFixed(2));
    const ticket = generateTicketNumber();
    const idempotencyKey = params.idempotencyKey?.trim() || `ord-${crypto.randomUUID()}`;

    // Authoritative broker execution: NEVER silently fall back to local execution on error or missing config.
    if (!isLocalInternal) {
      const buildDiag = (blockReason: string) => ({
        accountId: account.id,
        accountNumber: account.accountNumber,
        adapterType: account.adapterType,
        connectionStatus: account.connectionStatus,
        executionEngine: account.executionEngine ?? 'NONE',
        liveApproved: Boolean(account.liveApproved),
        metat5AccountRefBound: Boolean(account.metat5AccountRef),
        cfdAccountIdBound: Boolean(account.cfdAccountId),
        tradeDerivUserIdBound: Boolean(account.tradeDerivUserId),
        walletSyncedAt: account.walletSyncedAt ?? null,
        lastSyncedAt: account.lastSyncedAt ?? null,
        blockReasons: [
          blockReason,
          ...((account.executionEngine ?? 'NONE') === 'NONE' ? ['execution_engine_none'] : []),
          ...(!account.liveApproved ? ['live_not_approved'] : []),
          ...(account.connectionStatus !== 'connected' ? [`connection_${account.connectionStatus}`] : []),
          ...(!account.metat5AccountRef ? ['missing_metat5_account_ref'] : []),
          ...(!account.cfdAccountId ? ['missing_cfd_account_id'] : []),
        ],
      });

      if (!tradeDerivClient.isConfigured()) {
        throw new BrokerExecutionError(
          'TRADE DERIV broker integration is not configured (TRADEDERIV_BASE_URL and METAT5_HMAC_SECRET are required). Order execution is disabled.',
          503,
          { code: 'broker_not_configured', diagnostics: buildDiag('broker_not_configured') }
        );
      }
      if (!account.tradeDerivUserId) {
        throw new BrokerExecutionError(
          'This CFD account is not linked to a verified TRADE DERIV customer identity. Sign in via TRADE DERIV SSO to trade.',
          403,
          { code: 'missing_trade_deriv_user_id', diagnostics: buildDiag('missing_trade_deriv_user_id') }
        );
      }

      const resolvedInstrument = await instrumentCatalog.resolveForExecution(symbol);
      if (!resolvedInstrument.allowed) {
        throw new BrokerExecutionError(
          resolvedInstrument.reason || `Instrument "${symbol}" is not offered by the broker.`,
          422,
          { code: resolvedInstrument.code || 'INSTRUMENT_NOT_OFFERED', diagnostics: buildDiag('instrument_not_offered') }
        );
      }

      const payload: Record<string, unknown> = {
        externalUserId: account.tradeDerivUserId,
        accountNumber: account.accountNumber,
        symbol: resolvedInstrument.brokerSymbol,
        terminalSymbol: symbol,
        side,
        type,
        volume,
        requestedPrice: execPrice,
        limitPrice,
        stopLoss: params.stopLoss ?? null,
        takeProfit: params.takeProfit ?? null,
        deviation: params.deviation ?? 10,
        comment: params.comment ?? '',
        marketQuote: {
          bid: quote.bid,
          ask: quote.ask,
          feedSource: quote.feedSource,
          timestamp: quote.timestamp ?? new Date().toISOString(),
        },
      };

      const accountRef = account.metat5AccountRef || account.externalAccountRef || account.accountNumber;
      const brokerRes = await tradeDerivClient.createOrder(accountRef, payload, idempotencyKey);

      if (!brokerRes.ok) {
        throw new BrokerExecutionError(
          `TRADE DERIV rejected order: ${brokerRes.error}`,
          brokerRes.status || 502,
          { code: 'broker_order_rejected', diagnostics: buildDiag('broker_order_rejected') }
        );
      }

      const d = brokerRes.data as Record<string, any>;
      const brokerOrderStatusRaw = String(d.status ?? (type === 'market' ? 'filled' : 'pending')).toLowerCase();
      if (brokerOrderStatusRaw === 'rejected') {
        throw new BrokerExecutionError(
          typeof d.reason === 'string'
            ? `TRADE DERIV rejected order: ${d.reason}`
            : 'TRADE DERIV rejected order.',
          422
        );
      }

      const confirmedFillPrice = Number(d.filledPrice ?? d.openPrice ?? d.price ?? marketFillPrice);
      const brokerOrderStatus =
        brokerOrderStatusRaw === 'filled' ||
        brokerOrderStatusRaw === 'pending' ||
        brokerOrderStatusRaw === 'cancelled'
          ? brokerOrderStatusRaw
          : type === 'market'
            ? 'filled'
            : 'pending';
      const externalPosUid =
        typeof (d.positionUid ?? d.position_uid ?? d.positionId ?? d.orderId ?? d.id) === 'string'
          ? String(d.positionUid ?? d.position_uid ?? d.positionId ?? d.orderId ?? d.id)
          : null;
      const confirmedCommission = Number.isFinite(Number(d.commission))
        ? Number(Number(d.commission).toFixed(2))
        : commission;

      const order = await store.createOrder({
        ticketNumber: ticket,
        accountId: account.id,
        userId: account.userId,
        symbol,
        side,
        type,
        volume,
        requestedPrice: execPrice,
        limitPrice,
        stopTriggeredAt: null,
        stopLoss: params.stopLoss ?? null,
        takeProfit: params.takeProfit ?? null,
        deviation: params.deviation ?? 10,
        comment: params.comment ?? '',
        status: brokerOrderStatus,
        filledPrice: brokerOrderStatus === 'filled' ? confirmedFillPrice : null,
        filledAt: brokerOrderStatus === 'filled' ? new Date().toISOString() : null,
        externalOrderId: externalPosUid,
      });

      let position: PositionRecord | undefined;
      if (type === 'market' && brokerOrderStatus === 'filled') {
        const currentExit = side === 'buy' ? quote.bid : quote.ask;
        position = await store.createPosition({
          ticketNumber: ticket,
          accountId: account.id,
          userId: account.userId,
          orderId: order.id,
          symbol,
          side,
          volume: Number.isFinite(Number(d.volume)) ? Number(d.volume) : volume,
          openPrice: confirmedFillPrice,
          currentPrice: currentExit,
          stopLoss: params.stopLoss ?? null,
          takeProfit: params.takeProfit ?? null,
          swap: Number.isFinite(Number(d.swap)) ? Number(d.swap) : 0,
          commission: confirmedCommission,
          profit: calculatePositionProfitUsd(symbol, side, volume, confirmedFillPrice, currentExit),
          comment: params.comment ?? '',
          externalPositionId: externalPosUid,
        });
      }

      await store.appendPaperLedgerEntry({
        idempotencyKey: `broker_exec:${idempotencyKey}`,
        userId: account.userId,
        accountId: account.id,
        accountNumber: account.accountNumber,
        eventType: 'order_execution',
        amount: 0,
        balanceBefore: account.balance,
        balanceAfter: Number.isFinite(Number(d.balanceAfter ?? d.balance))
          ? Number(Number(d.balanceAfter ?? d.balance).toFixed(2))
          : account.balance,
        currency: account.currency,
        symbol,
        ticketNumber: ticket,
        referenceId: externalPosUid ?? order.id,
        notes: `Broker-confirmed ${side.toUpperCase()} ${volume} ${symbol} (${brokerOrderStatus})`,
        metadata: {
          idempotencyKey,
          brokerOrderStatus,
          externalPositionId: externalPosUid,
          confirmedFillPrice,
          commission: confirmedCommission,
          executionVenue: 'trade_deriv_authoritative',
        },
      });

      let workingAccount = account;
      if (Number.isFinite(Number(d.balanceAfter ?? d.balance))) {
        const bal = Number(Number(d.balanceAfter ?? d.balance).toFixed(2));
        workingAccount = (await store.updateAccount(account.id, { balance: bal })) ?? account;
      }
      const updatedAccount = await this.recalculateAccount(workingAccount);
      return { order, position, updatedAccount };
    }

    const order = await store.createOrder({
      ticketNumber: ticket,
      accountId: account.id,
      userId: account.userId,
      symbol,
      side,
      type,
      volume,
      requestedPrice: execPrice,
      limitPrice,
      stopTriggeredAt: null,
      stopLoss: params.stopLoss ?? null,
      takeProfit: params.takeProfit ?? null,
      deviation: params.deviation ?? 10,
      comment: params.comment ?? '',
      status: type === 'market' ? 'filled' : 'pending',
      filledPrice: type === 'market' ? marketFillPrice : null,
      filledAt: type === 'market' ? new Date().toISOString() : null,
    });

    let position: PositionRecord | undefined;
    if (type === 'market') {
      const currentExit = side === 'buy' ? quote.bid : quote.ask;
      const initialProfit = calculatePositionProfitUsd(
        symbol,
        side,
        volume,
        marketFillPrice,
        currentExit
      );
      position = await store.createPosition({
        ticketNumber: ticket,
        accountId: account.id,
        userId: account.userId,
        orderId: order.id,
        symbol,
        side,
        volume,
        openPrice: marketFillPrice,
        currentPrice: currentExit,
        stopLoss: params.stopLoss ?? null,
        takeProfit: params.takeProfit ?? null,
        swap: 0,
        commission,
        profit: initialProfit,
        comment: params.comment ?? '',
      });

      await store.appendPaperLedgerEntry({
        idempotencyKey: `margin_res:${order.id}`,
        userId: account.userId,
        accountId: account.id,
        accountNumber: account.accountNumber,
        eventType: 'margin_reserve',
        amount: 0,
        balanceBefore: account.balance,
        balanceAfter: account.balance,
        currency: account.currency,
        symbol,
        ticketNumber: ticket,
        referenceId: order.id,
        notes: `Reserved ${requiredMargin.toFixed(2)} ${account.currency} margin for #${ticket} ${side.toUpperCase()} ${volume} ${symbol}`,
        metadata: {
          reservedMargin: requiredMargin,
          leverage: account.leverage,
          executionSource: 'trade_deriv_internal_cfd',
        },
      });

      await store.appendPaperLedgerEntry({
        idempotencyKey: `exec:${order.id}`,
        userId: account.userId,
        accountId: account.id,
        accountNumber: account.accountNumber,
        eventType: 'order_execution',
        amount: 0,
        balanceBefore: account.balance,
        balanceAfter: account.balance,
        currency: account.currency,
        symbol,
        ticketNumber: ticket,
        referenceId: order.id,
        notes: `Executed CFD ${side.toUpperCase()} ${volume} ${symbol} @ ${marketFillPrice}`,
        metadata: {
          orderType: type,
          side,
          volume,
          openPrice: marketFillPrice,
          requiredMargin,
          commissionAccrued: commission,
          spreadPips: Number(((quote.ask - quote.bid) / (spec.pipSize || 0.0001)).toFixed(2)),
          stopLoss: params.stopLoss ?? null,
          takeProfit: params.takeProfit ?? null,
          marketDataSource: quote.feedSource,
          executionVenue: 'trade_deriv_cfd',
        },
      });
    }

    const updatedAccount = await this.recalculateAccount(account);
    return { order, position, updatedAccount };
  }

  async modifyPosition(params: ModifyPositionParams): Promise<PositionRecord> {
    const { position, stopLoss, takeProfit } = params;
    const current = position.currentPrice;
    if (stopLoss !== null) {
      if (position.side === 'buy' && stopLoss >= current) {
        throw new Error('Invalid S/L: Buy Stop Loss must be below current market price.');
      }
      if (position.side === 'sell' && stopLoss <= current) {
        throw new Error('Invalid S/L: Sell Stop Loss must be above current market price.');
      }
    }
    if (takeProfit !== null) {
      if (position.side === 'buy' && takeProfit <= current) {
        throw new Error('Invalid T/P: Buy Take Profit must be above current market price.');
      }
      if (position.side === 'sell' && takeProfit >= current) {
        throw new Error('Invalid T/P: Sell Take Profit must be below current market price.');
      }
    }
    if (!isExplicitLocalInternalMode()) {
      if (!tradeDerivClient.isConfigured()) {
        throw new BrokerExecutionError(
          'TRADE DERIV broker integration is not configured. Position modification is disabled.',
          503
        );
      }
      if (!params.account.tradeDerivUserId) {
        throw new BrokerExecutionError(
          'This CFD account is not linked to a verified TRADE DERIV customer identity.',
          403
        );
      }
      const accountRef = params.account.metat5AccountRef || params.account.externalAccountRef || params.account.accountNumber;
      const positionUid = position.externalPositionId || String(position.ticketNumber);
      const idempotencyKey = params.idempotencyKey?.trim() || `mod-${crypto.randomUUID()}`;
      const brokerRes = await tradeDerivClient.modifyPosition(
        accountRef,
        positionUid,
        {
          externalUserId: params.account.tradeDerivUserId,
          stopLoss,
          takeProfit,
        },
        idempotencyKey
      );
      if (!brokerRes.ok) {
        throw new BrokerExecutionError(
          `TRADE DERIV rejected position modify: ${brokerRes.error}`,
          brokerRes.status || 502
        );
      }
    }
    const updated = await store.updatePosition(position.id, { stopLoss, takeProfit });
    if (!updated) throw new Error('Position not found');
    return updated;
  }

  async closePosition(params: ClosePositionParams): Promise<{
    history: TradingHistoryRecord;
    updatedAccount: TradingAccountRecord;
  }> {
    const { account, position } = params;
    const spec = marketData.getSpec(position.symbol);
    const quote = marketData.getQuote(position.symbol);
    const closePrice =
      position.side === 'buy'
        ? quote?.bid ?? position.currentPrice
        : quote?.ask ?? position.currentPrice;

    const requestedVolume =
      params.volume !== undefined && Number.isFinite(params.volume)
        ? Number(params.volume)
        : position.volume;

    if (requestedVolume <= 0 || requestedVolume > position.volume + 1e-9) {
      throw new Error(`Close volume must be between ${spec?.minVolume ?? 0.01} and ${position.volume} lots.`);
    }

    const isPartialClose = requestedVolume < position.volume - 1e-9;
    let closeVolume = position.volume;
    let realizedSwap = position.swap;
    let realizedCommission = position.commission;

    // Broker-authoritative close: fail closed if unconfigured/unlinked, wait for TRADE DERIV confirmation
    const isLocalInternal = isExplicitLocalInternalMode();
    let brokerConfirmedClosePrice: number | null = null;
    let brokerConfirmedProfit: number | null = null;
    let brokerConfirmedBalanceAfter: number | null = null;
    const closeIdemKey = params.idempotencyKey?.trim() || `cls-${crypto.randomUUID()}`;
    if (!isLocalInternal) {
      if (!tradeDerivClient.isConfigured()) {
        throw new BrokerExecutionError(
          'TRADE DERIV broker integration is not configured. Position closing is disabled.',
          503
        );
      }
      if (!account.tradeDerivUserId) {
        throw new BrokerExecutionError(
          'This CFD account is not linked to a verified TRADE DERIV customer identity.',
          403
        );
      }
      const accountRef = account.metat5AccountRef || account.externalAccountRef || account.accountNumber;
      const positionUid = position.externalPositionId || String(position.ticketNumber);
      const brokerRes = await tradeDerivClient.closePosition(
        accountRef,
        positionUid,
        {
          externalUserId: account.tradeDerivUserId,
          volume: requestedVolume,
          partial: isPartialClose,
          marketClosePrice: closePrice,
        },
        closeIdemKey
      );
      if (!brokerRes.ok) {
        throw new BrokerExecutionError(
          `TRADE DERIV rejected position close: ${brokerRes.error}`,
          brokerRes.status || 502
        );
      }
      const d = brokerRes.data as Record<string, any>;
      if (Number.isFinite(Number(d.closePrice ?? d.price))) {
        brokerConfirmedClosePrice = Number(d.closePrice ?? d.price);
      }
      if (Number.isFinite(Number(d.realizedPnl ?? d.realized_pnl ?? d.profit))) {
        brokerConfirmedProfit = Number(Number(d.realizedPnl ?? d.realized_pnl ?? d.profit).toFixed(2));
      }
      if (Number.isFinite(Number(d.balanceAfter ?? d.balance))) {
        brokerConfirmedBalanceAfter = Number(Number(d.balanceAfter ?? d.balance).toFixed(2));
      }
      if (Number.isFinite(Number(d.commission))) {
        realizedCommission = Number(Number(d.commission).toFixed(2));
      }
      if (Number.isFinite(Number(d.swap))) {
        realizedSwap = Number(Number(d.swap).toFixed(2));
      }
      // If broker response omitted balanceAfter, pull authoritative balance for THIS EXACT accountRef
      if (brokerConfirmedBalanceAfter === null) {
        const exactRef = account.metat5AccountRef || account.externalAccountRef || undefined;
        const syncedSnap = await tradeDerivClient.fetchAuthoritativeCfdAccount(
          account.tradeDerivUserId,
          exactRef
        );
        if (syncedSnap.ok) {
          brokerConfirmedBalanceAfter = Number(syncedSnap.snapshot.allocatedBalance.toFixed(2));
        }
      }
    }

    if (isPartialClose) {
      if (spec && requestedVolume < spec.minVolume) {
        throw new Error(`Partial close volume must be at least ${spec.minVolume} lots.`);
      }
      if (spec && !isVolumeStepAligned(requestedVolume, spec.volumeStep)) {
        throw new Error(`Partial close volume must be a multiple of ${spec.volumeStep} lots.`);
      }
      const fraction = requestedVolume / position.volume;
      closeVolume = Number(requestedVolume.toFixed(4));
      realizedSwap = Number((position.swap * fraction).toFixed(2));
      realizedCommission = Number((position.commission * fraction).toFixed(2));
      const remainingVolume = Number((position.volume - closeVolume).toFixed(4));
      const remainingSwap = Number((position.swap - realizedSwap).toFixed(2));
      const remainingCommission = Number((position.commission - realizedCommission).toFixed(2));
      const remainingProfit = calculatePositionProfitUsd(
        position.symbol,
        position.side,
        remainingVolume,
        position.openPrice,
        closePrice
      );

      const updatedPos = await store.updatePosition(position.id, {
        volume: remainingVolume,
        swap: remainingSwap,
        commission: remainingCommission,
        currentPrice: closePrice,
        profit: remainingProfit,
      });
      if (!updatedPos) {
        throw new Error('Position already closed.');
      }
    } else {
      const deleted = await store.deletePosition(position.id);
      if (!deleted) {
        throw new Error('Position already closed.');
      }
    }

    const releasedMargin = calculateRequiredMarginUsd(
      position.symbol,
      closeVolume,
      position.openPrice,
      account.leverage
    );
    const effectiveClosePrice = brokerConfirmedClosePrice ?? closePrice;
    const realizedProfit =
      brokerConfirmedProfit ??
      calculatePositionProfitUsd(
        position.symbol,
        position.side,
        closeVolume,
        position.openPrice,
        effectiveClosePrice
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
      volume: closeVolume,
      openPrice: position.openPrice,
      closePrice: effectiveClosePrice,
      stopLoss: position.stopLoss,
      takeProfit: position.takeProfit,
      swap: realizedSwap,
      commission: realizedCommission,
      profit: realizedProfit,
      comment: isPartialClose ? `${position.comment} [partial]`.trim() : position.comment,
      openedAt: position.openedAt,
      closedAt: new Date().toISOString(),
    });

    const ledgerEventType =
      params.ledgerEventType ?? (isPartialClose ? 'partial_close' : 'full_close');
    const netDelta = Number((realizedProfit + realizedSwap + realizedCommission).toFixed(2));

    const txResult = !isLocalInternal
      ? {
          account:
            brokerConfirmedBalanceAfter !== null
              ? (await store.updateAccount(account.id, { balance: brokerConfirmedBalanceAfter })) ??
                account
              : account,
        }
      : await store.applyPaperBalanceTransaction({
          accountId: account.id,
          userId: account.userId,
          idempotencyKey: `close:${history.dealTicket}`,
          eventType: ledgerEventType,
          amount: netDelta,
          symbol: position.symbol,
          ticketNumber: position.ticketNumber,
          referenceId: String(history.dealTicket),
          notes: `${ledgerEventType === 'stop_out_close' ? 'Stop-out closed' : isPartialClose ? 'Partially closed' : 'Closed'} CFD #${position.ticketNumber} ${position.side.toUpperCase()} ${closeVolume} ${position.symbol} @ ${effectiveClosePrice} (net ${netDelta >= 0 ? '+' : ''}${netDelta.toFixed(2)} ${account.currency})`,
          metadata: {
            dealTicket: history.dealTicket,
            side: position.side,
            volume: closeVolume,
            openPrice: position.openPrice,
            closePrice: effectiveClosePrice,
            realizedProfit,
            swap: realizedSwap,
            commission: realizedCommission,
            releasedMargin,
            partial: isPartialClose,
            executionVenue: 'trade_deriv_cfd',
          },
        });

    if (!isLocalInternal) {
      await store.appendPaperLedgerEntry({
        idempotencyKey: `close:${closeIdemKey}`,
        userId: account.userId,
        accountId: account.id,
        accountNumber: account.accountNumber,
        eventType: ledgerEventType,
        amount: netDelta,
        balanceBefore: account.balance,
        balanceAfter: txResult.account.balance,
        currency: account.currency,
        symbol: position.symbol,
        ticketNumber: position.ticketNumber,
        referenceId: String(history.dealTicket),
        notes: `Broker-confirmed close #${position.ticketNumber} ${closeVolume} ${position.symbol} @ ${effectiveClosePrice}`,
        metadata: {
          dealTicket: history.dealTicket,
          idempotencyKey: closeIdemKey,
          realizedProfit,
          swap: realizedSwap,
          commission: realizedCommission,
          executionVenue: 'trade_deriv_authoritative',
        },
      });
    }

    await store.appendPaperLedgerEntry({
      idempotencyKey: `margin_rel:${history.dealTicket}`,
      userId: account.userId,
      accountId: account.id,
      accountNumber: account.accountNumber,
      eventType: 'margin_release',
      amount: 0,
      balanceBefore: txResult.account.balance,
      balanceAfter: txResult.account.balance,
      currency: account.currency,
      symbol: position.symbol,
      ticketNumber: position.ticketNumber,
      referenceId: String(history.dealTicket),
      notes: `Released ${releasedMargin.toFixed(2)} ${account.currency} margin on close of #${position.ticketNumber}`,
      metadata: { releasedMargin, dealTicket: history.dealTicket, partial: isPartialClose },
    });

    const updatedAccount = await this.recalculateAccount(txResult.account);

    // Notify TRADE DERIV only in explicit local_internal mode; in broker_authoritative mode TRADE DERIV already committed the close.
    if (isLocalInternal && account.tradeDerivUserId && tradeDerivClient.isConfigured()) {
      void tradeDerivClient
        .notifyTradeSettlement({
          idempotencyKey: `settle:${history.dealTicket}`,
          externalUserId: account.tradeDerivUserId,
          accountNumber: account.accountNumber,
          eventType: ledgerEventType,
          symbol: position.symbol,
          ticketNumber: position.ticketNumber,
          dealTicket: history.dealTicket,
          amount: netDelta,
          fee: Number((realizedCommission + realizedSwap).toFixed(2)),
          currency: account.currency,
          balanceAfter: updatedAccount.balance,
          occurredAt: history.closedAt,
          metadata: { realizedProfit, releasedMargin, partial: isPartialClose },
        })
        .catch(() => {});
    }

    return { history, updatedAccount };
  }

  async cancelPendingOrder(
    account: TradingAccountRecord,
    order: OrderRecord,
    idempotencyKey?: string
  ): Promise<OrderRecord> {
    if (!isExplicitLocalInternalMode()) {
      if (!tradeDerivClient.isConfigured()) {
        throw new BrokerExecutionError(
          'TRADE DERIV broker integration is not configured. Order cancellation is disabled.',
          503
        );
      }
      if (!account.tradeDerivUserId) {
        throw new BrokerExecutionError(
          'This CFD account is not linked to a verified TRADE DERIV customer identity.',
          403
        );
      }
      const accountRef = account.metat5AccountRef || account.externalAccountRef || account.accountNumber;
      const orderUid = order.externalOrderId || String(order.ticketNumber);
      const effectiveIdemKey = idempotencyKey?.trim() || `cnl-${crypto.randomUUID()}`;
      const brokerRes = await tradeDerivClient.cancelOrder(
        accountRef,
        orderUid,
        {
          externalUserId: account.tradeDerivUserId,
          orderTicket: order.ticketNumber,
          symbol: order.symbol,
        },
        effectiveIdemKey
      );
      if (!brokerRes.ok) {
        throw new BrokerExecutionError(
          `TRADE DERIV rejected order cancellation: ${brokerRes.error}`,
          brokerRes.status || 502
        );
      }
    }
    const claimed = await store.claimPendingOrderTransition(order.id, { status: 'cancelled' });
    if (!claimed) {
      throw new Error('Pending order was already executed or cancelled.');
    }
    return claimed;
  }

  async recalculateAccount(account: TradingAccountRecord): Promise<TradingAccountRecord> {
    const positions = await store.listPositionsByAccount(account.id);
    if (
      positions.length === 0 &&
      account.walletSyncedAt &&
      process.env.TRADE_DERIV_EXECUTION_MODE?.trim().toLowerCase() !== 'local_internal' &&
      tradeDerivClient.isConfigured()
    ) {
      // Preserve authoritative broker-reported equity, margin, freeMargin, and marginLevel when no local positions exist
      return account;
    }
    let floatingProfit = 0;
    let totalMargin = 0;
    for (const pos of positions) {
      const q = marketData.getQuote(pos.symbol);
      const exitPrice = pos.side === 'buy' ? q?.bid ?? pos.currentPrice : q?.ask ?? pos.currentPrice;
      const profit = calculatePositionProfitUsd(pos.symbol, pos.side, pos.volume, pos.openPrice, exitPrice);
      floatingProfit += profit + pos.swap + pos.commission;
      totalMargin += calculateRequiredMarginUsd(pos.symbol, pos.volume, pos.openPrice, account.leverage);
    }

    const equity = Number((account.balance + account.credit + floatingProfit).toFixed(2));
    const margin = Number(totalMargin.toFixed(2));
    const freeMargin = Number((equity - margin).toFixed(2));
    const marginLevel = margin > 0 ? Number(((equity / margin) * 100).toFixed(2)) : 0;
    const withdrawableAmount = calculateWithdrawableAmount(account.balance, equity, margin);

    const updated = await store.updateAccount(account.id, {
      balance: account.balance,
      equity,
      margin,
      freeMargin,
      marginLevel,
      marginReserved: margin,
      withdrawableAmount,
    });
    return updated ?? account;
  }
}

export const tradeDerivCfdAdapter = new TradeDerivCfdAdapter();
