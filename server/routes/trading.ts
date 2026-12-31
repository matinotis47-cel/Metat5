import { Router } from 'express';
import { z } from 'zod';
import { BrokerExecutionError } from '../brokers/adapter.ts';
import { getBrokerAdapter, recalculateAccountSnapshot } from '../brokers/registry.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { validateBody } from '../middleware/validate.ts';
import { marketData } from '../services/marketData.ts';
import { store } from '../services/store.ts';
import { tradeDerivClient } from '../services/tradeDerivClient.ts';
import { wsHub } from '../ws/socketServer.ts';

const lastOverviewSyncByAccount = new Map<string, number>();

function sendBrokerError(res: any, err: any, fallbackMessage: string) {
  const status =
    err instanceof BrokerExecutionError
      ? err.statusCode
      : typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 400;
  res.status(status).json({ error: err?.message || fallbackMessage });
}

export const tradingRouter = Router();

const placeOrderSchema = z.object({
  accountId: z.string().min(1),
  symbol: z.string().min(2).max(40),
  side: z.enum(['buy', 'sell']),
  type: z.enum([
    'market',
    'buy_limit',
    'sell_limit',
    'buy_stop',
    'sell_stop',
    'buy_stop_limit',
    'sell_stop_limit',
  ]),
  volume: z.number().min(0.001).max(200),
  requestedPrice: z.number().positive().optional(),
  limitPrice: z.number().positive().nullable().optional(),
  stopLoss: z.number().positive().nullable().optional(),
  takeProfit: z.number().positive().nullable().optional(),
  deviation: z.number().int().min(0).max(500).optional(),
  comment: z.string().max(120).optional(),
  idempotencyKey: z.string().min(8).max(160).optional(),
});

const modifyPositionSchema = z.object({
  stopLoss: z.number().positive().nullable(),
  takeProfit: z.number().positive().nullable(),
  idempotencyKey: z.string().min(8).max(160).optional(),
});

tradingRouter.get('/overview', requireAuth, async (req: AuthenticatedRequest, res) => {
  await marketData.ensureFreshQuotes();
  const userId = req.auth!.sub;
  const requestedAccId = typeof req.query.accountId === 'string' ? req.query.accountId : null;
  const userAccounts = await store.listAccountsByUser(userId);
  const adminSettings = await store.getAdminSettings();

  let active =
    (requestedAccId ? userAccounts.find((a) => a.id === requestedAccId) : undefined) ??
    userAccounts.find((a) => a.isSelected) ??
    userAccounts[0];

  if (!active) {
    const notifications = await store.listNotifications(userId);
    const journalLogs = await store.listJournalLogs(userId);
    res.json({
      account: null,
      positions: [],
      orders: [],
      history: [],
      notifications,
      journalLogs,
    });
    return;
  }

  if (
    active.adapterType === 'trade_deriv_cfd' &&
    active.tradeDerivUserId &&
    tradeDerivClient.isConfigured()
  ) {
    const now = Date.now();
    const last = lastOverviewSyncByAccount.get(active.id) ?? 0;
    if (now - last >= 10_000) {
      lastOverviewSyncByAccount.set(active.id, now);
      const remote = await tradeDerivClient.fetchAuthoritativeCfdAccount(active.tradeDerivUserId);
      if (remote.ok) {
        const snap = remote.snapshot;
        const patch: Record<string, unknown> = {
          balance: snap.allocatedBalance,
          currency: snap.currency,
        };
        if (Number.isFinite(snap.leverage)) patch.leverage = snap.leverage;
        active = (await store.updateAccount(active.id, patch)) ?? active;
      }
    }
  }

  active = await recalculateAccountSnapshot(active);
  const [positions, orders, history, notifications, journalLogs] = await Promise.all([
    store.listPositionsByAccount(active.id),
    store.listOrdersByAccount(active.id),
    store.listHistoryByAccount(active.id),
    store.listNotifications(userId),
    store.listJournalLogs(userId),
  ]);

  res.json({
    account: store.sanitizeAccountForUser(active, adminSettings.accountClassificationVisibility),
    positions,
    orders,
    history,
    notifications,
    journalLogs,
  });
});

