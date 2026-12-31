import type { AdapterType, TradingAccountRecord } from '../../db/schema.ts';
import { generateTicketNumber } from '../services/crypto.ts';
import { marketData, type LiveQuote } from '../services/marketData.ts';
import { store } from '../services/store.ts';
import { getTradeDerivS2SConfig } from '../services/tradeDerivClient.ts';
import {
  calculatePositionProfitUsd,
  calculateRequiredMarginUsd,
  type IBrokerAdapter,
} from './adapter.ts';
import { AlpacaBrokerAdapter } from './alpacaAdapter.ts';
import { metaApiAdapter } from './metaapiAdapter.ts';
import { OandaBrokerAdapter } from './oandaAdapter.ts';
import { PaperClearingAdapter } from './paperAdapter.ts';
import { calculateWithdrawableAmount, tradeDerivCfdAdapter } from './tradeDerivCfdAdapter.ts';

const paperAdapter = new PaperClearingAdapter();
const oandaAdapter = new OandaBrokerAdapter();
const alpacaAdapter = new AlpacaBrokerAdapter();

function isInternalExecutionAdapter(type: AdapterType): boolean {
  if (type === 'paper_clearing') return true;
  if (type === 'trade_deriv_cfd') {
    return (
      process.env.NODE_ENV !== 'production' &&
      getTradeDerivS2SConfig().executionMode === 'local_internal'
    );
  }
  return false;
}

function getInternalAdapter(type: AdapterType) {
  return type === 'trade_deriv_cfd' ? tradeDerivCfdAdapter : paperAdapter;
}

export function getBrokerAdapter(type: AdapterType): IBrokerAdapter {
  switch (type) {
    case 'trade_deriv_cfd':
      return tradeDerivCfdAdapter;
    case 'metaapi':
      return metaApiAdapter;
    case 'oanda':
      return oandaAdapter;
    case 'alpaca':
      return alpacaAdapter;
    case 'paper_clearing':
    default:
      return paperAdapter;
  }
}

const lastEquityPushByAccount = new Map<string, number>();
const inFlightOrderIds = new Set<string>();
const inFlightPositionIds = new Set<string>();
const inFlightStopOutAccounts = new Set<string>();

/**
 * Enforces configurable virtual margin stop-out protection (default 50%) on paper-clearing accounts.
 * Liquidates the largest losing open position first until margin level recovers above stop-out.
 */
async function enforcePaperStopOutIfNeeded(
  account: TradingAccountRecord,
  stopOutLevelPct: number,
  onAccountEvent?: (userId: string, event: Record<string, unknown>) => void
): Promise<void> {
  if (
    !isInternalExecutionAdapter(account.adapterType) ||
    stopOutLevelPct <= 0 ||
    account.margin <= 0 ||
    account.marginLevel > stopOutLevelPct ||
    inFlightStopOutAccounts.has(account.id)
  ) {
    return;
  }

  inFlightStopOutAccounts.add(account.id);
  try {
    let current = account;
    for (let attempt = 0; attempt < 25; attempt++) {
      if (current.margin <= 0 || current.marginLevel > stopOutLevelPct) break;
      const openPositions = await store.listPositionsByAccount(current.id);
      if (openPositions.length === 0) break;

      const sorted = [...openPositions].sort((a, b) => a.profit - b.profit);
      const worst = sorted[0];
      if (!worst || inFlightPositionIds.has(worst.id)) break;

      inFlightPositionIds.add(worst.id);
      try {
        const adapter = getInternalAdapter(current.adapterType);
        const { history, updatedAccount } = await adapter.closePosition({
          account: current,
          position: worst,
          ledgerEventType: 'stop_out_close',
        });
        current = updatedAccount;
        await store.createNotification({
          userId: current.userId,
          title: 'Margin Stop Out',
          body: `Closed #${worst.ticketNumber} ${worst.symbol} @ ${history.closePrice} (${history.profit >= 0 ? '+' : ''}$${history.profit.toFixed(2)}) due to margin stop-out (${stopOutLevelPct}%).`,
          category: 'trade',
        });
        await store.createJournalLog({
          userId: current.userId,
          accountId: current.id,
          source: 'RiskGuard',
          level: 'warn',
          message: `Stop-out liquidated #${worst.ticketNumber} ${worst.symbol} @ ${history.closePrice} (P&L: ${history.profit.toFixed(2)}) at margin level ${account.marginLevel.toFixed(1)}%`,
        });
        onAccountEvent?.(current.userId, { type: 'trade:update', accountId: current.id });
      } catch {
        // Position may have already been closed concurrently
        break;
      } finally {
        inFlightPositionIds.delete(worst.id);
      }
    }
  } finally {
    inFlightStopOutAccounts.delete(account.id);
  }
}

