import { Router, type Response } from 'express';
import { z } from 'zod';
import { tradeDerivCfdAdapter } from '../brokers/tradeDerivCfdAdapter.ts';
import { store } from '../services/store.ts';
import {
  getTradeDerivS2SConfig,
  requireTradeDerivS2S,
  tradeDerivClient,
  validateMetat5AccountRef,
} from '../services/tradeDerivClient.ts';
import { tradeDerivWsClient } from '../services/tradeDerivWsClient.ts';
import { wsHub } from '../ws/socketServer.ts';

export const tradeDerivRouter = Router();

const allocationSchema = z.object({
  externalUserId: z.string().min(1).max(128),
  idempotencyKey: z.string().min(8).max(160),
  externalTransferId: z.string().min(1).max(128).optional().nullable(),
  metat5AccountRef: z.string().min(1).max(160).optional(),
  metat5_account_ref: z.string().min(1).max(160).optional(),
  accountRef: z.string().min(1).max(160).optional(),
  sourceAccountRef: z.string().min(1).max(160).optional(),
  source_account_ref: z.string().min(1).max(160).optional(),
  destinationAccountRef: z.string().min(1).max(160).optional(),
  destination_account_ref: z.string().min(1).max(160).optional(),
  cfdAccountId: z.string().min(1).max(160).optional(),
  accountNumber: z.string().min(1).max(100).optional(),
  amount: z.number().positive().max(100_000_000),
  currency: z.string().min(3).max(8).default('USD'),
  email: z.string().email().max(255).optional(),
  fullName: z.string().min(1).max(120).optional(),
  leverage: z.number().int().min(1).max(2000).optional(),
  accountEnv: z.enum(['real', 'demo']).optional(),
  account_env: z.enum(['real', 'demo']).optional(),
  notes: z.string().max(400).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const withdrawalSchema = z.object({
  externalUserId: z.string().min(1).max(128),
  idempotencyKey: z.string().min(8).max(160),
  externalTransferId: z.string().min(1).max(128).optional().nullable(),
  metat5AccountRef: z.string().min(1).max(160).optional(),
  metat5_account_ref: z.string().min(1).max(160).optional(),
  accountRef: z.string().min(1).max(160).optional(),
  sourceAccountRef: z.string().min(1).max(160).optional(),
  source_account_ref: z.string().min(1).max(160).optional(),
  destinationAccountRef: z.string().min(1).max(160).optional(),
  destination_account_ref: z.string().min(1).max(160).optional(),
  amount: z.number().positive().max(100_000_000),
  currency: z.string().min(3).max(8).default('USD'),
  accountEnv: z.enum(['real', 'demo']).optional(),
  account_env: z.enum(['real', 'demo']).optional(),
  safeMarginLevelPct: z.number().min(100).max(1000).optional(),
  notes: z.string().max(400).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

// Public non-secret status metadata
tradeDerivRouter.get('/status', (_req, res: Response) => {
  const cfg = getTradeDerivS2SConfig();
  res.json({
    brokerAuthority: 'trade_deriv',
    officialDerivAccountAuthEnabled: false,
    officialDerivTradingEnabled: false,
    officialDerivBalanceAccessEnabled: false,
    autoGrantDefaultCapital: false,
    marketDataSource: 'deriv_public_ws_only',
    s2sInboundConfigured: cfg.secretConfigured,
    s2sOutboundConfigured: cfg.configured,
    hmacConfigured: cfg.hmacSecretConfigured,
    serviceKeyId: cfg.keyId,
    directBrokerLoginConfigured: cfg.directLoginConfigured,
    authLoginPath: cfg.authLoginPath,
    streamTokenPath: cfg.streamTokenPath,
    hmacHeaderSpec: {
      headers: ['X-MetaT5-Key-Id', 'X-MetaT5-Timestamp', 'X-MetaT5-Nonce', 'X-MetaT5-Signature'],
      idempotencyHeader: 'Idempotency-Key',
      canonicalString: '${METHOD}\\n${EXACT_PATH_WITH_QUERY}\\n${timestamp}\\n${nonce}\\n${sha256Hex(rawBody)}',
      signatureFormat: 'v1=<lowercase-hex-hmac-sha256>',
      noncePattern: '^[A-Za-z0-9_-]{16,128}$',
      maxClockSkewSeconds: 300,
    },
    wsAuthProtocol: 'stream_jwt_first_frame',
    wsStreamJwtSpec: {
      issuer: 'trade-deriv-broker',
      audience: 'metat5-stream',
      scope: 'metat5_stream',
      ttlSeconds: 300,
      firstFrame: { type: 'auth', token: '<short-lived-stream-token>', sinceSeq: 0 },
    },
    eventsPathConfigured: Boolean(cfg.eventsPath),
    executionMode: cfg.executionMode,
    tradeDerivWs: tradeDerivWsClient.getStatus(),
    circuitBreaker: tradeDerivClient.getCircuitState(),
    endpoints: {
      ssoRedeem: '/api/auth/sso/redeem',
      ssoHandoff: '/api/auth/sso/handoff',
      ssoExchange: '/api/auth/sso/exchange',
      allocations: '/api/trade-deriv/allocations',
      withdrawals: '/api/trade-deriv/withdrawals',
      accountSummary: '/api/trade-deriv/accounts/:externalUserId',
      reconciliation: '/api/trade-deriv/reconciliation/:externalUserId',
    },
    canonicalTradeDerivPaths: cfg.paths,
  });
});

// HMAC-authenticated S2S endpoint: Credit CFD allocation from TRADE DERIV wallet
tradeDerivRouter.post('/allocations', requireTradeDerivS2S, async (req, res: Response) => {
  const parsed = allocationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid CFD allocation payload.', details: parsed.error.flatten() });
    return;
  }

  try {
    const body = parsed.data;
    // Look up existing linked user/account first; do not fabricate funds for unknown users unless email provided
    let link = await store.getTradeDerivCfdLinkByExternalUserId(body.externalUserId);
    if (!link) {
      let user =
        (await store.getUserByExternalIdentity('trade_deriv', body.externalUserId)) ??
        (await store.getUserByExternalIdentity('trade_deriv_oidc', body.externalUserId));
      if (!user && body.email) {
        user = await store.getUserByEmail(body.email);
      }
      if (!user) {
        res.status(404).json({
          error: `No METAT5 user linked to DERIV SVG LLC identity ${body.externalUserId}. Complete SSO login first.`,
        });
        return;
      }
      const ensured = await store.ensureTradeDerivCfdAccountForUser({
        userId: user.id,
        externalUserId: body.externalUserId,
        displayName: body.fullName || user.fullName,
        currency: body.currency,
        leverage: body.leverage,
        metat5AccountRef: body.metat5AccountRef ?? body.metat5_account_ref ?? body.accountRef,
        cfdAccountId: body.cfdAccountId,
        accountNumber: body.accountNumber,
      });
      link = ensured.link;
    }

    const requestedEnv = body.accountEnv ?? body.account_env;
    if (requestedEnv && link.accountEnv && requestedEnv !== link.accountEnv) {
      res.status(403).json({
        error: `Cross-environment allocation blocked: account is ${link.accountEnv}, request is ${requestedEnv}.`,
      });
      return;
    }

    const metat5RefCandidate =
      body.metat5AccountRef ?? body.metat5_account_ref ?? body.accountRef ?? link.metat5AccountRef ?? null;
    const refCheck = validateMetat5AccountRef(metat5RefCandidate, {
      externalUserId: body.externalUserId,
    });
    if (!refCheck.ok) {
      res.status(422).json({
        error: `Invalid or missing metat5_account_ref for CFD allocation (${refCheck.reason}). Sync the account reference first.`,
      });
      return;
    }
    const metat5Ref = refCheck.value;

    const result = await store.applyCfdAllocation({
      externalUserId: body.externalUserId,
      idempotencyKey: body.idempotencyKey,
      externalTransferId: body.externalTransferId ?? null,
      metat5AccountRef: metat5Ref,
      sourceAccountRef: body.sourceAccountRef ?? body.source_account_ref ?? null,
      destinationAccountRef: body.destinationAccountRef ?? body.destination_account_ref ?? metat5Ref,
      amount: body.amount,
      currency: body.currency,
      notes: body.notes,
      metadata: body.metadata,
    });

    const refreshed = await tradeDerivCfdAdapter.recalculateAccount(result.account);
    if (!result.duplicate) {
      await store.createJournalLog({
        userId: refreshed.userId,
        accountId: refreshed.id,
        source: 'Wallet',
        level: 'info',
        message: `DERIV SVG LLC CFD allocation credited: +${body.amount.toFixed(2)} ${body.currency.toUpperCase()} (balance: ${refreshed.balance.toFixed(2)} ${refreshed.currency})`,
      });
      wsHub.sendToUser(refreshed.userId, { type: 'trade:update', accountId: refreshed.id });
    }

    res.status(result.duplicate ? 200 : 201).json({
      ok: true,
      duplicate: result.duplicate,
      transfer: result.transfer,
      account: {
        id: refreshed.id,
        accountNumber: refreshed.accountNumber,
        metat5AccountRef: refreshed.metat5AccountRef ?? metat5Ref,
        currency: refreshed.currency,
        balance: refreshed.balance,
        equity: refreshed.equity,
        margin: refreshed.margin,
        freeMargin: refreshed.freeMargin,
        withdrawableAmount: refreshed.withdrawableAmount ?? refreshed.freeMargin,
      },
      ledgerEntryId: result.ledgerEntry?.id ?? null,
    });
  } catch (err: any) {
    const msg = err?.message || 'Failed to apply CFD allocation.';
    res.status(msg.includes('metat5_account_ref') ? 422 : 400).json({ error: msg });
  }
});

// HMAC-authenticated S2S endpoint: Debit CFD withdrawal respecting open positions & margin rules
tradeDerivRouter.post('/withdrawals', requireTradeDerivS2S, async (req, res: Response) => {
  const parsed = withdrawalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid CFD withdrawal payload.', details: parsed.error.flatten() });
    return;
  }

  try {
    const body = parsed.data;
    const link = await store.getTradeDerivCfdLinkByExternalUserId(body.externalUserId);
    if (!link) {
      res.status(404).json({ error: `No METAT5 CFD account linked to ${body.externalUserId}.` });
      return;
    }

    // Refresh equity/margin against live public quotes BEFORE evaluating withdrawal eligibility
    const currentAcc = await store.getAccountById(link.accountId);
    if (!currentAcc) {
      res.status(404).json({ error: 'Linked CFD trading account not found.' });
      return;
    }
    await tradeDerivCfdAdapter.recalculateAccount(currentAcc);

    const requestedEnv = body.accountEnv ?? body.account_env;
    if (requestedEnv && link.accountEnv && requestedEnv !== link.accountEnv) {
      res.status(403).json({
        error: `Cross-environment withdrawal blocked: account is ${link.accountEnv}, request is ${requestedEnv}.`,
      });
      return;
    }

    const metat5RefCandidate =
      body.metat5AccountRef ?? body.metat5_account_ref ?? body.accountRef ?? link.metat5AccountRef ?? currentAcc.metat5AccountRef ?? null;
    const refCheck = validateMetat5AccountRef(metat5RefCandidate, {
      externalUserId: body.externalUserId,
    });
    if (!refCheck.ok) {
      res.status(422).json({
        error: `Invalid or missing metat5_account_ref for CFD withdrawal (${refCheck.reason}). Sync the account reference first.`,
      });
      return;
    }
    const metat5Ref = refCheck.value;

    const result = await store.applyCfdWithdrawal({
      externalUserId: body.externalUserId,
      idempotencyKey: body.idempotencyKey,
      externalTransferId: body.externalTransferId ?? null,
      metat5AccountRef: metat5Ref,
      sourceAccountRef: body.sourceAccountRef ?? body.source_account_ref ?? metat5Ref,
      destinationAccountRef: body.destinationAccountRef ?? body.destination_account_ref ?? null,
      amount: body.amount,
      currency: body.currency,
      safeMarginLevelPct: body.safeMarginLevelPct,
      notes: body.notes,
      metadata: body.metadata,
    });

    if (!result.allowed) {
      res.status(409).json({
        ok: false,
        allowed: false,
        duplicate: result.duplicate,
        reason: result.reason,
        withdrawableAmount: result.withdrawableAmount,
        transfer: result.transfer,
      });
      return;
    }

    if (!result.duplicate) {
      await store.createJournalLog({
        userId: result.account.userId,
        accountId: result.account.id,
        source: 'Wallet',
        level: 'info',
        message: `DERIV SVG LLC CFD withdrawal debited: -${body.amount.toFixed(2)} ${body.currency.toUpperCase()} (balance: ${result.account.balance.toFixed(2)} ${result.account.currency})`,
      });
      wsHub.sendToUser(result.account.userId, { type: 'trade:update', accountId: result.account.id });
    }

    res.status(result.duplicate ? 200 : 201).json({
      ok: true,
      allowed: true,
      duplicate: result.duplicate,
      transfer: result.transfer,
      account: {
        id: result.account.id,
        accountNumber: result.account.accountNumber,
        currency: result.account.currency,
        balance: result.account.balance,
        equity: result.account.equity,
        margin: result.account.margin,
        freeMargin: result.account.freeMargin,
        marginLevel: result.account.marginLevel,
        withdrawableAmount: result.withdrawableAmount,
      },
      ledgerEntryId: result.ledgerEntry?.id ?? null,
    });
  } catch (err: any) {
    const msg = err?.message || 'Failed to process CFD withdrawal.';
    res.status(msg.includes('metat5_account_ref') ? 422 : 400).json({ error: msg });
  }
});

// HMAC-authenticated S2S endpoint: Real-time account & withdrawable balance snapshot
tradeDerivRouter.get('/accounts/:externalUserId', requireTradeDerivS2S, async (req, res: Response) => {
  try {
    const extId = req.params.externalUserId.trim();
    const link = await store.getTradeDerivCfdLinkByExternalUserId(extId);
    if (!link) {
      res.status(404).json({ error: `No METAT5 CFD account linked to ${extId}.` });
      return;
    }
    const rawAcc = await store.getAccountById(link.accountId);
    if (!rawAcc) {
      res.status(404).json({ error: 'Linked CFD trading account not found.' });
      return;
    }
    const acc = await tradeDerivCfdAdapter.recalculateAccount(rawAcc);
    const [positions, orders] = await Promise.all([
      store.listPositionsByAccount(acc.id),
      store.listOrdersByAccount(acc.id),
    ]);
    const validRef = acc.metat5AccountRef || link.metat5AccountRef || null;
    res.json({
      externalUserId: extId,
      accountId: acc.id,
      accountName: acc.accountName,
      accountNumber: acc.accountNumber,
      metat5AccountRef: validRef,
      cfdAccountId: acc.cfdAccountId ?? link.cfdAccountId ?? null,
      brokerName: 'DERIV SVG LLC',
      serverName: acc.serverName,
      serverRegion: acc.serverRegion ?? link.serverRegion ?? null,
      accountEnv: link.accountEnv ?? (acc.actualAccountType === 'demo' ? 'demo' : 'real'),
      currency: acc.currency,
      leverage: acc.leverage,
      balance: acc.balance,
      equity: acc.equity,
      margin: acc.margin,
      freeMargin: acc.freeMargin,
      marginLevel: acc.marginLevel,
      withdrawableAmount: acc.withdrawableAmount ?? acc.freeMargin,
      floatingPnl: Number((acc.equity - acc.balance - acc.credit).toFixed(2)),
      openPositionsCount: positions.length,
      pendingOrdersCount: orders.filter((o) => o.status === 'pending').length,
      walletSyncedAt: acc.walletSyncedAt ?? null,
      syncStatus: validRef ? (acc.walletSyncedAt ? 'synced' : 'pending_sync') : 'needs_ref_sync',
      reconciliationStatus: link.reconciliationStatus,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to read CFD account snapshot.' });
  }
});

// HMAC-authenticated S2S endpoint: Transactional reconciliation & ledger checksum
tradeDerivRouter.get('/reconciliation/:externalUserId', requireTradeDerivS2S, async (req, res: Response) => {
  try {
    const extId = req.params.externalUserId.trim();
    let authoritativeBalance: number | null = null;
    if (tradeDerivClient.isConfigured()) {
      const remote = await tradeDerivClient.fetchAuthoritativeCfdAccount(extId);
      if (remote.ok) authoritativeBalance = remote.snapshot.allocatedBalance;
    }
    const run = await store.computeAccountReconciliation({
      externalUserId: extId,
      authoritativeBalance,
    });
    res.json({
      reconciliation: run,
      tradeDerivOutboundConfigured: tradeDerivClient.isConfigured(),
    });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || 'Reconciliation failed.' });
  }
});
