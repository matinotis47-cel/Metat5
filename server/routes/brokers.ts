import { Router } from 'express';
import { z } from 'zod';
import { calculatePositionProfitUsd } from '../brokers/adapter.ts';
import { getBrokerAdapter, syncBrokerAccountSnapshot } from '../brokers/registry.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { validateBody } from '../middleware/validate.ts';
import { encryptCredentials, generateTicketNumber } from '../services/crypto.ts';
import { marketData } from '../services/marketData.ts';
import { AccountOwnershipMismatchError, store } from '../services/store.ts';
import { tradeDerivClient } from '../services/tradeDerivClient.ts';

export const brokersRouter = Router();

const connectAccountSchema = z.object({
  brokerId: z.string().min(1).optional(),
  serverId: z.string().min(1).optional(),
  customBrokerName: z.string().min(2).max(120).optional(),
  customServerName: z.string().min(2).max(120).optional(),
  connectionMode: z.enum(['trade_deriv_cfd', 'metaapi', 'oanda', 'alpaca', 'paper_clearing']),
  platform: z.enum(['mt4', 'mt5']).optional(),
  metaapiCloudType: z.enum(['cloud-g1', 'cloud-g2']).nullable().optional(),
  accountNumber: z.string().min(2).max(64).optional(),
  accountName: z.string().min(1).max(120).optional(),
  password: z.string().max(128).optional(),
  apiKey: z.string().max(512).optional(),
  apiSecret: z.string().max(512).optional(),
  leverage: z.number().int().min(1).max(2000).optional(),
  initialDeposit: z.number().min(100).max(10000000).optional(),
  currency: z.string().min(3).max(6).optional(),
  provisioningProfileId: z.string().trim().min(6).max(120).optional(),
});

brokersRouter.get('/', requireAuth, async (_req, res) => {
  const brokers = (await store.listBrokers()).filter((b) => b.isActive);
  const servers = (await store.listServers()).filter((s) => s.isActive);
  const adminSettings = await store.getAdminSettings();

  const grouped = brokers.map((b) => ({
    ...b,
    metaapiConfigured: Boolean(process.env.METAAPI_TOKEN?.trim()),
    servers: servers
      .filter((s) => s.brokerId === b.id)
      .map((s) => ({
        id: s.id,
        brokerId: s.brokerId,
        serverName: s.serverName,
        displayName: s.displayName,
        platform: s.platform ?? 'mt5',
        region: s.region,
        latencyMs: s.latencyMs,
        // Only reveal server demo/real classification if admin enabled it
        classification:
          adminSettings.accountClassificationVisibility === 'show_actual'
            ? s.classification
            : null,
      })),
  }));

  res.json({ brokers: grouped });
});

brokersRouter.get('/accounts', requireAuth, async (req: AuthenticatedRequest, res) => {
  const accounts = await store.listAccountsByUser(req.auth!.sub);
  const adminSettings = await store.getAdminSettings();
  res.json({
    accounts: accounts.map((a) =>
      store.sanitizeAccountForUser(a, adminSettings.accountClassificationVisibility)
    ),
    accountClassificationVisibility: adminSettings.accountClassificationVisibility,
  });
});