/**
 * Evaluates live market ticks against paper-clearing open positions (SL/TP), pending orders
 * (including two-stage stop-limit), and margin stop-out protection.
 */
export async function processLiveTickForSymbol(
  quote: LiveQuote,
  onAccountEvent?: (userId: string, event: Record<string, unknown>) => void
): Promise<void> {
  if (quote.isLive === false || quote.feedSource === 'Initializing Live Feed') {
    return;
  }

  // 1. Check pending orders and open positions strictly for this symbol (cached/indexed in store)
  const [symbolOrders, symbolPositions] = await Promise.all([
    store.listPendingOrdersForSymbol(quote.symbol),
    store.listOpenPositionsForSymbol(quote.symbol),
  ]);

  if (symbolOrders.length === 0 && symbolPositions.length === 0) {
    return;
  }

  const paperConfig = await store.getPaperTradingConfig();
  const touchedAccounts = new Set<string>();

  for (const order of symbolOrders) {
    if (inFlightOrderIds.has(order.id)) continue;

    const account = await store.getAccountById(order.accountId);
    if (!account || !isInternalExecutionAdapter(account.adapterType)) continue;

    const fillPrice = order.side === 'buy' ? quote.ask : quote.bid;
    let triggered = false;
    let stopTriggeredNow = false;

    if (order.type === 'buy_limit' && quote.ask <= order.requestedPrice) triggered = true;
    if (order.type === 'sell_limit' && quote.bid >= order.requestedPrice) triggered = true;
    if (order.type === 'buy_stop' && quote.ask >= order.requestedPrice) triggered = true;
    if (order.type === 'sell_stop' && quote.bid <= order.requestedPrice) triggered = true;

    // Two-stage Stop-Limit handling: first trigger stop price, then fill when limit price is reached
    if (order.type === 'buy_stop_limit') {
      const targetLimit = order.limitPrice ?? order.requestedPrice;
      if (!order.stopTriggeredAt) {
        if (quote.ask >= order.requestedPrice) {
          stopTriggeredNow = true;
          if (quote.ask <= targetLimit) triggered = true;
        }
      } else if (quote.ask <= targetLimit) {
        triggered = true;
      }
    }
    if (order.type === 'sell_stop_limit') {
      const targetLimit = order.limitPrice ?? order.requestedPrice;
      if (!order.stopTriggeredAt) {
        if (quote.bid <= order.requestedPrice) {
          stopTriggeredNow = true;
          if (quote.bid >= targetLimit) triggered = true;
        }
      } else if (quote.bid >= targetLimit) {
        triggered = true;
      }
    }

    if (stopTriggeredNow && !triggered) {
      inFlightOrderIds.add(order.id);
      try {
        const stopTs = new Date().toISOString();
        await store.updateOrder(order.id, { stopTriggeredAt: stopTs });
        await store.createJournalLog({
          userId: account.userId,
          accountId: account.id,
          source: 'OrderEngine',
          level: 'info',
          message: `Stop price reached on #${order.ticketNumber} ${order.type} ${order.symbol} @ ${fillPrice}; awaiting limit ${order.limitPrice ?? order.requestedPrice}`,
        });
      } finally {
        inFlightOrderIds.delete(order.id);
      }
      continue;
    }

    if (!triggered) continue;

    inFlightOrderIds.add(order.id);
    try {
      const latestAccount = (await store.getAccountById(order.accountId)) ?? account;
      const reqMargin = calculateRequiredMarginUsd(
        order.symbol,
        order.volume,
        fillPrice,
        latestAccount.leverage
      );

      if (reqMargin > latestAccount.freeMargin) {
        const rejected = await store.claimPendingOrderTransition(order.id, {
          status: 'rejected',
        });
        if (rejected) {
          await store.createJournalLog({
            userId: latestAccount.userId,
            accountId: latestAccount.id,
            source: 'OrderEngine',
            level: 'warn',
            message: `Pending order #${order.ticketNumber} ${order.symbol} rejected: insufficient free margin.`,
          });
        }
        continue;
      }

      const claimed = await store.claimPendingOrderTransition(order.id, {
        status: 'filled',
        filledPrice: fillPrice,
        filledAt: new Date().toISOString(),
      });
      // Prevent duplicate execution under concurrent tick bursts
      if (!claimed) continue;

      const exitQuote = order.side === 'buy' ? quote.bid : quote.ask;
      const initialProfit = calculatePositionProfitUsd(
        order.symbol,
        order.side,
        order.volume,
        fillPrice,
        exitQuote
      );
      const pos = await store.createPosition({
        ticketNumber: order.ticketNumber,
        accountId: latestAccount.id,
        userId: latestAccount.userId,
        orderId: order.id,
        symbol: order.symbol,
        side: order.side,
        volume: order.volume,
        openPrice: fillPrice,
        currentPrice: exitQuote,
        stopLoss: order.stopLoss,
        takeProfit: order.takeProfit,
        swap: 0,
        commission: Number((-order.volume * paperConfig.commissionPerLotUsd).toFixed(2)),
        profit: initialProfit,
        comment: order.comment,
      });
      if (latestAccount.adapterType === 'trade_deriv_cfd') {
        await store.appendPaperLedgerEntry({
          idempotencyKey: `margin_res:${order.id}`,
          userId: latestAccount.userId,
          accountId: latestAccount.id,
          accountNumber: latestAccount.accountNumber,
          eventType: 'margin_reserve',
          amount: 0,
          balanceBefore: latestAccount.balance,
          balanceAfter: latestAccount.balance,
          currency: latestAccount.currency,
          symbol: order.symbol,
          ticketNumber: order.ticketNumber,
          referenceId: order.id,
          notes: `Reserved ${reqMargin.toFixed(2)} ${latestAccount.currency} margin for triggered pending #${order.ticketNumber}`,
          metadata: { reservedMargin: reqMargin, leverage: latestAccount.leverage },
        });
      }
      await store.appendPaperLedgerEntry({
        idempotencyKey: `exec:${order.id}`,
        userId: latestAccount.userId,
        accountId: latestAccount.id,
        accountNumber: latestAccount.accountNumber,
        eventType: 'order_execution',
        amount: 0,
        balanceBefore: latestAccount.balance,
        balanceAfter: latestAccount.balance,
        currency: latestAccount.currency,
        symbol: order.symbol,
        ticketNumber: order.ticketNumber,
        referenceId: order.id,
        notes: `Pending order triggered: ${order.type} ${order.side.toUpperCase()} ${order.volume} ${order.symbol} @ ${fillPrice}`,
        metadata: {
          pendingOrderType: order.type,
          side: order.side,
          volume: order.volume,
          fillPrice,
          commissionAccrued: Number((-order.volume * paperConfig.commissionPerLotUsd).toFixed(2)),
          stopLoss: order.stopLoss,
          takeProfit: order.takeProfit,
        },
      });
      await store.createNotification({
        userId: latestAccount.userId,
        title: `Pending Order Filled`,
        body: `#${order.ticketNumber} ${order.side.toUpperCase()} ${order.volume} ${order.symbol} @ ${fillPrice}`,
        category: 'trade',
      });
      await store.createJournalLog({
        userId: latestAccount.userId,
        accountId: latestAccount.id,
        source: 'Trades',
        level: 'info',
        message: `Triggered pending order #${order.ticketNumber}: ${order.side} ${order.volume} ${order.symbol} at ${fillPrice}`,
      });
      await getInternalAdapter(latestAccount.adapterType).recalculateAccount(latestAccount);
      touchedAccounts.add(latestAccount.id);
      onAccountEvent?.(latestAccount.userId, {
        type: 'trade:update',
        accountId: latestAccount.id,
        position: pos,
      });
    } finally {
      inFlightOrderIds.delete(order.id);
    }
  }

  // 2. Update open positions floating P&L & evaluate SL/TP
  for (const pos of symbolPositions) {
    if (inFlightPositionIds.has(pos.id)) continue;

    const exitPrice = pos.side === 'buy' ? quote.bid : quote.ask;
    const profit = calculatePositionProfitUsd(pos.symbol, pos.side, pos.volume, pos.openPrice, exitPrice);

    const account = await store.getAccountById(pos.accountId);
    if (!account) continue;

    let hitSl = false;
    let hitTp = false;
    if (isInternalExecutionAdapter(account.adapterType)) {
      if (pos.stopLoss !== null) {
        if (pos.side === 'buy' && exitPrice <= pos.stopLoss) hitSl = true;
        if (pos.side === 'sell' && exitPrice >= pos.stopLoss) hitSl = true;
      }
      if (pos.takeProfit !== null) {
        if (pos.side === 'buy' && exitPrice >= pos.takeProfit) hitTp = true;
        if (pos.side === 'sell' && exitPrice <= pos.takeProfit) hitTp = true;
      }
    }

    if (hitSl || hitTp) {
      inFlightPositionIds.add(pos.id);
      try {
        const { history } = await getInternalAdapter(account.adapterType).closePosition({
          account,
          position: pos,
        });
        await store.createNotification({
          userId: account.userId,
          title: hitTp ? 'Take Profit Hit' : 'Stop Loss Hit',
          body: `#${pos.ticketNumber} ${pos.symbol} closed @ ${history.closePrice} (${history.profit >= 0 ? '+' : ''}$${history.profit.toFixed(2)})`,
          category: 'trade',
        });
        await store.createJournalLog({
          userId: account.userId,
          accountId: account.id,
          source: 'Trades',
          level: 'info',
          message: `${hitTp ? 'TP' : 'SL'} triggered on #${pos.ticketNumber} ${pos.symbol} @ ${history.closePrice}, P&L: ${history.profit}`,
        });
        touchedAccounts.add(account.id);
        onAccountEvent?.(account.userId, { type: 'trade:update', accountId: account.id });
      } catch {
        // Position already closed concurrently
      } finally {
        inFlightPositionIds.delete(pos.id);
      }
    } else if (Math.abs(pos.currentPrice - exitPrice) > 0) {
      await store.updatePosition(pos.id, { currentPrice: exitPrice, profit });
      touchedAccounts.add(account.id);
    }
  }

  const now = Date.now();
  for (const accId of touchedAccounts) {
    const acc = await store.getAccountById(accId);
    if (acc && isInternalExecutionAdapter(acc.adapterType)) {
      const updated = await getInternalAdapter(acc.adapterType).recalculateAccount(acc);
      await enforcePaperStopOutIfNeeded(updated, paperConfig.stopOutLevelPct, onAccountEvent);
      const refreshed = (await store.getAccountById(accId)) ?? updated;
      const lastPush = lastEquityPushByAccount.get(accId) ?? 0;
      if (now - lastPush >= 1000) {
        lastEquityPushByAccount.set(accId, now);
        onAccountEvent?.(refreshed.userId, {
          type: 'account:equity',
          accountId: refreshed.id,
          equity: refreshed.equity,
          margin: refreshed.margin,
          freeMargin: refreshed.freeMargin,
          marginLevel: refreshed.marginLevel,
        });
      }
    }
  }
}