tradingRouter.post(
  '/orders',
  requireAuth,
  validateBody(placeOrderSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      await marketData.ensureFreshQuotes();
      const body = req.body as z.infer<typeof placeOrderSchema>;
      const canonicalSymbol = marketData.resolveSymbol(body.symbol) ?? body.symbol.toUpperCase();
      const account = await store.getAccountById(body.accountId);
      if (!account || account.userId !== req.auth!.sub) {
        res.status(404).json({ error: 'Trading account not found' });
        return;
      }
      if (!account.isActive || account.connectionStatus === 'disconnected') {
        res.status(400).json({ error: 'Trading account is disconnected or suspended.' });
        return;
      }

      const headerIdem = String(req.headers['x-idempotency-key'] || '').trim();
      const adapter = getBrokerAdapter(account.adapterType);
      const result = await adapter.placeOrder({
        account,
        symbol: canonicalSymbol,
        side: body.side,
        type: body.type,
        volume: body.volume,
        requestedPrice: body.requestedPrice,
        limitPrice: body.limitPrice ?? null,
        stopLoss: body.stopLoss ?? null,
        takeProfit: body.takeProfit ?? null,
        deviation: body.deviation ?? 10,
        comment: body.comment ?? '',
        idempotencyKey: body.idempotencyKey || (headerIdem.length >= 8 ? headerIdem : undefined),
      });

      await store.createJournalLog({
        userId: req.auth!.sub,
        accountId: account.id,
        source: 'Trades',
        level: 'info',
        message: `'${account.accountNumber}': ${body.type === 'market' ? 'instant' : body.type} ${body.side} ${body.volume} ${canonicalSymbol} @ ${result.order.filledPrice ?? result.order.requestedPrice}`,
      });
      await store.createNotification({
        userId: req.auth!.sub,
        title: body.type === 'market' ? 'Order Executed' : 'Pending Order Placed',
        body: `#${result.order.ticketNumber} ${body.side.toUpperCase()} ${body.volume} ${canonicalSymbol} @ ${result.order.filledPrice ?? result.order.requestedPrice}`,
        category: 'trade',
      });

      wsHub.sendToUser(req.auth!.sub, { type: 'trade:update', accountId: account.id });
      const adminSettings = await store.getAdminSettings();
      res.status(201).json({
        order: result.order,
        position: result.position ?? null,
        account: store.sanitizeAccountForUser(
          result.updatedAccount,
          adminSettings.accountClassificationVisibility
        ),
      });
    } catch (err: any) {
      sendBrokerError(res, err, 'Order execution rejected.');
    }
  }
);

tradingRouter.patch(
  '/positions/:id',
  requireAuth,
  validateBody(modifyPositionSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const position = await store.getPositionById(req.params.id);
      if (!position || position.userId !== req.auth!.sub) {
        res.status(404).json({ error: 'Open position not found' });
        return;
      }
      const account = await store.getAccountById(position.accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found' });
        return;
      }
      const { stopLoss, takeProfit, idempotencyKey } = req.body as z.infer<typeof modifyPositionSchema>;
      const headerIdem = String(req.headers['x-idempotency-key'] || '').trim();
      const adapter = getBrokerAdapter(account.adapterType);
      const updated = await adapter.modifyPosition({
        account,
        position,
        stopLoss,
        takeProfit,
        idempotencyKey: idempotencyKey || (headerIdem.length >= 8 ? headerIdem : undefined),
      });

      await store.createJournalLog({
        userId: req.auth!.sub,
        accountId: account.id,
        source: 'Trades',
        level: 'info',
        message: `Modified #${position.ticketNumber} ${position.symbol} sl: ${stopLoss ?? '0.00'} tp: ${takeProfit ?? '0.00'}`,
      });
      wsHub.sendToUser(req.auth!.sub, { type: 'trade:update', accountId: account.id });
      res.json({ position: updated });
    } catch (err: any) {
      sendBrokerError(res, err, 'Failed to modify position.');
    }
  }
);

