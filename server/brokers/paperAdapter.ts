import type {
  OrderRecord,
  PositionRecord,
  TradingAccountRecord,
  TradingHistoryRecord,
} from '../../db/schema.ts';
import { generateTicketNumber } from '../services/crypto.ts';
import { marketData } from '../services/marketData.ts';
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

function isVolumeStepAligned(volume: number, step: number): boolean {
  if (!Number.isFinite(step) || step <= 0) return true;
  const ratio = volume / step;
  return Math.abs(ratio - Math.round(ratio)) < 1e-6;
}

/**
 * Live-Feed Paper Clearing Engine
 * Executes virtual/demo trades strictly against genuine live market quotes from marketData.ts.
 * Never executes real-money broker/Deriv orders or accesses real balances.
 * Accounts using this adapter are always privately classified as 'demo' in the database.
 */
export class PaperClearingAdapter implements IBrokerAdapter {
  public readonly type = 'paper_clearing' as const;

  async connectAccount(params: ConnectBrokerParams) {
    const paperConfig = await store.getPaperTradingConfig();
    const deposit = Math.max(
      100,
      Math.min(10_000_000, params.initialDeposit ?? paperConfig.defaultVirtualCapital)
    );
    const leverage = Math.max(1, Math.min(2000, params.leverage ?? 100));
    return {
      balance: deposit,
      equity: deposit,
      margin: 0,
      freeMargin: deposit,
      leverage,
      currency: params.currency || 'USD',
      externalAccountRef: null,
      connectionStatus: 'connected' as const,
      message: `Connected to ${params.serverName} (Live-Feed Paper Clearing)`,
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
        `Live market quote for ${symbol} is not yet available. Wait for the live feed to initialize.`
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

    // Enforce valid pending order orientation for stop-limit orders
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

    if (requiredMargin > account.freeMargin) {
      throw new Error(
        `Not enough money (required margin $${requiredMargin.toFixed(2)}, free margin $${account.freeMargin.toFixed(2)}).`
      );
    }

    // Validate SL/TP orientation against execution / target limit price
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

    const paperConfig = await store.getPaperTradingConfig();
    const ticket = generateTicketNumber();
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
        commission: Number((-volume * paperConfig.commissionPerLotUsd).toFixed(2)),
        profit: initialProfit,
        comment: params.comment ?? '',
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
        notes: `Executed ${side.toUpperCase()} ${volume} ${symbol} @ ${marketFillPrice}`,
        metadata: {
          orderType: type,
          side,
          volume,
          openPrice: marketFillPrice,
          spreadPips: Number(((quote.ask - quote.bid) / (spec.pipSize || 0.0001)).toFixed(2)),
          commissionAccrued: Number((-volume * paperConfig.commissionPerLotUsd).toFixed(2)),
          stopLoss: params.stopLoss ?? null,
          takeProfit: params.takeProfit ?? null,
          feedSource: quote.feedSource,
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
      // Atomic delete first prevents concurrent SL/TP/user close double-crediting
      const deleted = await store.deletePosition(position.id);
      if (!deleted) {
        throw new Error('Position already closed.');
      }
    }

    const realizedProfit = calculatePositionProfitUsd(
      position.symbol,
      position.side,
      closeVolume,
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
      volume: closeVolume,
      openPrice: position.openPrice,
      closePrice,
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
    const txResult = await store.applyPaperBalanceTransaction({
      accountId: account.id,
      userId: account.userId,
      idempotencyKey: `close:${history.dealTicket}`,
      eventType: ledgerEventType,
      amount: netDelta,
      symbol: position.symbol,
      ticketNumber: position.ticketNumber,
      referenceId: String(history.dealTicket),
      notes: `${ledgerEventType === 'stop_out_close' ? 'Stop-out closed' : isPartialClose ? 'Partially closed' : 'Closed'} #${position.ticketNumber} ${position.side.toUpperCase()} ${closeVolume} ${position.symbol} @ ${closePrice} (net ${netDelta >= 0 ? '+' : ''}$${netDelta.toFixed(2)})`,
      metadata: {
        dealTicket: history.dealTicket,
        side: position.side,
        volume: closeVolume,
        openPrice: position.openPrice,
        closePrice,
        realizedProfit,
        swap: realizedSwap,
        commission: realizedCommission,
        partial: isPartialClose,
      },
    });

    const updatedAccount = await this.recalculateAccount(txResult.account);
    return { history, updatedAccount };
  }

  async cancelPendingOrder(_account: TradingAccountRecord, order: OrderRecord): Promise<OrderRecord> {
    const claimed = await store.claimPendingOrderTransition(order.id, { status: 'cancelled' });
    if (!claimed) {
      throw new Error('Pending order was already executed or cancelled.');
    }
    return claimed;
  }

  async recalculateAccount(account: TradingAccountRecord): Promise<TradingAccountRecord> {
    const positions = await store.listPositionsByAccount(account.id);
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

    const updated = await store.updateAccount(account.id, {
      balance: account.balance,
      equity,
      margin,
      freeMargin,
      marginLevel,
    });
    return updated ?? account;
  }
}