export async function recalculateAccountSnapshot(account: TradingAccountRecord): Promise<TradingAccountRecord> {
  const positions = await store.listPositionsByAccount(account.id);
  if (
    account.adapterType === 'trade_deriv_cfd' &&
    positions.length === 0 &&
    account.walletSyncedAt &&
    process.env.TRADE_DERIV_EXECUTION_MODE?.trim().toLowerCase() !== 'local_internal' &&
    Boolean(process.env.TRADEDERIV_BASE_URL?.trim() || process.env.TRADE_DERIV_API_BASE_URL?.trim())
  ) {
    return account;
  }
  let floating = 0;
  let margin = 0;
  for (const pos of positions) {
    const q = marketData.getQuote(pos.symbol);
    const exitPrice = pos.side === 'buy' ? q?.bid ?? pos.currentPrice : q?.ask ?? pos.currentPrice;
    const profit = calculatePositionProfitUsd(pos.symbol, pos.side, pos.volume, pos.openPrice, exitPrice);
    if (profit !== pos.profit || exitPrice !== pos.currentPrice) {
      await store.updatePosition(pos.id, { currentPrice: exitPrice, profit });
    }
    floating += profit + pos.swap + pos.commission;
    margin += calculateRequiredMarginUsd(pos.symbol, pos.volume, pos.openPrice, account.leverage);
  }
  const equity = Number((account.balance + account.credit + floating).toFixed(2));
  const freeMargin = Number((equity - margin).toFixed(2));
  const marginLevel = margin > 0 ? Number(((equity / margin) * 100).toFixed(2)) : 0;
  const withdrawableAmount = calculateWithdrawableAmount(account.balance, equity, margin);
  return (
    (await store.updateAccount(account.id, {
      equity,
      margin: Number(margin.toFixed(2)),
      freeMargin,
      marginLevel,
      marginReserved: Number(margin.toFixed(2)),
      withdrawableAmount,
    })) ?? account
  );
}