tradingRouter.post('/positions/:id/close', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    await marketData.ensureFreshQuotes();
    const position = await store.getPositionById(req.params.id);
    if (!position || position.userId !== req.auth!.sub) {
      res.status(404).json({ error: 'Open position not found' });
      return;
    }
    const account = await store.getAccountById(position.accountId);
    if (!account) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    const requestedVolume =
      req.body && typeof req.body.volume === 'number' && Number.isFinite(req.body.volume)
        ? Number(req.body.volume)
        : undefined;
    const headerIdem = String(req.headers['x-idempotency-key'] || '').trim();
    const bodyIdem =
      req.body && typeof req.body.idempotencyKey === 'string' && req.body.idempotencyKey.trim().length >= 8
        ? req.body.idempotencyKey.trim()
        : undefined;
    const adapter = getBrokerAdapter(account.adapterType);
    const { history, updatedAccount } = await adapter.closePosition({
      account,
      position,
      volume: requestedVolume,
      idempotencyKey: bodyIdem || (headerIdem.length >= 8 ? headerIdem : undefined),
    });

    await store.createJournalLog({
      userId: req.auth!.sub,
      accountId: account.id,
      source: 'Trades',
      level: 'info',
      message: `Closed #${position.ticketNumber} ${position.side} ${history.volume} ${position.symbol} @ ${history.closePrice} (Profit: ${history.profit >= 0 ? '+' : ''}${history.profit.toFixed(2)})`,
    });
    await store.createNotification({
      userId: req.auth!.sub,
      title: 'Position Closed',
      body: `#${position.ticketNumber} ${position.symbol} closed @ ${history.closePrice} (${history.profit >= 0 ? '+' : ''}$${history.profit.toFixed(2)})`,
      category: 'trade',
    });

    wsHub.sendToUser(req.auth!.sub, { type: 'trade:update', accountId: account.id });
    const adminSettings = await store.getAdminSettings();
    res.json({
      history,
      account: store.sanitizeAccountForUser(
        updatedAccount,
        adminSettings.accountClassificationVisibility
      ),
    });
  } catch (err: any) {
    sendBrokerError(res, err, 'Failed to close position.');
  }
});

tradingRouter.delete('/orders/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const order = await store.getOrderById(req.params.id);
    if (!order || order.userId !== req.auth!.sub) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.status !== 'pending') {
      res.status(400).json({ error: 'Only pending orders can be cancelled.' });
      return;
    }
    const account = await store.getAccountById(order.accountId);
    if (!account) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    const headerIdem = String(req.headers['x-idempotency-key'] || '').trim();
    const bodyIdem =
      req.body && typeof req.body.idempotencyKey === 'string' && req.body.idempotencyKey.trim().length >= 8
        ? req.body.idempotencyKey.trim()
        : undefined;
    const adapter = getBrokerAdapter(account.adapterType);
    const cancelled = await adapter.cancelPendingOrder(
      account,
      order,
      bodyIdem || (headerIdem.length >= 8 ? headerIdem : undefined)
    );
    await store.createJournalLog({
      userId: req.auth!.sub,
      accountId: account.id,
      source: 'Trades',
      level: 'info',
      message: `Cancelled pending order #${order.ticketNumber} ${order.symbol}`,
    });
    wsHub.sendToUser(req.auth!.sub, { type: 'trade:update', accountId: account.id });
    res.json({ order: cancelled });
  } catch (err: any) {
    sendBrokerError(res, err, 'Failed to cancel order.');
  }
});