brokersRouter.post(
  '/accounts/connect',
  requireAuth,
  validateBody(connectAccountSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as z.infer<typeof connectAccountSchema>;
      const userId = req.auth!.sub;
      const adminSettings = await store.getAdminSettings();

      const userAccounts = await store.listAccountsByUser(userId);

      const customServer = body.customServerName?.trim();
      if (!customServer && (!body.brokerId || !body.serverId || body.brokerId === '__custom__' || body.serverId === '__custom__')) {
        res.status(400).json({ error: 'Select a broker server or enter a custom server name.' });
        return;
      }

      let broker;
      let server;
      try {
        const resolved = await store.resolveOrCreateBrokerServer({
          brokerId: body.brokerId,
          serverId: body.serverId,
          customBrokerName: body.customBrokerName,
          customServerName: customServer,
          platform: body.platform,
          adapterType: body.connectionMode,
        });
        broker = resolved.broker;
        server = resolved.server;
      } catch (err: any) {
        res.status(404).json({ error: err?.message || 'Selected broker or server not found.' });
        return;
      }

      // Hard safety boundaries:
      //  - TRADE-DERIV-CFD / trade_deriv MUST ONLY use trade_deriv_cfd
      //  - METAT5-Deriv-Virtual / deriv_paper_virtual MUST ONLY use paper_clearing
      const effectiveConnectionMode =
        broker.code === 'trade_deriv' || server.serverName === 'TRADE-DERIV-CFD'
          ? 'trade_deriv_cfd'
          : broker.code === 'deriv_paper_virtual' || server.serverName === 'METAT5-Deriv-Virtual'
            ? 'paper_clearing'
            : body.connectionMode;

      const adapter = getBrokerAdapter(effectiveConnectionMode);
      const resolvedPlatform = body.platform ?? server.platform ?? 'mt5';
      const initialAccountNumber =
        body.accountNumber?.trim() ||
        (effectiveConnectionMode === 'oanda' ? 'auto' : String(generateTicketNumber()).slice(0, 8));
      const initialAccountName = body.accountName?.trim() || `${broker.name} (${initialAccountNumber})`;
      const actualAccountType =
        effectiveConnectionMode === 'paper_clearing' ? 'demo' : server.classification;

      const connResult = await adapter.connectAccount({
        userId,
        brokerId: broker.id,
        brokerName: broker.name,
        brokerCompany: broker.company,
        serverId: server.id,
        serverName: server.serverName,
        actualAccountType,
        platform: resolvedPlatform,
        metaapiCloudType: body.metaapiCloudType ?? null,
        provisioningProfileId: body.provisioningProfileId,
        accountNumber: initialAccountNumber,
        accountName: initialAccountName,
        password: body.password,
        apiKey: body.apiKey,
        apiSecret: body.apiSecret,
        leverage: body.leverage ?? 100,
        initialDeposit: body.initialDeposit ?? 10000,
        currency: body.currency ?? 'USD',
      });

      const accountNumber = connResult.accountNumber || initialAccountNumber;
      const accountName = body.accountName?.trim() || `${broker.name} (${accountNumber})`;

      if (connResult.externalAccountRef) {
        const globalRefOwner = await store.findAccountByExternalAccountRef(connResult.externalAccountRef);
        if (globalRefOwner && globalRefOwner.userId !== userId) {
          res.status(403).json({
            error: 'This external account reference is already linked to a different user.',
            code: 'ACCOUNT_OWNERSHIP_MISMATCH',
          });
          return;
        }
        const globalMetat5Owner = await store.findAccountByMetat5Ref(connResult.externalAccountRef);
        if (globalMetat5Owner && globalMetat5Owner.userId !== userId) {
          res.status(403).json({
            error: 'This account reference is already linked to a different user.',
            code: 'ACCOUNT_OWNERSHIP_MISMATCH',
          });
          return;
        }
      }

      const existingLocal = userAccounts.find(
        (a) =>
          (connResult.externalAccountRef && a.externalAccountRef === connResult.externalAccountRef) ||
          (a.accountNumber === accountNumber &&
            a.serverId === server.id &&
            a.adapterType === effectiveConnectionMode)
      );

      if (!existingLocal && userAccounts.length >= adminSettings.maxAccountsPerUser) {
        res.status(400).json({
          error: `Maximum of ${adminSettings.maxAccountsPerUser} connected accounts reached.`,
        });
        return;
      }

      const encryptedCredentials =
        body.password || body.apiKey || body.apiSecret
          ? encryptCredentials({
              password: body.password,
              apiKey: body.apiKey,
              apiSecret: body.apiSecret,
              accountId: accountNumber,
            })
          : existingLocal?.encryptedCredentials ?? null;

      let account;
      if (existingLocal) {
        account =
          (await store.updateAccount(existingLocal.id, {
            accountName,
            actualAccountType,
            platform: resolvedPlatform,
            metaapiCloudType: connResult.metaapiCloudType ?? body.metaapiCloudType ?? null,
            currency: connResult.currency,
            leverage: connResult.leverage,
            balance: connResult.connectionStatus === 'connected' ? connResult.balance : existingLocal.balance,
            equity: connResult.connectionStatus === 'connected' ? connResult.equity : existingLocal.equity,
            margin: connResult.connectionStatus === 'connected' ? connResult.margin : existingLocal.margin,
            freeMargin: connResult.connectionStatus === 'connected' ? connResult.freeMargin : existingLocal.freeMargin,
            connectionStatus: connResult.connectionStatus,
            externalAccountRef: connResult.externalAccountRef,
            encryptedCredentials,
            isActive: true,
          })) ?? existingLocal;
        await store.selectAccount(userId, account.id);
      } else {
        account = await store.createAccount({
          userId,
          brokerId: broker.id,
          brokerName: broker.name,
          serverId: server.id,
          serverName: server.serverName,
          adapterType: effectiveConnectionMode,
          accountNumber,
          accountName,
          actualAccountType,
          platform: resolvedPlatform,
          metaapiCloudType: connResult.metaapiCloudType ?? body.metaapiCloudType ?? null,
          executionEngine: 'NONE',
          currency: connResult.currency,
          leverage: connResult.leverage,
          balance: connResult.balance,
          credit: 0,
          equity: connResult.equity,
          margin: connResult.margin,
          freeMargin: connResult.freeMargin,
          marginLevel: 0,
          connectionStatus: connResult.connectionStatus,
          externalAccountRef: connResult.externalAccountRef,
          encryptedCredentials,
          isActive: true,
          isSelected: true,
        });
        if (effectiveConnectionMode === 'paper_clearing') {
          await store.recordInitialPaperCapital(account);
        }
      }

      await store.createJournalLog({
        userId,
        accountId: account.id,
        source: 'Network',
        level: 'info',
        message: `${connResult.message} — Account #${account.accountNumber} (${account.currency}, 1:${account.leverage})`,
      });
      await store.createNotification({
        userId,
        title:
          account.connectionStatus === 'connecting'
            ? 'Broker Terminal Provisioned'
            : 'Trading Account Connected',
        body: `${account.brokerName} #${account.accountNumber} (${account.serverName}) — ${account.connectionStatus}.`,
        category: 'account',
      });

      res.status(201).json({
        account: store.sanitizeAccountForUser(account, adminSettings.accountClassificationVisibility),
        message: connResult.message,
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to connect trading account.' });
    }
  }
);

const createVirtualAccountSchema = z.object({
  initialCapital: z.number().min(100).max(10_000_000).optional(),
  accountName: z.string().min(1).max(120).optional(),
  leverage: z.number().int().min(1).max(2000).optional(),
  createNew: z.boolean().optional(),
});

brokersRouter.post(
  '/accounts/virtual',
  requireAuth,
  validateBody(createVirtualAccountSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = (req.body || {}) as z.infer<typeof createVirtualAccountSchema>;
      const userId = req.auth!.sub;
      const user = await store.getUserById(userId);
      const adminSettings = await store.getAdminSettings();
      const paperConfig = await store.getPaperTradingConfig();
      const requestedCapital = body.initialCapital ?? paperConfig.defaultVirtualCapital;

      let account;
      if (!body.createNew) {
        account = await store.ensureVirtualPaperAccountForUser(
          userId,
          user?.fullName || 'Trader',
          requestedCapital
        );
      } else {
        const userAccounts = await store.listAccountsByUser(userId);
        if (userAccounts.length >= adminSettings.maxAccountsPerUser) {
          res.status(400).json({
            error: `Maximum of ${adminSettings.maxAccountsPerUser} connected accounts reached.`,
          });
          return;
        }
        const { broker, server } = await store.ensureDerivPaperBrokerServer();
        const accountNumber = `90${String(generateTicketNumber()).slice(0, 6)}`;
        account = await store.createAccount({
          userId,
          brokerId: broker.id,
          brokerName: broker.name,
          serverId: server.id,
          serverName: server.serverName,
          adapterType: 'paper_clearing',
          platform: 'mt5',
          metaapiCloudType: null,
          executionEngine: 'NONE',
          accountNumber,
          accountName:
            body.accountName?.trim() ||
            `${user?.fullName || 'Trader'} Virtual ($${requestedCapital.toLocaleString('en-US')})`,
          actualAccountType: 'demo',
          currency: 'USD',
          leverage: body.leverage ?? 100,
          balance: requestedCapital,
          credit: 0,
          equity: requestedCapital,
          margin: 0,
          freeMargin: requestedCapital,
          marginLevel: 0,
          connectionStatus: 'connected',
          externalAccountRef: null,
          encryptedCredentials: null,
          isVirtualPaper: true,
          initialCapital: requestedCapital,
          resetCount: 0,
          isActive: true,
          isSelected: true,
        });
        await store.recordInitialPaperCapital(account);
      }

      await store.selectAccount(userId, account.id);
      res.status(201).json({
        account: store.sanitizeAccountForUser(account, adminSettings.accountClassificationVisibility),
        defaultVirtualCapital: paperConfig.defaultVirtualCapital,
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to provision virtual paper account.' });
    }
  }
);

const resetVirtualAccountSchema = z.object({
  initialCapital: z.number().min(100).max(10_000_000).optional(),
});

brokersRouter.post(
  '/accounts/:id/reset',
  requireAuth,
  validateBody(resetVirtualAccountSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const account = await store.getAccountById(req.params.id);
      if (!account || account.userId !== req.auth!.sub) {
        res.status(404).json({ error: 'Trading account not found' });
        return;
      }
      if (account.adapterType === 'trade_deriv_cfd') {
        res.status(403).json({
          error:
            'Authoritative DERIV SVG LLC CFD accounts cannot be reset to demo funds. Funds are managed exclusively via DERIV SVG LLC allocations and withdrawals.',
        });
        return;
      }
      if (account.adapterType !== 'paper_clearing') {
        res.status(400).json({ error: 'Only internal virtual paper accounts can be reset.' });
        return;
      }

      const body = (req.body || {}) as z.infer<typeof resetVirtualAccountSchema>;
      const paperConfig = await store.getPaperTradingConfig();
      const targetCapital =
        body.initialCapital ?? account.initialCapital ?? paperConfig.defaultVirtualCapital;

      const resetResult = await store.resetVirtualPaperAccountAtomic({
        accountId: account.id,
        userId: req.auth!.sub,
        targetCapital,
        closePositionInfo: (pos) => {
          const quote = marketData.getQuote(pos.symbol);
          const closePrice =
            pos.side === 'buy' ? quote?.bid ?? pos.currentPrice : quote?.ask ?? pos.currentPrice;
          const realizedProfit = calculatePositionProfitUsd(
            pos.symbol,
            pos.side,
            pos.volume,
            pos.openPrice,
            closePrice
          );
          return {
            closePrice,
            realizedProfit,
            dealTicket: generateTicketNumber(),
          };
        },
      });
      const updated = resetResult.account;

      await store.createJournalLog({
        userId: req.auth!.sub,
        accountId: account.id,
        source: 'Accounts',
        level: 'info',
        message: `Reset virtual paper account #${account.accountNumber} to $${targetCapital.toFixed(2)} (reset #${updated.resetCount}; closed ${resetResult.closedPositionsCount} positions, cancelled ${resetResult.cancelledOrdersCount} pending orders, logged ${resetResult.ledgerEntriesCreated} ledger entries)`,
      });

      const adminSettings = await store.getAdminSettings();
      res.json({
        account: store.sanitizeAccountForUser(updated, adminSettings.accountClassificationVisibility),
        closedPositionsCount: resetResult.closedPositionsCount,
        cancelledOrdersCount: resetResult.cancelledOrdersCount,
        ledgerEntriesCreated: resetResult.ledgerEntriesCreated,
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to reset virtual account.' });
    }
  }
);

brokersRouter.post('/accounts/:id/sync', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const account = await store.getAccountById(req.params.id);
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
    const owner = await store.getUserById(req.auth!.sub);
    if (
      account.tradeDerivUserId &&
      owner?.externalUserId &&
      account.tradeDerivUserId !== owner.externalUserId
    ) {
      res.status(403).json({
        error: 'Account identity does not match the authenticated DERIV SVG LLC user.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
      return;
    }
    const resolvedExtUserId =
      account.tradeDerivUserId ?? owner?.externalUserId ?? null;
    let hydratedAccountsCount = 0;

    const isDemoCfd =
      account.adapterType === 'trade_deriv_cfd' &&
      (account.actualAccountType === 'demo' || /demo/i.test(account.serverName || ''));

    if (account.adapterType === 'trade_deriv_cfd' && isDemoCfd && !account.metat5AccountRef) {
      const adminSettings = await store.getAdminSettings();
      const balanceSource = store.deriveBalanceSource(account);
      res.json({
        account: store.sanitizeAccountForUser(account, adminSettings.accountClassificationVisibility),
        connectionStatus: account.connectionStatus,
        positionsCount: 0,
        ordersCount: 0,
        syncedAt: new Date().toISOString(),
        hydratedAccountsCount: 0,
        syncStatus: 'not_provisioned',
        demoProvisioned: false,
        message: 'Demo CFD account is not yet provisioned on DERIV SVG LLC.',
        syncDiagnostics: {
          accountId: account.id,
          accountNumber: account.accountNumber,
          accountRef: null,
          cfdAccountId: account.cfdAccountId ?? null,
          serverName: account.serverName,
          serverRegion: account.serverRegion ?? null,
          balanceSource,
          balance: account.balance,
          currency: account.currency,
          lastSyncedAt: account.lastSyncedAt ?? null,
          walletSyncedAt: account.walletSyncedAt ?? null,
          isPlaceholderAccountNumber: /^TD\d+$/i.test(account.accountNumber),
          syncStatus: 'not_provisioned',
          demoProvisioned: false,
        },
      });
      return;
    }

    if (account.adapterType === 'trade_deriv_cfd' && resolvedExtUserId) {
      if (!tradeDerivClient.isConfigured()) {
        if (process.env.NODE_ENV === 'production' || process.env.TRADE_DERIV_EXECUTION_MODE?.trim().toLowerCase() !== 'local_internal') {
          res.status(503).json({
            error: 'DERIV SVG LLC integration is not configured (TRADE_DERIV_API_BASE_URL and TRADE_DERIV_S2S_SECRET required).',
          });
          return;
        }
      } else {
        const remoteMulti = await tradeDerivClient.fetchAuthoritativeCfdAccounts(
          resolvedExtUserId,
          account.metat5AccountRef ?? account.cfdAccountId ?? account.accountNumber
        );
        if (!remoteMulti.ok) {
          if (isDemoCfd && (remoteMulti.status === 404 || /not\s*found/i.test(remoteMulti.error || ''))) {
            const adminSettings = await store.getAdminSettings();
            const balanceSource = store.deriveBalanceSource(account);
            res.json({
              account: store.sanitizeAccountForUser(account, adminSettings.accountClassificationVisibility),
              connectionStatus: account.connectionStatus,
              positionsCount: 0,
              ordersCount: 0,
              syncedAt: new Date().toISOString(),
              hydratedAccountsCount: 0,
              syncStatus: 'not_provisioned',
              demoProvisioned: false,
              message: 'Demo CFD account is not yet provisioned on DERIV SVG LLC.',
              syncDiagnostics: {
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
                isPlaceholderAccountNumber: /^TD\d+$/i.test(account.accountNumber),
                syncStatus: 'not_provisioned',
                demoProvisioned: false,
              },
            });
            return;
          }
          if (account.connectionStatus === 'connecting') {
            await store.updateAccount(account.id, { connectionStatus: 'error' });
          }
          const status = remoteMulti.status >= 400 && remoteMulti.status < 600 ? remoteMulti.status : 502;
          res.status(status).json({
            error: `DERIV SVG LLC account sync failed: ${remoteMulti.error}`,
            connectionStatus: account.connectionStatus === 'connecting' ? 'error' : account.connectionStatus,
            syncStatus: 'error',
            syncError: remoteMulti.error,
          });
          return;
        }
        const syncedMulti = await store.syncTradeDerivAccountsForUser({
          userId: req.auth!.sub,
          externalUserId: resolvedExtUserId,
          displayName: owner?.fullName ?? account.accountName,
          snapshots: remoteMulti.accounts,
          preferredAccountRef: account.metat5AccountRef ?? account.cfdAccountId ?? undefined,
          reconciliationStatus: 'reconciled',
        });
        hydratedAccountsCount = syncedMulti.accounts.length;
        await store.computeAccountReconciliation({
          externalUserId: resolvedExtUserId,
          authoritativeBalance: remoteMulti.primary.allocatedBalance,
        });
      }
    }
    const fresh = (await store.getAccountById(account.id)) ?? account;
    const syncRes = await syncBrokerAccountSnapshot(fresh);
    const adminSettings = await store.getAdminSettings();
    const balanceSource = store.deriveBalanceSource(syncRes.account);
    await store.createJournalLog({
      userId: req.auth!.sub,
      accountId: account.id,
      source: 'Network',
      level: 'info',
      message: `Synchronized #${syncRes.account.accountNumber} (${syncRes.account.adapterType}, ${balanceSource}): ${syncRes.account.balance.toFixed(2)} ${syncRes.account.currency}, ${syncRes.positionsCount} positions, ${syncRes.ordersCount} pending orders`,
    });
    res.json({
      account: store.sanitizeAccountForUser(
        syncRes.account,
        adminSettings.accountClassificationVisibility
      ),
      connectionStatus: syncRes.account.connectionStatus,
      positionsCount: syncRes.positionsCount,
      ordersCount: syncRes.ordersCount,
      syncedAt: syncRes.syncedAt,
      hydratedAccountsCount,
      syncDiagnostics: {
        accountId: syncRes.account.id,
        accountNumber: syncRes.account.accountNumber,
        accountRef: syncRes.account.metat5AccountRef ?? null,
        cfdAccountId: syncRes.account.cfdAccountId ?? null,
        serverName: syncRes.account.serverName,
        serverRegion: syncRes.account.serverRegion ?? null,
        balanceSource,
        balance: syncRes.account.balance,
        currency: syncRes.account.currency,
        lastSyncedAt: syncRes.account.lastSyncedAt ?? syncRes.syncedAt,
        walletSyncedAt: syncRes.account.walletSyncedAt ?? null,
        isPlaceholderAccountNumber: /^TD\d+$/i.test(syncRes.account.accountNumber),
      },
    });
  } catch (err: any) {
    if (err instanceof AccountOwnershipMismatchError || err?.code === 'ACCOUNT_OWNERSHIP_MISMATCH') {
      res.status(403).json({
        error: err?.message || 'Account ownership mismatch.',
        code: 'ACCOUNT_OWNERSHIP_MISMATCH',
      });
      return;
    }
    res.status(400).json({ error: err?.message || 'Failed to synchronize trading account.' });
  }
});

brokersRouter.post('/accounts/:id/select', requireAuth, async (req: AuthenticatedRequest, res) => {
  const account = await store.getAccountById(req.params.id);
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
  const selected = await store.selectAccount(req.auth!.sub, account.id);
  const adminSettings = await store.getAdminSettings();
  await store.createJournalLog({
    userId: req.auth!.sub,
    accountId: account.id,
    source: 'Accounts',
    level: 'info',
    message: `Switched active terminal account to #${account.accountNumber} (${account.serverName})`,
  });
  res.json({
    account: selected
      ? store.sanitizeAccountForUser(selected, adminSettings.accountClassificationVisibility)
      : null,
  });
});

brokersRouter.delete('/accounts/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const account = await store.getAccountById(req.params.id);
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
  await store.deleteAccount(account.id);
  const remaining = await store.listAccountsByUser(req.auth!.sub);
  if (remaining.length > 0 && !remaining.some((a) => a.isSelected)) {
    await store.selectAccount(req.auth!.sub, remaining[0].id);
  }
  res.json({ ok: true });
});