export async function syncBrokerAccountSnapshot(account: TradingAccountRecord): Promise<{
  account: TradingAccountRecord;
  positionsCount: number;
  ordersCount: number;
  syncedAt: string;
}> {
  if (account.adapterType === 'metaapi' && account.externalAccountRef && metaApiAdapter.isConfigured()) {
    const res = await metaApiAdapter.syncAccountSnapshot(account);
    const refreshed = (await store.getAccountById(account.id)) ?? account;
    return {
      account: refreshed,
      positionsCount: res.positionsCount,
      ordersCount: res.ordersCount,
      syncedAt: res.syncedAt,
    };
  }
  if (account.adapterType === 'oanda') {
    const res = await oandaAdapter.syncAccountSnapshot(account);
    const refreshed = (await store.getAccountById(account.id)) ?? account;
    return {
      account: refreshed,
      positionsCount: res.positionsCount,
      ordersCount: res.ordersCount,
      syncedAt: res.syncedAt,
    };
  }
  if (account.adapterType === 'alpaca') {
    const res = await alpacaAdapter.syncAccountSnapshot(account);
    const refreshed = (await store.getAccountById(account.id)) ?? account;
    return {
      account: refreshed,
      positionsCount: res.positionsCount,
      ordersCount: res.ordersCount,
      syncedAt: res.syncedAt,
    };
  }
  const updated = await recalculateAccountSnapshot(account);
  const [positions, orders] = await Promise.all([
    store.listPositionsByAccount(account.id),
    store.listOrdersByAccount(account.id),
  ]);
  return {
    account: updated,
    positionsCount: positions.length,
    ordersCount: orders.filter((o) => o.status === 'pending').length,
    syncedAt: new Date().toISOString(),
  };
}

export { generateTicketNumber };
