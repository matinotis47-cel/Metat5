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

function isPlaceholderAccountNumber(accountNumber: string): boolean {
  return /^TD\d+$/i.test(accountNumber.trim());
}

function buildSyncDiagnostics(
  account: {
    id: string;
    accountNumber: string;
    adapterType: string;
    connectionStatus: string;
    serverName: string;
    serverRegion?: string | null;
    metat5AccountRef?: string | null;
    cfdAccountId?: string | null;
    walletSyncedAt?: string | null;
    lastSyncedAt?: string | null;
    balance: number;
    currency: string;
    actualAccountType?: string;
  },
  extra?: { totalHydratedAccounts?: number; fundedAccountId?: string | null }
) {
  const balanceSource = store.deriveBalanceSource(account as any);
  const placeholder = isPlaceholderAccountNumber(account.accountNumber);
  const isDemoCfd =
    account.adapterType === 'trade_deriv_cfd' &&
    (account.actualAccountType === 'demo' || /demo/i.test(account.serverName || ''));
  const demoUnprovisioned = isDemoCfd && !account.metat5AccountRef;
  const notes: string[] = [];
  if (demoUnprovisioned) {
    notes.push(`Demo CFD account ${account.accountNumber} is not yet provisioned on DERIV SVG LLC.`);
  } else if (account.balance <= 0) {
    if (placeholder || !account.metat5AccountRef) {
      notes.push(
        `Account ${account.accountNumber} is showing 0.00 ${account.currency} (${balanceSource}; missing metat5_account_ref).`
      );
    } else if (!account.walletSyncedAt) {
      notes.push(`Account ${account.accountNumber} has not completed an authoritative balance sync yet.`);
    } else {
      notes.push(`Authoritative balance reported as 0.00 ${account.currency}.`);
    }
  }
  if (extra?.fundedAccountId && extra.fundedAccountId !== account.id) {
    notes.push('A funded CFD account is available; switch accounts to trade it.');
  }
  return {
    accountId: account.id,
    accountNumber: account.accountNumber,
    accountRef: account.metat5AccountRef ?? null,
    cfdAccountId: account.cfdAccountId ?? null,
    serverName: account.serverName,
    serverRegion: account.serverRegion ?? null,
    balanceSource,
    balance: account.balance,
    currency: account.currency,
    lastSyncedAt: account.lastSyncedAt ?? null,
    walletSyncedAt: account.walletSyncedAt ?? null,
    isPlaceholderAccountNumber: placeholder,
    ...(demoUnprovisioned ? { syncStatus: 'not_provisioned', demoProvisioned: false } : {}),
    ...(extra?.totalHydratedAccounts !== undefined
      ? { totalHydratedAccounts: extra.totalHydratedAccounts }
      : {}),
    ...(extra?.fundedAccountId !== undefined ? { fundedAccountId: extra.fundedAccountId } : {}),
    summary: notes.length > 0 ? notes.join(' ') : null,
  };
}

function buildExecutionDiagnostics(account: {
  id: string;
  accountNumber: string;
  adapterType: string;
  connectionStatus: string;
  executionEngine?: string;
  liveApproved?: boolean;
  metat5AccountRef?: string | null;
  cfdAccountId?: string | null;
  tradeDerivUserId?: string | null;
  walletSyncedAt?: string | null;
  lastSyncedAt?: string | null;
  balance?: number;
}) {
  const executionEngine = account.executionEngine ?? 'NONE';
  const liveApproved = Boolean(account.liveApproved);
  const balanceSource = store.deriveBalanceSource(account as any);
  const blockReasons: string[] = [];
  const notes: string[] = [];
  if (account.connectionStatus !== 'connected') {
    blockReasons.push(`connection_${account.connectionStatus}`);
    notes.push(`Account status is '${account.connectionStatus}'.`);
  }
  if (account.adapterType === 'trade_deriv_cfd') {
    if (!account.tradeDerivUserId) {
      blockReasons.push('missing_trade_deriv_user_id');
      notes.push('Missing DERIV SVG LLC identity binding.');
    }
    if (!account.metat5AccountRef) {
      blockReasons.push('missing_metat5_account_ref');
      notes.push('Missing metat5_account_ref binding.');
    }
    if (!account.cfdAccountId) {
      blockReasons.push('missing_cfd_account_id');
      notes.push('Missing cfd_account_id binding.');
    }
  }
  if (executionEngine === 'NONE') {
    blockReasons.push('execution_engine_none');
    notes.push("execution_engine is 'NONE' (no automated execution engine assigned).");
  }
  if (!liveApproved) {
    blockReasons.push('live_not_approved');
    notes.push('live_approved is false (live automated execution not approved).');
  }
  if (typeof account.balance === 'number' && account.balance <= 0) {
    blockReasons.push('unfunded_zero_balance');
    notes.push('Account balance is 0.00.');
  }
  return {
    accountId: account.id,
    accountNumber: account.accountNumber,
    accountRef: account.metat5AccountRef ?? null,
    cfdAccountId: account.cfdAccountId ?? null,
    balanceSource,
    adapterType: account.adapterType,
    connectionStatus: account.connectionStatus,
    executionEngine,
    liveApproved,
    metat5AccountRefBound: Boolean(account.metat5AccountRef),
    cfdAccountIdBound: Boolean(account.cfdAccountId),
    tradeDerivUserIdBound: Boolean(account.tradeDerivUserId),
    walletSyncedAt: account.walletSyncedAt ?? null,
    lastSyncedAt: account.lastSyncedAt ?? null,
    blockReasons,
    summary: notes.length > 0 ? notes.join(' ') : null,
  };
}