tradingRouter.get('/ea-status', requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.sub;
  const requestedAccId = typeof req.query.accountId === 'string' ? req.query.accountId : null;
  const userAccounts = await store.listAccountsByUser(userId);
  const adminSettings = await store.getAdminSettings();

  if (requestedAccId && !userAccounts.some((a) => a.id === requestedAccId)) {
    res.status(404).json({ error: 'Trading account not found' });
    return;
  }

  const active =
    (requestedAccId ? userAccounts.find((a) => a.id === requestedAccId) : undefined) ??
    userAccounts.find((a) => a.isSelected) ??
    userAccounts[0];

  if (!active) {
    res.json({ assigned: false, account: null });
    return;
  }

  const safeAccount = store.sanitizeAccountForUser(
    active,
    adminSettings.accountClassificationVisibility
  );

  const assignment = await store.getEaAssignmentByAccountId(active.id);
  if (!assignment || assignment.userId !== userId) {
    res.json({
      assigned: false,
      account: safeAccount,
      eaName: null,
      platform: active.platform,
      selectedStrategy: 'NONE',
      runtimeState: 'WAITING_AUTHORIZATION',
      activationStatus: 'inactive',
      tradingEnabled: false,
      terminalConnected: active.connectionStatus === 'connected',
      mqlTradeAllowed: false,
      terminalTradeAllowed: false,
      lastHeartbeatAt: null,
      latestHeartbeat: null,
      recentEvents: [],
      recentLogs: [],
      readOnly: true,
    });
    return;
  }

  const [ea, instance, heartbeats, events, logs] = await Promise.all([
    assignment.eaId ? store.getEaById(assignment.eaId) : Promise.resolve(undefined),
    store.getEaInstanceByAccountId(active.id),
    store.listEaTerminalHeartbeats(active.id, 1),
    store.listEaTradeEvents(active.id, 20),
    store.listEaExecutionLogs(active.id, 20),
  ]);

  res.json({
    assigned: true,
    account: safeAccount,
    eaName: ea?.name ?? 'XMT EA',
    binaryFormat: ea?.binaryFormat ?? (active.platform === 'mt5' ? 'mq5' : 'ex4'),
    platform: active.platform,
    executionEngine: assignment.executionEngine,
    selectedStrategy: assignment.selectedStrategy,
    runtimeState: assignment.runtimeState,
    activationStatus: assignment.activationStatus,
    tradingEnabled: assignment.tradingEnabled,
    presetName: assignment.presetName,
    symbol: assignment.symbol,
    timeframe: assignment.timeframe,
    magicNumber: assignment.magicNumber,
    instanceId: assignment.instanceId,
    terminalConnected: instance?.terminalConnected ?? active.connectionStatus === 'connected',
    mqlTradeAllowed: instance?.mqlTradeAllowed ?? false,
    terminalTradeAllowed: instance?.terminalTradeAllowed ?? false,
    statusMessage: instance?.statusMessage ?? null,
    lastHeartbeatAt: instance?.lastHeartbeatAt ?? heartbeats[0]?.createdAt ?? null,
    latestHeartbeat: heartbeats[0] ?? null,
    recentEvents: events,
    recentLogs: logs.map(({ id, level, eventType, message, createdAt }) => ({
      id,
      level,
      eventType,
      message,
      createdAt,
    })),
    readOnly: true,
  });
});

tradingRouter.get('/ledger', requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.sub;
  const requestedAccId = typeof req.query.accountId === 'string' ? req.query.accountId.trim() : null;
  const userAccounts = await store.listAccountsByUser(userId);

  if (requestedAccId) {
    const target = userAccounts.find((a) => a.id === requestedAccId);
    if (!target) {
      res.status(404).json({ error: 'Trading account not found' });
      return;
    }
    const entries = await store.listPaperLedgerByAccount(target.id);
    res.json({
      accountId: target.id,
      accountNumber: target.accountNumber,
      balance: target.balance,
      currency: target.currency,
      entries,
    });
    return;
  }

  const active = userAccounts.find((a) => a.isSelected) ?? userAccounts[0];
  if (!active) {
    res.json({ accountId: null, accountNumber: null, balance: 0, currency: 'USD', entries: [] });
    return;
  }

  const entries = await store.listPaperLedgerByAccount(active.id);
  res.json({
    accountId: active.id,
    accountNumber: active.accountNumber,
    balance: active.balance,
    currency: active.currency,
    entries,
  });
});

tradingRouter.post('/notifications/:id/read', requireAuth, async (req: AuthenticatedRequest, res) => {
  await store.markNotificationRead(req.params.id, req.auth!.sub);
  res.json({ ok: true });
});