function sendBrokerError(
  res: any,
  err: any,
  fallbackMessage: string,
  fallbackDiagnostics?: Record<string, unknown>
) {
  const status =
    err instanceof BrokerExecutionError
      ? err.statusCode
      : typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 400;
  const code = err instanceof BrokerExecutionError ? err.code : undefined;
  const diagnostics =
    (err instanceof BrokerExecutionError ? err.diagnostics : undefined) ?? fallbackDiagnostics;
  res.status(status).json({
    error: err?.message || fallbackMessage,
    ...(code ? { code } : {}),
    ...(diagnostics ? { diagnostics } : {}),
  });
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
  const requestedAccId = typeof req.query.accountId === 'string' ? req.query.accountId.trim() : null;
  if (requestedAccId) {
    const requestedAcc = await store.getAccountById(requestedAccId);
    if (requestedAcc && requestedAcc.userId !== userId) {
      res.status(403).json({
        error: 'Account does not belong to the authenticated user.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
      return;
    }
    if (!requestedAcc) {
      res.status(404).json({ error: 'Trading account not found' });
      return;
    }
  }
  const userAccounts = await store.listAccountsByUser(userId);
  const adminSettings = await store.getAdminSettings();

  let active = requestedAccId
    ? userAccounts.find((a) => a.id === requestedAccId)
    : (userAccounts.find((a) => a.isSelected) ?? userAccounts[0]);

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

  let hydratedAccounts = userAccounts;
  const userRecord = await store.getUserById(userId);
  if (
    active.tradeDerivUserId &&
    userRecord?.externalUserId &&
    active.tradeDerivUserId !== userRecord.externalUserId
  ) {
    res.status(403).json({
      error: 'Account identity does not match the authenticated DERIV SVG LLC user.',
      code: 'ACCOUNT_OWNERSHIP_MISMATCH',
    });
    return;
  }
  const resolvedExtUserId =
    active.tradeDerivUserId ??
    userRecord?.externalUserId ??
    null;

  if (
    resolvedExtUserId &&
    active.adapterType === 'trade_deriv_cfd' &&
    tradeDerivClient.isConfigured()
  ) {
    const now = Date.now();
    const syncKey = `user:${resolvedExtUserId}`;
    const last = lastOverviewSyncByAccount.get(syncKey) ?? 0;
    if (now - last >= 10_000) {
      lastOverviewSyncByAccount.set(syncKey, now);
      const owner = userRecord ?? (await store.getUserById(userId));
      const remoteMulti = await tradeDerivClient.fetchAuthoritativeCfdAccounts(
        resolvedExtUserId,
        active.metat5AccountRef ?? undefined
      );
      if (remoteMulti.ok && remoteMulti.accounts.length > 0) {
        const syncedMulti = await store.syncTradeDerivAccountsForUser({
          userId,
          externalUserId: resolvedExtUserId,
          displayName: owner?.fullName ?? active.accountName,
          snapshots: remoteMulti.accounts,
          preferredAccountRef: active.metat5AccountRef ?? active.cfdAccountId ?? undefined,
          reconciliationStatus: 'reconciled',
        });
        hydratedAccounts = await store.listAccountsByUser(userId);
        const currentActiveId = active.id;
        const refreshedActive = hydratedAccounts.find((a) => a.id === currentActiveId);
        const activeIsStalePlaceholder =
          !requestedAccId &&
          (!refreshedActive ||
            (refreshedActive.balance === 0 &&
              (!refreshedActive.metat5AccountRef ||
                isPlaceholderAccountNumber(refreshedActive.accountNumber))));
        if (
          activeIsStalePlaceholder &&
          syncedMulti.primaryAccount &&
          syncedMulti.primaryAccount.balance > 0
        ) {
          active =
            hydratedAccounts.find((a) => a.id === syncedMulti.primaryAccount!.id) ??
            syncedMulti.primaryAccount;
          await store.selectAccount(userId, active.id);
        } else if (refreshedActive) {
          active = refreshedActive;
        }
      } else if (active.connectionStatus === 'connecting' && !active.walletSyncedAt) {
        active = (await store.updateAccount(active.id, { connectionStatus: 'error' })) ?? active;
      }
    }
  }

  active = await recalculateAccountSnapshot(active);
  const fundedAccount = hydratedAccounts
    .filter((a) => a.adapterType === 'trade_deriv_cfd' && a.balance > 0)
    .sort((a, b) => b.balance - a.balance)[0];

  const [positions, orders, history, notifications, journalLogs] = await Promise.all([
    store.listPositionsByAccount(active.id),
    store.listOrdersByAccount(active.id),
    store.listHistoryByAccount(active.id),
    store.listNotifications(userId),
    store.listJournalLogs(userId),
  ]);

  res.json({
    account: store.sanitizeAccountForUser(active, adminSettings.accountClassificationVisibility),
    executionDiagnostics: buildExecutionDiagnostics(active),
    syncDiagnostics: buildSyncDiagnostics(active, {
      totalHydratedAccounts: hydratedAccounts.length,
      fundedAccountId: fundedAccount?.id ?? null,
    }),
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
    let activeOrderAccount: Awaited<ReturnType<typeof store.getAccountById>>;
    try {
      await marketData.ensureFreshQuotes();
      const body = req.body as z.infer<typeof placeOrderSchema>;
      const canonicalSymbol = marketData.resolveSymbol(body.symbol) ?? body.symbol.toUpperCase();
      const account = await store.getAccountById(body.accountId);
      activeOrderAccount = account;
      if (!account) {
        res.status(404).json({ error: 'Trading account not found' });
        return;
      }
      if (account.userId !== req.auth!.sub) {
        res.status(403).json({
          error: 'Account does not belong to the authenticated user.',
          code: 'ACCOUNT_OWNERSHIP_MISMATCH',
        });
        return;
      }
      if (!account.isActive || account.connectionStatus === 'disconnected') {
        res.status(400).json({
          error: 'Trading account is disconnected or suspended.',
          code: 'account_disconnected',
          diagnostics: buildExecutionDiagnostics(account),
        });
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
      sendBrokerError(
        res,
        err,
        'Order execution rejected.',
        activeOrderAccount ? buildExecutionDiagnostics(activeOrderAccount) : undefined
      );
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
      if (!position) {
        res.status(404).json({ error: 'Open position not found' });
        return;
      }
      if (position.userId !== req.auth!.sub) {
        res.status(403).json({
          error: 'Position does not belong to the authenticated user.',
          code: 'ACCOUNT_OWNERSHIP_MISMATCH',
        });
        return;
      }
      const account = await store.getAccountById(position.accountId);
      if (!account || account.userId !== req.auth!.sub) {
        res.status(403).json({
          error: 'Account does not belong to the authenticated user.',
          code: 'ACCOUNT_OWNERSHIP_MISMATCH',
        });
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
    if (!position) {
      res.status(404).json({ error: 'Open position not found' });
      return;
    }
    if (position.userId !== req.auth!.sub) {
      res.status(403).json({
        error: 'Position does not belong to the authenticated user.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
      return;
    }
    const account = await store.getAccountById(position.accountId);
    if (!account || account.userId !== req.auth!.sub) {
      res.status(403).json({
        error: 'Account does not belong to the authenticated user.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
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
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.userId !== req.auth!.sub) {
      res.status(403).json({
        error: 'Order does not belong to the authenticated user.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
      return;
    }
    if (order.status !== 'pending') {
      res.status(400).json({ error: 'Only pending orders can be cancelled.' });
      return;
    }
    const account = await store.getAccountById(order.accountId);
    if (!account || account.userId !== req.auth!.sub) {
      res.status(403).json({
        error: 'Account does not belong to the authenticated user.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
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

// ---------------- AUTHORITATIVE WALLET <-> CFD TRANSFERS ----------------

const inFlightTransfers = new Set<string>();

const submitTransferSchema = z.object({
  direction: z.enum(['allocation_in', 'withdrawal_out']).optional(),
  sourceAccountId: z.string().min(1).max(160),
  destinationAccountId: z.string().min(1).max(160),
  amount: z.number().finite().positive().max(100_000_000),
  currency: z.string().trim().min(3).max(8),
  idempotencyKey: z.string().trim().min(8).max(160).optional(),
  notes: z.string().max(400).optional(),
});

function resolveWalletEndpointId(externalUserId: string, accountEnv: 'real' | 'demo') {
  return `wallet:${accountEnv}:${externalUserId}`;
}

tradingRouter.get('/transfers/context', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.auth!.sub;
    const requestedAccId = typeof req.query.accountId === 'string' ? req.query.accountId.trim() : '';
    const userAccounts = await store.listAccountsByUser(userId);
    if (requestedAccId) {
      const existingRequested = await store.getAccountById(requestedAccId);
      if (existingRequested && existingRequested.userId !== userId) {
        res.status(403).json({
          error: 'Account does not belong to the authenticated user.',
          code: 'ACCOUNT_OWNERSHIP_MISMATCH',
        });
        return;
      }
      if (!existingRequested) {
        res.status(404).json({ error: 'Trading account not found' });
        return;
      }
    }
    const active = requestedAccId
      ? userAccounts.find((a) => a.id === requestedAccId)
      : (userAccounts.find((a) => a.isSelected && a.adapterType === 'trade_deriv_cfd') ??
         userAccounts.find((a) => a.adapterType === 'trade_deriv_cfd') ??
         userAccounts.find((a) => a.isSelected) ??
         userAccounts[0]);

    if (!active) {
      res.json({
        configured: tradeDerivClient.isConfigured(),
        account: null,
        endpoints: [],
        transfers: [],
        missingRefs: ['cfd_account'],
      });
      return;
    }

    const accountEnv: 'real' | 'demo' = active.actualAccountType === 'demo' ? 'demo' : 'real';
    let currentAccount = active;
    let walletAccountRef: string | null = null;
    let walletBalance: number | null = null;
    let syncError: string | null = null;
    const externalUserId = active.tradeDerivUserId || null;

    if (active.adapterType === 'trade_deriv_cfd' && externalUserId && tradeDerivClient.isConfigured()) {
      const resolved = await tradeDerivClient.resolveAuthoritativeAccountRefs({
        externalUserId,
        metat5AccountRef: active.metat5AccountRef,
        cfdAccountId: active.cfdAccountId,
        accountNumber: active.accountNumber,
      });
      if (resolved.ok) {
        walletAccountRef = resolved.walletAccountRef ?? null;
        if (resolved.snapshot) {
          walletBalance =
            typeof resolved.snapshot.walletBalance === 'number' && Number.isFinite(resolved.snapshot.walletBalance)
              ? resolved.snapshot.walletBalance
              : null;
          const synced = await store.syncTradeDerivAccountSnapshot({
            userId,
            accountId: active.id,
            externalUserId,
            metat5AccountRef: resolved.metat5AccountRef,
            cfdAccountId: resolved.cfdAccountId ?? null,
            accountNumber: resolved.accountNumber ?? null,
            fullName: resolved.snapshot.fullName ?? null,
            serverName: resolved.snapshot.serverName ?? null,
            serverRegion: resolved.snapshot.serverRegion ?? null,
            marginMode: resolved.snapshot.marginMode ?? null,
            accountEnv: resolved.snapshot.accountEnv ?? accountEnv,
            currency: resolved.snapshot.currency,
            leverage: resolved.snapshot.leverage,
            balance: resolved.snapshot.allocatedBalance,
            equity: resolved.snapshot.equity,
            margin: resolved.snapshot.usedMargin ?? resolved.snapshot.reservedMargin,
            freeMargin: resolved.snapshot.freeMargin ?? resolved.snapshot.availableBalance,
            marginLevel: resolved.snapshot.marginLevel,
            withdrawableAmount: resolved.snapshot.availableBalance ?? resolved.snapshot.freeMargin,
            marginReserved: resolved.snapshot.reservedMargin ?? resolved.snapshot.usedMargin,
            connectionStatus: 'connected',
          });
          if (synced.account) currentAccount = synced.account;
        }
      } else {
        syncError = resolved.error;
      }
    }

    const link = externalUserId ? await store.getTradeDerivCfdLinkByExternalUserId(externalUserId) : undefined;
    const resolvedMetat5Ref = currentAccount.metat5AccountRef || link?.metat5AccountRef || null;
    const resolvedEnv: 'real' | 'demo' = link?.accountEnv || accountEnv;
    const withdrawable = Math.max(
      0,
      Number((currentAccount.withdrawableAmount ?? currentAccount.freeMargin ?? 0).toFixed(2))
    );

    const endpoints: Array<{
      id: string;
      kind: 'wallet' | 'cfd';
      label: string;
      accountRef: string | null;
      accountNumber: string | null;
      currency: string;
      availableBalance: number | null;
      accountEnv: 'real' | 'demo';
      serverName: string | null;
    }> = [];

    if (externalUserId && currentAccount.adapterType === 'trade_deriv_cfd') {
      endpoints.push({
        id: resolveWalletEndpointId(externalUserId, resolvedEnv),
        kind: 'wallet',
        label: `DERIV SVG LLC Wallet (${resolvedEnv.toUpperCase()})`,
        accountRef: walletAccountRef,
        accountNumber: walletAccountRef,
        currency: currentAccount.currency,
        availableBalance: walletBalance,
        accountEnv: resolvedEnv,
        serverName: 'DERIV SVG LLC',
      });
    }

    for (const acc of userAccounts) {
      if (acc.adapterType !== 'trade_deriv_cfd') continue;
      const env: 'real' | 'demo' = acc.actualAccountType === 'demo' ? 'demo' : 'real';
      // Strictly isolate Real vs Demo accounts
      if (env !== resolvedEnv) continue;
      const isActive = acc.id === currentAccount.id;
      const a = isActive ? currentAccount : acc;
      endpoints.push({
        id: a.id,
        kind: 'cfd',
        label: `METAT5 CFD #${a.accountNumber}`,
        accountRef: a.metat5AccountRef ?? (isActive ? resolvedMetat5Ref : null),
        accountNumber: a.accountNumber,
        currency: a.currency,
        availableBalance: Math.max(0, Number((a.withdrawableAmount ?? a.freeMargin ?? 0).toFixed(2))),
        accountEnv: env,
        serverName: a.serverName,
      });
    }

    const missingRefs: string[] = [];
    if (!externalUserId) missingRefs.push('customer_ref');
    if (!resolvedMetat5Ref) missingRefs.push('metat5_account_ref');

    const [adminSettings, transfers] = await Promise.all([
      store.getAdminSettings(),
      store.listWalletTransfersByUser(userId, 50),
    ]);

    const syncStatus: 'synced' | 'needs_ref_sync' | 'sync_error' | 'not_configured' =
      !tradeDerivClient.isConfigured()
        ? 'not_configured'
        : !resolvedMetat5Ref
          ? 'needs_ref_sync'
          : syncError
            ? 'sync_error'
            : 'synced';

    res.json({
      configured: tradeDerivClient.isConfigured(),
      brokerName: 'DERIV SVG LLC',
      accountEnv: resolvedEnv,
      customerRef: externalUserId,
      metat5AccountRef: resolvedMetat5Ref,
      walletAccountRef,
      walletBalance,
      withdrawableBalance: syncStatus === 'needs_ref_sync' && !currentAccount.walletSyncedAt ? null : withdrawable,
      syncError,
      syncStatus,
      walletSyncedAt: currentAccount.walletSyncedAt ?? null,
      missingRefs,
      account: store.sanitizeAccountForUser(currentAccount, adminSettings.accountClassificationVisibility),
      endpoints,
      transfers,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load transfer context.' });
  }
});

tradingRouter.post(
  '/transfers',
  requireAuth,
  validateBody(submitTransferSchema),
  async (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.sub;
    const body = req.body as z.infer<typeof submitTransferSchema>;
    const headerIdem = String(req.headers['idempotency-key'] || req.headers['x-idempotency-key'] || '').trim();
    const idempotencyKey = (body.idempotencyKey || headerIdem).trim();

    if (idempotencyKey.length < 8) {
      res.status(400).json({
        error: 'A unique Idempotency-Key (minimum 8 characters) is required to prevent duplicate transfers.',
      });
      return;
    }

    if (body.sourceAccountId === body.destinationAccountId) {
      res.status(400).json({ error: 'Source and destination accounts must be different.' });
      return;
    }

    if (!tradeDerivClient.isConfigured()) {
      res.status(503).json({
        error: 'DERIV SVG LLC transfer API is not configured. No balances were modified.',
      });
      return;
    }

    const lockKey = `${userId}:${idempotencyKey}`;
    if (inFlightTransfers.has(lockKey)) {
      res.status(409).json({
        error: 'A transfer with this idempotency key is already being processed.',
      });
      return;
    }

    inFlightTransfers.add(lockKey);
    try {
      // Idempotent short-circuit if this exact transfer already completed/recorded for this user
      const existingTransfers = await store.listWalletTransfersByUser(userId, 200);
      const existingTx = existingTransfers.find((t) => t.idempotencyKey === idempotencyKey);
      if (existingTx) {
        const freshAcc = await store.getAccountById(existingTx.accountId);
        const adminSettings = await store.getAdminSettings();
        res.status(existingTx.status === 'completed' ? 200 : 409).json({
          ok: existingTx.status === 'completed',
          duplicate: true,
          transfer: existingTx,
          account: freshAcc
            ? store.sanitizeAccountForUser(freshAcc, adminSettings.accountClassificationVisibility)
            : null,
          message:
            existingTx.status === 'completed'
              ? 'Transfer already confirmed.'
              : existingTx.reason || 'Previous transfer attempt was rejected.',
        });
        return;
      }

      const userAccounts = await store.listAccountsByUser(userId);
      const sourceIsWallet = body.sourceAccountId.startsWith('wallet:');
      const destIsWallet = body.destinationAccountId.startsWith('wallet:');

      if (sourceIsWallet === destIsWallet) {
        res.status(400).json({
          error: 'Select one DERIV SVG LLC Wallet and one METAT5 CFD account for transfer.',
        });
        return;
      }

      const direction: 'allocation_in' | 'withdrawal_out' = sourceIsWallet
        ? 'allocation_in'
        : 'withdrawal_out';
      const cfdAccountIdParam = sourceIsWallet ? body.destinationAccountId : body.sourceAccountId;
      const walletEndpointId = sourceIsWallet ? body.sourceAccountId : body.destinationAccountId;
      const walletParts = walletEndpointId.split(':');
      const walletEnv = walletParts[1] === 'demo' ? 'demo' : walletParts[1] === 'real' ? 'real' : null;
      const walletUserId = walletParts.slice(2).join(':');

      const cfdAccount = userAccounts.find((a) => a.id === cfdAccountIdParam);
      if (!cfdAccount || cfdAccount.adapterType !== 'trade_deriv_cfd') {
        res.status(404).json({ error: 'Selected METAT5 CFD account not found.' });
        return;
      }

      const externalUserId = cfdAccount.tradeDerivUserId;
      if (!externalUserId) {
        res.status(422).json({
          error: 'Missing authenticated customer reference (tradeDerivUserId). Please sign in again.',
        });
        return;
      }

      const cfdEnv: 'real' | 'demo' = cfdAccount.actualAccountType === 'demo' ? 'demo' : 'real';
      if (walletEnv && walletEnv !== cfdEnv) {
        res.status(403).json({
          error: 'Cross-environment transfer blocked: Real and Demo accounts are strictly isolated.',
        });
        return;
      }
      if (walletUserId && walletUserId !== externalUserId) {
        res.status(403).json({ error: 'Wallet ownership mismatch. Transfer rejected.' });
        return;
      }

      const cleanCurrency = body.currency.trim().toUpperCase();
      if (cfdAccount.currency.toUpperCase() !== cleanCurrency) {
        res.status(400).json({
          error: `Currency mismatch: account is ${cfdAccount.currency}, requested transfer is ${cleanCurrency}.`,
        });
        return;
      }

      const cleanAmount = Number(body.amount.toFixed(2));
      if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
        res.status(400).json({ error: 'Transfer amount must be greater than zero.' });
        return;
      }

      // 1) Resolve persistent account references through TRADE DERIV sync API before submission
      const link = await store.getTradeDerivCfdLinkByExternalUserId(externalUserId);
      const refRes = await tradeDerivClient.resolveAuthoritativeAccountRefs({
        externalUserId,
        metat5AccountRef: cfdAccount.metat5AccountRef || link?.metat5AccountRef || null,
        cfdAccountId: cfdAccount.cfdAccountId || link?.cfdAccountId || null,
        accountNumber: cfdAccount.accountNumber,
      });

      if (!refRes.ok) {
        res.status(refRes.status >= 400 && refRes.status < 600 ? refRes.status : 422).json({
          error: refRes.error,
        });
        return;
      }

      // Persist newly resolved authoritative refs before calling transfer endpoint
      await store.syncTradeDerivAccountSnapshot({
        userId,
        accountId: cfdAccount.id,
        externalUserId,
        metat5AccountRef: refRes.metat5AccountRef,
        cfdAccountId: refRes.cfdAccountId ?? null,
        accountNumber: refRes.accountNumber ?? null,
        fullName: refRes.snapshot?.fullName ?? null,
        serverName: refRes.snapshot?.serverName ?? null,
        serverRegion: refRes.snapshot?.serverRegion ?? null,
        marginMode: refRes.snapshot?.marginMode ?? null,
        accountEnv: refRes.snapshot?.accountEnv ?? cfdEnv,
        currency: refRes.snapshot?.currency ?? cfdAccount.currency,
      });

      // Validate source balance when known from authoritative broker snapshot
      if (direction === 'allocation_in' && typeof refRes.snapshot?.walletBalance === 'number') {
        if (cleanAmount > refRes.snapshot.walletBalance + 1e-6) {
          res.status(400).json({
            error: `Insufficient wallet balance: available ${refRes.snapshot.walletBalance.toFixed(2)} ${cleanCurrency}.`,
          });
          return;
        }
      }
      if (direction === 'withdrawal_out') {
        const availableCfd = Math.max(
          0,
          Number(
            (
              refRes.snapshot?.availableBalance ??
              refRes.snapshot?.freeMargin ??
              cfdAccount.withdrawableAmount ??
              cfdAccount.freeMargin
            ).toFixed(2)
          )
        );
        if (cleanAmount > availableCfd + 1e-6) {
          res.status(400).json({
            error: `Insufficient withdrawable CFD balance: available ${availableCfd.toFixed(2)} ${cleanCurrency}.`,
          });
          return;
        }
      }

      const resolvedWalletRef = refRes.walletAccountRef || `wallet:${cfdEnv}:${externalUserId}`;
      const sourceAccountRef = direction === 'allocation_in' ? resolvedWalletRef : refRes.metat5AccountRef;
      const destinationAccountRef = direction === 'allocation_in' ? refRes.metat5AccountRef : resolvedWalletRef;

      // 2) Submit to authoritative broker TRADE DERIV (never mutate local balance beforehand)
      const remoteTx = await tradeDerivClient.executeAuthoritativeTransfer({
        externalUserId,
        customerRef: refRes.customerRef,
        direction,
        amount: cleanAmount,
        currency: cleanCurrency,
        idempotencyKey,
        metat5AccountRef: refRes.metat5AccountRef,
        sourceAccountRef,
        destinationAccountRef,
        cfdAccountId: refRes.cfdAccountId,
        accountNumber: refRes.accountNumber,
        accountEnv: cfdEnv,
        notes: body.notes,
      });

      if (!remoteTx.ok) {
        const status = remoteTx.status >= 400 && remoteTx.status < 600 ? remoteTx.status : 502;
        res.status(status).json({
          ok: false,
          error: remoteTx.error || 'DERIV SVG LLC rejected the transfer request.',
        });
        return;
      }

      const remoteData = remoteTx.data as Record<string, any>;
      const remoteTransferId =
        typeof remoteData?.transfer?.id === 'string'
          ? remoteData.transfer.id
          : typeof remoteData?.transferId === 'string'
            ? remoteData.transferId
            : typeof remoteData?.id === 'string'
              ? remoteData.id
              : null;

      // 3) ONLY after TRADE DERIV confirms HTTP 2xx: record confirmed transfer locally & refresh balance
      let transferRecord = null;
      if (direction === 'allocation_in') {
        const alloc = await store.applyCfdAllocation({
          externalUserId,
          idempotencyKey,
          externalTransferId: remoteTransferId,
          metat5AccountRef: refRes.metat5AccountRef,
          sourceAccountRef,
          destinationAccountRef,
          amount: cleanAmount,
          currency: cleanCurrency,
          notes: body.notes,
          metadata: { source: 'metat5_ui', confirmedBy: 'trade_deriv' },
        });
        transferRecord = alloc.transfer;
      } else {
        const wdr = await store.applyCfdWithdrawal({
          externalUserId,
          idempotencyKey,
          externalTransferId: remoteTransferId,
          metat5AccountRef: refRes.metat5AccountRef,
          sourceAccountRef,
          destinationAccountRef,
          amount: cleanAmount,
          currency: cleanCurrency,
          notes: body.notes,
          metadata: { source: 'metat5_ui', confirmedBy: 'trade_deriv' },
        });
        transferRecord = wdr.transfer;
      }

      // Refresh authoritative balances post-transfer
      const refreshedRemote = await tradeDerivClient.fetchAuthoritativeCfdAccount(
        externalUserId,
        refRes.metat5AccountRef
      );
      let finalAccount = (await store.getAccountById(cfdAccount.id)) ?? cfdAccount;
      let walletBalance: number | null = null;
      if (refreshedRemote.ok) {
        walletBalance =
          typeof refreshedRemote.snapshot.walletBalance === 'number'
            ? refreshedRemote.snapshot.walletBalance
            : null;
        const synced = await store.syncTradeDerivAccountSnapshot({
          userId,
          accountId: cfdAccount.id,
          externalUserId,
          metat5AccountRef: refreshedRemote.snapshot.metat5AccountRef ?? refRes.metat5AccountRef,
          cfdAccountId: refreshedRemote.snapshot.cfdAccountId ?? refRes.cfdAccountId ?? null,
          accountNumber: refreshedRemote.snapshot.accountNumber ?? refRes.accountNumber ?? null,
          fullName: refreshedRemote.snapshot.fullName ?? null,
          serverName: refreshedRemote.snapshot.serverName ?? null,
          serverRegion: refreshedRemote.snapshot.serverRegion ?? null,
          marginMode: refreshedRemote.snapshot.marginMode ?? null,
          accountEnv: refreshedRemote.snapshot.accountEnv ?? cfdEnv,
          currency: refreshedRemote.snapshot.currency,
          leverage: refreshedRemote.snapshot.leverage,
          balance: refreshedRemote.snapshot.allocatedBalance,
          equity: refreshedRemote.snapshot.equity,
          margin: refreshedRemote.snapshot.usedMargin ?? refreshedRemote.snapshot.reservedMargin,
          freeMargin:
            refreshedRemote.snapshot.freeMargin ?? refreshedRemote.snapshot.availableBalance,
          marginLevel: refreshedRemote.snapshot.marginLevel,
          withdrawableAmount:
            refreshedRemote.snapshot.availableBalance ?? refreshedRemote.snapshot.freeMargin,
          marginReserved:
            refreshedRemote.snapshot.reservedMargin ?? refreshedRemote.snapshot.usedMargin,
          connectionStatus: 'connected',
        });
        if (synced.account) finalAccount = synced.account;
      }

      await store.createJournalLog({
        userId,
        accountId: finalAccount.id,
        source: 'Wallet',
        level: 'info',
        message: `Confirmed ${direction === 'allocation_in' ? 'Wallet → CFD' : 'CFD → Wallet'} transfer of ${cleanAmount.toFixed(2)} ${cleanCurrency} (ref: ${remoteTransferId ?? idempotencyKey})`,
      });
      await store.createNotification({
        userId,
        title: 'Transfer Confirmed',
        body: `${direction === 'allocation_in' ? 'Moved to CFD' : 'Moved to Wallet'}: ${cleanAmount.toFixed(2)} ${cleanCurrency}`,
        category: 'system',
      });
      wsHub.sendToUser(userId, { type: 'trade:update', accountId: finalAccount.id });

      const adminSettings = await store.getAdminSettings();
      const transfers = await store.listWalletTransfersByUser(userId, 50);

      res.status(200).json({
        ok: true,
        direction,
        transfer: transferRecord,
        walletBalance,
        account: store.sanitizeAccountForUser(
          finalAccount,
          adminSettings.accountClassificationVisibility
        ),
        transfers,
        message: `Transfer of ${cleanAmount.toFixed(2)} ${cleanCurrency} confirmed by DERIV SVG LLC.`,
      });
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || 'Transfer failed without modifying balances.',
      });
    } finally {
      inFlightTransfers.delete(lockKey);
    }
  }
);

