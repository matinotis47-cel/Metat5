import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { store } from '../server/services/store.ts';
import { generateId, hashPassword, signToken } from '../server/services/crypto.ts';
import {
  getTradeDerivS2SConfig,
  tradeDerivClient,
  validateMetat5AccountRef,
} from '../server/services/tradeDerivClient.ts';
import { tradingRouter } from '../server/routes/trading.ts';
import { tradeDerivRouter } from '../server/routes/tradeDeriv.ts';
import { tradeDerivWsClient } from '../server/services/tradeDerivWsClient.ts';
import {
  REQUIRED_METAT5_SCHEMA,
  evaluateSchemaColumns,
  runDatabaseMigrations,
  verifyMetat5SchemaCompatibility,
} from '../db/bootstrap.ts';

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function buildHmacHeaders(params: {
  secret: string;
  keyId: string;
  method: string;
  pathWithQuery: string;
  rawBody: string;
  idempotencyKey?: string;
}) {
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = `testnonce_${crypto.randomBytes(16).toString('hex')}`;
  const canonical = `${params.method.toUpperCase()}\n${params.pathWithQuery}\n${ts}\n${nonce}\n${sha256Hex(params.rawBody)}`;
  const sig = crypto.createHmac('sha256', params.secret).update(canonical).digest('hex');
  return {
    'Content-Type': 'application/json',
    'X-MetaT5-Key-Id': params.keyId,
    'X-MetaT5-Timestamp': ts,
    'X-MetaT5-Nonce': nonce,
    'X-MetaT5-Signature': `v1=${sig}`,
    ...(params.idempotencyKey ? { 'Idempotency-Key': params.idempotencyKey } : {}),
  };
}

async function createAuthedTrader(label: string) {
  const email = `integ_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@example.test`;
  const user = await store.createUser({
    email,
    fullName: `Trader ${label}`,
    passwordHash: hashPassword('StrongPass!234'),
    roleName: 'trader',
    status: 'active',
    authProvider: 'trade_deriv_oidc',
    externalUserId: `td_user_${label}_${generateId().slice(0, 8)}`,
    externalEmail: email,
    ssoLinkedAt: new Date().toISOString(),
  });
  const jti = generateId();
  await store.createSession({
    userId: user.id,
    tokenJti: jti,
    isAdminSession: false,
    ipAddress: '127.0.0.1',
    userAgent: 'metat5-integration-test',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const token = signToken(
    { sub: user.id, email: user.email, role: user.roleName, jti, isAdmin: false },
    3600
  );
  return { user, token, jti };
}

describe('METAT5 <-> TRADE DERIV (DERIV SVG LLC) Integration Suite', () => {
  const HMAC_SECRET = 'test_s2s_hmac_secret_32bytes_minimum_value_0123456789';
  const KEY_ID = 'metat5-test-key';

  const HTTPS_BROKER_ORIGIN = 'https://app.dqianalyser.site';
  const originalFetch = globalThis.fetch;
  let appServer: http.Server;
  let appUrl = '';

  const brokerState: {
    snapshots: Map<string, Record<string, any>>;
    receivedTransfers: Array<{ path: string; body: any; headers: Headers }>;
    nextTransferStatus: number;
    nextTransferError: string;
    omitMetat5RefInSnapshot: boolean;
  } = {
    snapshots: new Map(),
    receivedTransfers: [],
    nextTransferStatus: 200,
    nextTransferError: '',
    omitMetat5RefInSnapshot: false,
  };

  const savedEnv: Record<string, string | undefined> = {};

  before(async () => {
    savedEnv.TRADEDERIV_BASE_URL = process.env.TRADEDERIV_BASE_URL;
    savedEnv.METAT5_HMAC_SECRET = process.env.METAT5_HMAC_SECRET;
    savedEnv.METAT5_SERVICE_KEY_ID = process.env.METAT5_SERVICE_KEY_ID;
    savedEnv.TRADE_DERIV_S2S_SECRET = process.env.TRADE_DERIV_S2S_SECRET;
    savedEnv.TRADE_DERIV_API_BASE_URL = process.env.TRADE_DERIV_API_BASE_URL;

    process.env.TRADEDERIV_BASE_URL = HTTPS_BROKER_ORIGIN;
    process.env.TRADE_DERIV_API_BASE_URL = HTTPS_BROKER_ORIGIN;
    process.env.METAT5_HMAC_SECRET = HMAC_SECRET;
    process.env.TRADE_DERIV_S2S_SECRET = HMAC_SECRET;
    process.env.METAT5_SERVICE_KEY_ID = KEY_ID;
    tradeDerivClient.resetCircuitBreaker();

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(`${HTTPS_BROKER_ORIGIN}/`)) {
        return originalFetch(input, init);
      }

      const url = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      const headers = new Headers(init?.headers);

      // GET /api/integrations/metat5/accounts/by-user/:externalUserId
      const byUserMatch = url.pathname.match(/^\/api\/integrations\/metat5\/accounts\/by-user\/([^/]+)$/);
      if (method === 'GET' && byUserMatch) {
        const extId = decodeURIComponent(byUserMatch[1]);
        const snap = brokerState.snapshots.get(extId);
        if (!snap) {
          return new Response(JSON.stringify({ error: 'Account not found on TRADE DERIV' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const copy = { ...snap };
        if (brokerState.omitMetat5RefInSnapshot) {
          delete copy.accountRef;
          delete copy.metat5AccountRef;
          delete copy.metat5_account_ref;
        }
        return new Response(JSON.stringify({ ok: true, account: copy }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // GET /api/integrations/metat5/accounts/:accountRef/snapshot
      const snapMatch = url.pathname.match(/^\/api\/integrations\/metat5\/accounts\/([^/]+)\/snapshot$/);
      if (method === 'GET' && snapMatch) {
        const ref = decodeURIComponent(snapMatch[1]);
        const found = [...brokerState.snapshots.values()].find(
          (s) => s.metat5AccountRef === ref || s.accountRef === ref
        );
        if (!found) {
          return new Response(JSON.stringify({ error: 'Snapshot not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true, snapshot: found }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // POST /api/integrations/metat5/allocations or /withdrawals
      if (
        method === 'POST' &&
        (url.pathname === '/api/integrations/metat5/allocations' ||
          url.pathname === '/api/integrations/metat5/withdrawals')
      ) {
        const body = rawBody ? JSON.parse(rawBody) : {};
        brokerState.receivedTransfers.push({ path: url.pathname, body, headers });

        if (!body.metat5_account_ref && !body.metat5AccountRef) {
          return new Response(
            JSON.stringify({
              error: 'null value in column "metat5_account_ref" of relation "cfd_transfers"',
            }),
            { status: 422, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (brokerState.nextTransferStatus >= 400) {
          return new Response(
            JSON.stringify({ error: brokerState.nextTransferError || 'Upstream rejection' }),
            { status: brokerState.nextTransferStatus, headers: { 'Content-Type': 'application/json' } }
          );
        }

        const extId = String(body.externalUserId);
        const snap = brokerState.snapshots.get(extId);
        const amt = Number(body.amount);
        if (snap) {
          if (url.pathname.endsWith('/allocations')) {
            snap.walletBalance = Number((Number(snap.walletBalance) - amt).toFixed(2));
            snap.allocatedBalance = Number((Number(snap.allocatedBalance) + amt).toFixed(2));
            snap.availableBalance = snap.allocatedBalance;
            snap.freeMargin = snap.allocatedBalance;
            snap.equity = snap.allocatedBalance;
          } else {
            snap.allocatedBalance = Number((Number(snap.allocatedBalance) - amt).toFixed(2));
            snap.walletBalance = Number((Number(snap.walletBalance) + amt).toFixed(2));
            snap.availableBalance = snap.allocatedBalance;
            snap.freeMargin = snap.allocatedBalance;
            snap.equity = snap.allocatedBalance;
          }
        }
        return new Response(
          JSON.stringify({
            ok: true,
            transfer: {
              id: `td_tx_${crypto.randomBytes(6).toString('hex')}`,
              status: 'completed',
              metat5_account_ref: body.metat5_account_ref,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const app = express();
    app.use(
      express.json({
        verify: (req: any, _res, buf) => {
          req.rawBody = buf.toString('utf8');
        },
      })
    );
    app.use('/api/trading', tradingRouter);
    app.use('/api/trade-deriv', tradeDerivRouter);

    appServer = http.createServer(app);
    await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
    const aAddr = appServer.address() as { port: number };
    appUrl = `http://127.0.0.1:${aAddr.port}`;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await new Promise<void>((resolve) => appServer.close(() => resolve()));
  });

  it('rejects transfers fail-closed (422) when required metat5_account_ref is missing', async () => {
    const { user, token } = await createAuthedTrader('missing_ref');
    const extId = user.externalUserId!;
    const { account } = await store.ensureTradeDerivCfdAccountForUser({
      userId: user.id,
      externalUserId: extId,
      displayName: user.fullName,
      currency: 'USD',
    });

    brokerState.snapshots.set(extId, {
      externalUserId: extId,
      customerRef: extId,
      accountNumber: '62599901',
      currency: 'USD',
      allocatedBalance: 100,
      walletBalance: 250,
      serverName: 'DerivSVG-Server',
      serverRegion: 'Singapore',
    });
    brokerState.omitMetat5RefInSnapshot = true;

    const directFail = await tradeDerivClient.executeAuthoritativeTransfer({
      externalUserId: extId,
      direction: 'allocation_in',
      amount: 25,
      currency: 'USD',
      idempotencyKey: `idem_missing_${generateId().slice(0, 10)}`,
      sourceAccountRef: `wallet:real:${extId}`,
      destinationAccountRef: '',
      metat5AccountRef: '',
    });
    assert.equal(directFail.ok, false);
    assert.equal(directFail.status, 422);

    const res = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `idem_http_miss_${generateId().slice(0, 10)}`,
      },
      body: JSON.stringify({
        direction: 'allocation_in',
        sourceAccountId: `wallet:real:${extId}`,
        destinationAccountId: account.id,
        amount: 25,
        currency: 'USD',
      }),
    });
    brokerState.omitMetat5RefInSnapshot = false;
    assert.equal(res.status, 422);
    const body = (await res.json()) as any;
    assert.match(String(body.error), /metat5_account_ref/i);
  });

  it('persists metat5_account_ref across account re-fetch, executes Wallet -> CFD and CFD -> Wallet transfers, enforces idempotency and duplicate protection', async () => {
    brokerState.receivedTransfers.length = 0;
    const { user, token } = await createAuthedTrader('full_flow');
    const extId = user.externalUserId!;
    const metat5Ref = `mt5_ref_${generateId().slice(0, 8)}`;
    const walletRef = `wal_ref_${generateId().slice(0, 8)}`;

    const { account } = await store.ensureTradeDerivCfdAccountForUser({
      userId: user.id,
      externalUserId: extId,
      displayName: 'DANIEL TEST TRADER',
      currency: 'USD',
    });

    brokerState.snapshots.set(extId, {
      externalUserId: extId,
      customerRef: extId,
      metat5AccountRef: metat5Ref,
      accountRef: metat5Ref,
      cfdAccountId: `cfd_${generateId().slice(0, 8)}`,
      accountNumber: '62593243',
      walletAccountRef: walletRef,
      walletBalance: 500,
      allocatedBalance: 100,
      availableBalance: 100,
      freeMargin: 100,
      equity: 100,
      currency: 'USD',
      fullName: 'DANIEL TEST TRADER',
      serverName: 'DerivSVG-Server',
      serverRegion: 'Singapore',
      marginMode: 'Hedge',
      accountEnv: 'real',
    });

    // 1) Context endpoint resolves and persists missing metat5AccountRef
    const ctxRes = await fetch(`${appUrl}/api/trading/transfers/context?accountId=${account.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(ctxRes.status, 200);
    const ctxData = (await ctxRes.json()) as any;
    assert.equal(ctxData.brokerName, 'DERIV SVG LLC');
    assert.equal(ctxData.metat5AccountRef, metat5Ref);
    assert.equal(ctxData.walletBalance, 500);
    assert.equal(ctxData.missingRefs.length, 0);

    // Reload from store to prove persistence across reloads / re-logins
    const reloaded = await store.getAccountById(account.id);
    assert.equal(reloaded?.metat5AccountRef, metat5Ref);
    assert.equal(reloaded?.brokerName, 'DERIV SVG LLC');
    assert.equal(reloaded?.serverRegion, 'Singapore');
    assert.equal(reloaded?.accountNumber, '62593243');

    // 2) Wallet -> CFD transfer (200 USD)
    const allocIdem = `idem_alloc_${generateId().slice(0, 12)}`;
    const allocRes = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': allocIdem,
      },
      body: JSON.stringify({
        direction: 'allocation_in',
        sourceAccountId: `wallet:real:${extId}`,
        destinationAccountId: account.id,
        amount: 200,
        currency: 'USD',
      }),
    });
    assert.equal(allocRes.status, 200);
    const allocBody = (await allocRes.json()) as any;
    assert.equal(allocBody.ok, true);
    assert.equal(allocBody.account.balance, 300);
    assert.equal(allocBody.walletBalance, 300);

    // Assert exact wire payload sent to TRADE DERIV
    const sentAlloc = brokerState.receivedTransfers[0];
    assert.equal(sentAlloc.path, '/api/integrations/metat5/allocations');
    assert.equal(sentAlloc.body.metat5_account_ref, metat5Ref);
    assert.equal(sentAlloc.body.source_account_ref, walletRef);
    assert.equal(sentAlloc.body.destination_account_ref, metat5Ref);
    assert.equal(sentAlloc.body.customer_ref, extId);
    assert.equal(sentAlloc.body.idempotencyKey, allocIdem);

    // 3) Duplicate idempotent retry must NOT double-credit or call upstream twice
    const dupRes = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': allocIdem,
      },
      body: JSON.stringify({
        direction: 'allocation_in',
        sourceAccountId: `wallet:real:${extId}`,
        destinationAccountId: account.id,
        amount: 200,
        currency: 'USD',
      }),
    });
    assert.equal(dupRes.status, 200);
    const dupBody = (await dupRes.json()) as any;
    assert.equal(dupBody.duplicate, true);
    assert.equal(brokerState.receivedTransfers.length, 1);

    // 4) CFD -> Wallet transfer (75 USD)
    const wdrIdem = `idem_wdr_${generateId().slice(0, 12)}`;
    const wdrRes = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': wdrIdem,
      },
      body: JSON.stringify({
        direction: 'withdrawal_out',
        sourceAccountId: account.id,
        destinationAccountId: `wallet:real:${extId}`,
        amount: 75,
        currency: 'USD',
      }),
    });
    assert.equal(wdrRes.status, 200);
    const wdrBody = (await wdrRes.json()) as any;
    assert.equal(wdrBody.ok, true);
    assert.equal(wdrBody.account.balance, 225);
    assert.equal(wdrBody.walletBalance, 375);
    assert.equal(wdrBody.transfers.length, 2);

    const sentWdr = brokerState.receivedTransfers[1];
    assert.equal(sentWdr.path, '/api/integrations/metat5/withdrawals');
    assert.equal(sentWdr.body.metat5_account_ref, metat5Ref);
    assert.equal(sentWdr.body.source_account_ref, metat5Ref);
    assert.equal(sentWdr.body.destination_account_ref, walletRef);
  });

  it('rejects failed upstream API responses without mutating local balance and blocks invalid/cross-env transfers', async () => {
    const { user, token } = await createAuthedTrader('validation');
    const extId = user.externalUserId!;
    const metat5Ref = `mt5_val_${generateId().slice(0, 8)}`;

    const { account } = await store.ensureTradeDerivCfdAccountForUser({
      userId: user.id,
      externalUserId: extId,
      displayName: user.fullName,
      currency: 'USD',
      metat5AccountRef: metat5Ref,
      initialBalance: 100,
    });
    brokerState.snapshots.set(extId, {
      externalUserId: extId,
      customerRef: extId,
      metat5AccountRef: metat5Ref,
      accountNumber: '62593244',
      walletAccountRef: `wal_${extId}`,
      walletBalance: 200,
      allocatedBalance: 100,
      availableBalance: 100,
      freeMargin: 100,
      currency: 'USD',
      accountEnv: 'real',
    });

    // Cross-environment Real <-> Demo transfer must be blocked (403)
    const crossRes = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `idem_cross_${generateId().slice(0, 10)}`,
      },
      body: JSON.stringify({
        sourceAccountId: `wallet:demo:${extId}`,
        destinationAccountId: account.id,
        amount: 10,
        currency: 'USD',
      }),
    });
    assert.equal(crossRes.status, 403);

    // Same source and destination must be rejected (400)
    const sameRes = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `idem_same_${generateId().slice(0, 10)}`,
      },
      body: JSON.stringify({
        sourceAccountId: account.id,
        destinationAccountId: account.id,
        amount: 10,
        currency: 'USD',
      }),
    });
    assert.equal(sameRes.status, 400);

    // Currency mismatch must be rejected (400)
    const curRes = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `idem_cur_${generateId().slice(0, 10)}`,
      },
      body: JSON.stringify({
        sourceAccountId: `wallet:real:${extId}`,
        destinationAccountId: account.id,
        amount: 10,
        currency: 'EUR',
      }),
    });
    assert.equal(curRes.status, 400);

    // Upstream 500 failure must NOT mutate local balance
    brokerState.nextTransferStatus = 500;
    brokerState.nextTransferError = 'Simulated TRADE DERIV failure';
    const failRes = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `idem_fail_${generateId().slice(0, 10)}`,
      },
      body: JSON.stringify({
        sourceAccountId: `wallet:real:${extId}`,
        destinationAccountId: account.id,
        amount: 50,
        currency: 'USD',
      }),
    });
    brokerState.nextTransferStatus = 200;
    brokerState.nextTransferError = '';
    assert.equal(failRes.status, 500);
    const unchanged = await store.getAccountById(account.id);
    assert.equal(unchanged?.balance, 100);
  });

  it('validates inbound S2S allocations require metat5_account_ref and keeps user session active across WS disconnects', async () => {
    const { user, jti } = await createAuthedTrader('s2s_ws');
    const extId = user.externalUserId!;
    await store.ensureTradeDerivCfdAccountForUser({
      userId: user.id,
      externalUserId: extId,
      displayName: user.fullName,
      currency: 'USD',
    });

    // Inbound allocation without metat5_account_ref must fail closed (422)
    const rawMissing = JSON.stringify({
      externalUserId: extId,
      idempotencyKey: `s2s_miss_${generateId().slice(0, 10)}`,
      amount: 40,
      currency: 'USD',
    });
    const missRes = await fetch(`${appUrl}/api/trade-deriv/allocations`, {
      method: 'POST',
      headers: buildHmacHeaders({
        secret: HMAC_SECRET,
        keyId: KEY_ID,
        method: 'POST',
        pathWithQuery: '/api/trade-deriv/allocations',
        rawBody: rawMissing,
      }),
      body: rawMissing,
    });
    assert.equal(missRes.status, 422);

    // Stopping WS stream must NEVER revoke the authenticated user session
    tradeDerivWsClient.stopUserStream(extId);
    const session = await store.getSessionByJti(jti);
    assert.ok(session);
    assert.equal(session.revokedAt, null);
  });

  it('verifies AccountManagementScreen renders exact DERIV SVG LLC and real Access Server region without Transfer button or internal clues', () => {
    const filePath = path.resolve(process.cwd(), 'src/components/auth/AccountManagementScreen.tsx');
    const src = fs.readFileSync(filePath, 'utf8');
    assert.match(src, /DERIV SVG LLC/);
    assert.match(src, /Access Server - \$\{region\}, \$\{mode\}/);
    assert.doesNotMatch(src, /Access Server - \{activeAccount\.serverName\}, Hedge/);
    assert.doesNotMatch(src, /TransferModal/);
    assert.doesNotMatch(src, /trade_deriv_authoritative/);
    assert.doesNotMatch(src, /local_unsynced_zero/);
    assert.doesNotMatch(src, /Ref unbound/);
    assert.doesNotMatch(src, /Ref: \{/);
    assert.doesNotMatch(src, /TRADE-DERIV-CFD/);
  });

  it('audits all migrations (0001..0014) for strict ordering, no trading_accounts.adapter_type bug, no unsafe metat5_account_ref backfill, and append-only wallet_transfers safety', () => {
    const migrationsDir = path.resolve(process.cwd(), 'db/migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => Number.parseInt(a.split('_')[0], 10) - Number.parseInt(b.split('_')[0], 10));

    assert.ok(files.length >= 14, `Expected at least 14 migrations, found ${files.length}`);
    for (let i = 0; i < files.length; i++) {
      const prefix = Number.parseInt(files[i].split('_')[0], 10);
      assert.equal(prefix, i + 1, `Migration sequence gap/mismatch at ${files[i]}`);
    }

    const m14 = fs.readFileSync(
      path.join(migrationsDir, '0014_metat5_account_refs_and_profile_sync.sql'),
      'utf8'
    );
    const m14NoComments = m14
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');
    // Must never reference unqualified adapter_type on trading_accounts (only qualified bp.adapter_type)
    assert.doesNotMatch(m14NoComments, /UPDATE\s+trading_accounts[\s\S]*?WHERE[\s\S]*?(?<!\.)\badapter_type\s*=/i);
    assert.match(m14NoComments, /FROM\s+broker_providers\s+bp[\s\S]*?bp\.adapter_type\s*=\s*'trade_deriv_cfd'/i);
    // Must never copy external_account_ref or account_number into metat5_account_ref
    assert.doesNotMatch(m14NoComments, /SET\s+metat5_account_ref\s*=[\s\S]*?(external_account_ref|account_number)/i);
    assert.doesNotMatch(m14NoComments, /metat5_account_ref\s*=\s*CASE[\s\S]*?(external_account_ref|account_number)/i);
    // Must preserve append-only wallet_transfers (no UPDATE or DELETE statements)
    assert.doesNotMatch(m14NoComments, /^\s*(UPDATE|DELETE\s+FROM)\s+wallet_transfers\b/im);
    // Must scope pg_constraint existence checks with conrelid
    const constraintChecks = m14.match(/FROM\s+pg_constraint[\s\S]*?\)/gi) ?? [];
    assert.ok(constraintChecks.length >= 2, 'Expected conrelid-scoped checks for link & transfer constraints');
    for (const chk of constraintChecks) {
      assert.match(chk, /conrelid\s*=/i);
    }
    assert.match(m14, /chk_wallet_transfers_account_env/);
    assert.match(m14, /chk_td_cfd_links_account_env/);
    assert.match(m14, /DERIV SVG LLC/);
  });

  it('runs migration 0014 cleanly against both a legacy pre-0014 schema and an already-updated schema', async () => {
    const allTablesWithCols = () => {
      const rows: Array<{ table_name: string; column_name: string }> = [];
      for (const [table, cols] of Object.entries(REQUIRED_METAT5_SCHEMA)) {
        for (const col of cols) {
          rows.push({ table_name: table, column_name: col });
        }
      }
      return rows;
    };

    const migrationsDir = path.resolve(process.cwd(), 'db/migrations');
    const allFiles = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const pre0014 = allFiles.filter((f) => !f.startsWith('0014_'));

    // (a) Simulate legacy Neon database (0001..0013 applied, NO adapter_type on trading_accounts)
    const legacySchema = new Map<string, Set<string>>();
    for (const [table, cols] of Object.entries(REQUIRED_METAT5_SCHEMA)) {
      legacySchema.set(table, new Set(cols));
    }
    // Strip columns introduced by migration 0014
    for (const c of ['metat5_account_ref', 'cfd_account_id', 'server_region', 'margin_mode']) {
      legacySchema.get('trading_accounts')!.delete(c);
    }
    for (const c of ['metat5_account_ref', 'cfd_account_id', 'account_env', 'server_name', 'server_region']) {
      legacySchema.get('trade_deriv_cfd_links')!.delete(c);
    }
    for (const c of ['metat5_account_ref', 'source_account_ref', 'destination_account_ref', 'account_env']) {
      legacySchema.get('wallet_transfers')!.delete(c);
    }

    const legacyReport = evaluateSchemaColumns(legacySchema);
    assert.equal(legacyReport.ok, false);
    assert.ok(legacyReport.missingColumns.length >= 13);

    const appliedLegacy = new Set<string>(pre0014);
    const executedSqlLegacy: string[] = [];
    const mockLegacyPool = {
      connect: async () => ({
        query: async (sql: string, params?: unknown[]) => {
          const trimmed = sql.trim();
          executedSqlLegacy.push(trimmed);
          if (trimmed === 'SELECT filename FROM _schema_migrations') {
            return { rows: [...appliedLegacy].map((filename) => ({ filename })) };
          }
          if (trimmed.startsWith('INSERT INTO _schema_migrations')) {
            if (typeof params?.[0] === 'string') appliedLegacy.add(params[0]);
            return { rows: [] };
          }
          if (trimmed.includes('ALTER TABLE trading_accounts')) {
            // Simulate Postgres rejecting any unqualified adapter_type reference on trading_accounts
            if (/UPDATE\s+trading_accounts[\s\S]*?WHERE[\s\S]*?(?<!\.)\badapter_type\s*=/i.test(trimmed)) {
              throw new Error('column "adapter_type" does not exist');
            }
            for (const c of ['metat5_account_ref', 'cfd_account_id', 'server_region', 'margin_mode']) {
              legacySchema.get('trading_accounts')!.add(c);
            }
            for (const c of ['metat5_account_ref', 'cfd_account_id', 'account_env', 'server_name', 'server_region']) {
              legacySchema.get('trade_deriv_cfd_links')!.add(c);
            }
            for (const c of ['metat5_account_ref', 'source_account_ref', 'destination_account_ref', 'account_env']) {
              legacySchema.get('wallet_transfers')!.add(c);
            }
            return { rows: [] };
          }
          if (trimmed.includes('FROM information_schema.columns')) {
            const rows: Array<{ table_name: string; column_name: string }> = [];
            for (const [table_name, cols] of legacySchema.entries()) {
              for (const column_name of cols) rows.push({ table_name, column_name });
            }
            return { rows };
          }
          return { rows: [] };
        },
        release: () => {},
      }),
      query: async (sql: string) => {
        if (sql.includes('FROM information_schema.columns')) {
          return { rows: allTablesWithCols() };
        }
        return { rows: [] };
      },
    } as any;

    const legacyRes = await runDatabaseMigrations(mockLegacyPool);
    assert.equal(legacyRes.initialized, true);
    assert.deepEqual(legacyRes.applied, ['0014_metat5_account_refs_and_profile_sync.sql']);
    assert.ok(executedSqlLegacy.includes('BEGIN'));
    assert.ok(executedSqlLegacy.includes('COMMIT'));
    assert.ok(appliedLegacy.has('0014_metat5_account_refs_and_profile_sync.sql'));

    // (b) Simulate already-updated schema (all migrations applied) — idempotent no-op
    const updatedRes = await runDatabaseMigrations(mockLegacyPool);
    assert.equal(updatedRes.initialized, true);
    assert.deepEqual(updatedRes.applied, []);

    const verifyReport = await verifyMetat5SchemaCompatibility(mockLegacyPool);
    assert.equal(verifyReport.ok, true);
    assert.equal(verifyReport.missingTables.length, 0);
    assert.equal(verifyReport.missingColumns.length, 0);
  });

  it('prevents double-execution on concurrent duplicate transfer requests with the same Idempotency-Key', async () => {
    brokerState.receivedTransfers.length = 0;
    const { user, token } = await createAuthedTrader('concurrent_dup');
    const extId = user.externalUserId!;
    const metat5Ref = `mt5_conc_${generateId().slice(0, 8)}`;

    const { account } = await store.ensureTradeDerivCfdAccountForUser({
      userId: user.id,
      externalUserId: extId,
      displayName: user.fullName,
      currency: 'USD',
      metat5AccountRef: metat5Ref,
      initialBalance: 100,
    });
    brokerState.snapshots.set(extId, {
      externalUserId: extId,
      customerRef: extId,
      metat5AccountRef: metat5Ref,
      accountNumber: '62593288',
      walletAccountRef: `wal_${extId}`,
      walletBalance: 500,
      allocatedBalance: 100,
      availableBalance: 100,
      freeMargin: 100,
      currency: 'USD',
      accountEnv: 'real',
    });

    const sharedKey = `idem_conc_${generateId().slice(0, 12)}`;
    const payload = JSON.stringify({
      direction: 'allocation_in',
      sourceAccountId: `wallet:real:${extId}`,
      destinationAccountId: account.id,
      amount: 50,
      currency: 'USD',
    });
    const reqInit: RequestInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': sharedKey,
      },
      body: payload,
    };

    const [r1, r2] = await Promise.all([
      fetch(`${appUrl}/api/trading/transfers`, reqInit),
      fetch(`${appUrl}/api/trading/transfers`, reqInit),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.equal(statuses[0], 200);
    assert.ok(statuses[1] === 409 || statuses[1] === 200, `Unexpected duplicate status: ${statuses[1]}`);
    assert.equal(brokerState.receivedTransfers.length, 1, 'Upstream broker must only be called once');

    const finalAcc = await store.getAccountById(account.id);
    assert.equal(finalAcc?.balance, 150);
  });

  it('blocks unauthorized cross-user transfers and never substitutes externalUserId or TD# for metat5AccountRef', async () => {
    const userA = await createAuthedTrader('owner_a');
    const userB = await createAuthedTrader('attacker_b');

    const accA = await store.ensureTradeDerivCfdAccountForUser({
      userId: userA.user.id,
      externalUserId: userA.user.externalUserId!,
      displayName: userA.user.fullName,
      currency: 'USD',
      initialBalance: 250,
    });
    const accB = await store.ensureTradeDerivCfdAccountForUser({
      userId: userB.user.id,
      externalUserId: userB.user.externalUserId!,
      displayName: userB.user.fullName,
      currency: 'USD',
      metat5AccountRef: `mt5_b_${generateId().slice(0, 8)}`,
      initialBalance: 50,
    });

    // Regression: missing broker ref must leave metat5AccountRef strictly null (never externalUserId or TD#)
    assert.equal(accA.account.metat5AccountRef, null);
    assert.notEqual(accA.account.metat5AccountRef, userA.user.externalUserId);
    assert.notEqual(accA.account.metat5AccountRef, accA.account.accountNumber);

    // User B tries to transfer into User A's CFD account -> rejected (404)
    const hijackDestRes = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.token}`,
        'Idempotency-Key': `idem_hijack_d_${generateId().slice(0, 10)}`,
      },
      body: JSON.stringify({
        sourceAccountId: `wallet:real:${userB.user.externalUserId}`,
        destinationAccountId: accA.account.id,
        amount: 20,
        currency: 'USD',
      }),
    });
    assert.equal(hijackDestRes.status, 404);

    // User B tries to pull from User A's wallet into User B's CFD account -> rejected (403)
    const hijackWalletRes = await fetch(`${appUrl}/api/trading/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.token}`,
        'Idempotency-Key': `idem_hijack_w_${generateId().slice(0, 10)}`,
      },
      body: JSON.stringify({
        sourceAccountId: `wallet:real:${userA.user.externalUserId}`,
        destinationAccountId: accB.account.id,
        amount: 20,
        currency: 'USD',
      }),
    });
    assert.equal(hijackWalletRes.status, 403);

    assert.equal((await store.getAccountById(accA.account.id))?.balance, 250);
    assert.equal((await store.getAccountById(accB.account.id))?.balance, 50);
  });

  it('rejects invalid metat5_account_ref formats (external_user_id, TD#, traversal, spaces), separates wallet vs CFD balance, and fails closed on notifyTradeSettlement', async () => {
    const extId = 'td_user_format_check_01';
    assert.equal(validateMetat5AccountRef(null, { externalUserId: extId }).ok, false);
    assert.equal(validateMetat5AccountRef('', { externalUserId: extId }).ok, false);
    assert.equal(validateMetat5AccountRef(extId, { externalUserId: extId }).ok, false);
    assert.equal(validateMetat5AccountRef('TD1234567', { externalUserId: extId }).ok, false);
    assert.equal(validateMetat5AccountRef('td9876543', { externalUserId: extId }).ok, false);
    assert.equal(validateMetat5AccountRef('../etc/passwd', { externalUserId: extId }).ok, false);
    assert.equal(validateMetat5AccountRef('bad ref space', { externalUserId: extId }).ok, false);
    assert.equal(validateMetat5AccountRef('a', { externalUserId: extId }).ok, false);

    const valid = validateMetat5AccountRef('mt5_live_001-ABC', { externalUserId: extId });
    assert.equal(valid.ok, true);
    if (valid.ok) assert.equal(valid.value, 'mt5_live_001-ABC');

    // ensureTradeDerivCfdAccountForUser must discard TD# and externalUserId placeholders
    const { user } = await createAuthedTrader('bad_ref_guard');
    const created = await store.ensureTradeDerivCfdAccountForUser({
      userId: user.id,
      externalUserId: user.externalUserId!,
      displayName: user.fullName,
      metat5AccountRef: 'TD5555555',
    });
    assert.equal(created.account.metat5AccountRef, null);

    const createdEqExt = await store.ensureTradeDerivCfdAccountForUser({
      userId: user.id,
      externalUserId: user.externalUserId!,
      displayName: user.fullName,
      metat5AccountRef: user.externalUserId!,
    });
    assert.equal(createdEqExt.account.metat5AccountRef, null);

    // notifyTradeSettlement must NOT substitute accountNumber or externalUserId
    const skipped = await tradeDerivClient.notifyTradeSettlement({
      idempotencyKey: `settle_skip_${generateId().slice(0, 8)}`,
      externalUserId: user.externalUserId!,
      accountNumber: 'TD5555555',
      eventType: 'full_close',
      symbol: 'EURUSD',
      ticketNumber: 12345,
      amount: 10,
      fee: 0,
      currency: 'USD',
      balanceAfter: 100,
      occurredAt: new Date().toISOString(),
    });
    assert.equal(skipped.ok, false);
    assert.match(String(skipped.error), /metat5_account_ref/i);

    // fetchAuthoritativeCfdAccount must reject responses containing ONLY walletBalance without CFD balance
    const walletOnlyUser = `td_wallet_only_${generateId().slice(0, 8)}`;
    brokerState.snapshots.set(walletOnlyUser, {
      externalUserId: walletOnlyUser,
      metat5AccountRef: `mt5_wo_${generateId().slice(0, 6)}`,
      walletBalance: 999.99,
      currency: 'USD',
    });
    const woRes = await tradeDerivClient.fetchAuthoritativeCfdAccount(walletOnlyUser);
    assert.equal(woRes.ok, false);
    assert.equal(woRes.status, 502);
  });

  it('enforces WS duplicate/stale/cross-ref/currency guards, concurrent sync safety, S2S env mismatch, and auth boundaries', async () => {
    const { user, token } = await createAuthedTrader('ws_sec_sync');
    const extId = user.externalUserId!;
    const realRef = `mt5_ws_${generateId().slice(0, 8)}`;

    const { account } = await store.ensureTradeDerivCfdAccountForUser({
      userId: user.id,
      externalUserId: extId,
      displayName: user.fullName,
      currency: 'USD',
      metat5AccountRef: realRef,
      isVirtual: true, // Demo account
      initialBalance: 100,
    });

    // 1. Unauthenticated request to transfer context -> 401
    const unauthRes = await fetch(`${appUrl}/api/trading/transfers/context?accountId=${account.id}`);
    assert.equal(unauthRes.status, 401);

    // 2. Unauthenticated/invalid HMAC S2S allocation -> 401
    const badHmacRes = await fetch(`${appUrl}/api/trade-deriv/allocations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ externalUserId: extId, amount: 10, currency: 'USD', idempotencyKey: 'bad_hmac_key_1234' }),
    });
    assert.equal(badHmacRes.status, 401);

    // 3. Cross-environment S2S allocation (real request targeting demo account) -> 403
    const envMismatchBody = JSON.stringify({
      externalUserId: extId,
      idempotencyKey: `env_mis_${generateId().slice(0, 10)}`,
      metat5AccountRef: realRef,
      amount: 10,
      currency: 'USD',
      accountEnv: 'real',
    });
    const envMismatchRes = await fetch(`${appUrl}/api/trade-deriv/allocations`, {
      method: 'POST',
      headers: buildHmacHeaders({
        secret: HMAC_SECRET,
        keyId: KEY_ID,
        method: 'POST',
        pathWithQuery: '/api/trade-deriv/allocations',
        rawBody: envMismatchBody,
      }),
      body: envMismatchBody,
    });
    assert.equal(envMismatchRes.status, 403);

    // 4. S2S allocation with generated TD# ref -> 422
    const tdRefBody = JSON.stringify({
      externalUserId: extId,
      idempotencyKey: `td_ref_${generateId().slice(0, 10)}`,
      metat5AccountRef: 'TD1234567',
      amount: 10,
      currency: 'USD',
      accountEnv: 'demo',
    });
    const tdRefRes = await fetch(`${appUrl}/api/trade-deriv/allocations`, {
      method: 'POST',
      headers: buildHmacHeaders({
        secret: HMAC_SECRET,
        keyId: KEY_ID,
        method: 'POST',
        pathWithQuery: '/api/trade-deriv/allocations',
        rawBody: tdRefBody,
      }),
      body: tdRefBody,
    });
    assert.equal(tdRefRes.status, 422);

    // 5. Concurrent sync requests remain consistent and preserve metat5AccountRef & DERIV SVG LLC identity
    brokerState.snapshots.set(extId, {
      externalUserId: extId,
      customerRef: extId,
      metat5AccountRef: realRef,
      accountNumber: '62599001',
      allocatedBalance: 120,
      availableBalance: 120,
      freeMargin: 120,
      walletBalance: 400,
      currency: 'USD',
      fullName: user.fullName,
      serverName: 'Deriv-Demo',
      serverRegion: 'Singapore',
      marginMode: 'Hedge',
      accountEnv: 'demo',
    });
    const [ctx1, ctx2] = await Promise.all([
      fetch(`${appUrl}/api/trading/transfers/context?accountId=${account.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch(`${appUrl}/api/trading/transfers/context?accountId=${account.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);
    assert.equal(ctx1.status, 200);
    assert.equal(ctx2.status, 200);
    const d1 = (await ctx1.json()) as any;
    const d2 = (await ctx2.json()) as any;
    assert.equal(d1.metat5AccountRef, realRef);
    assert.equal(d2.metat5AccountRef, realRef);
    assert.equal(d1.syncStatus, 'synced');
    assert.equal(d1.brokerName, 'DERIV SVG LLC');

    // 6. WS event validation: cross-ref mismatch, currency mismatch, duplicate eventId, stale seq
    const fakeStream: any = { lastEventSeq: 10 };
    const crossRef = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'balance:update',
        seq: 11,
        eventId: 'ev_cross_1',
        externalUserId: extId,
        metat5AccountRef: 'mt5_other_account_999',
        balance: 99999,
      }),
      extId,
      fakeStream
    );
    assert.equal(crossRef.accepted, false);
    assert.equal(crossRef.reason, 'cross_account_ref_mismatch');

    const badCurrency = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'balance:update',
        seq: 11,
        eventId: 'ev_curr_1',
        externalUserId: extId,
        metat5AccountRef: realRef,
        currency: 'EUR',
        balance: 125,
      }),
      extId,
      fakeStream
    );
    assert.equal(badCurrency.accepted, false);
    assert.equal(badCurrency.reason, 'currency_mismatch');

    const staleSeq = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'balance:update',
        seq: 9,
        eventId: 'ev_stale_1',
        externalUserId: extId,
        metat5AccountRef: realRef,
        balance: 1,
      }),
      extId,
      fakeStream
    );
    assert.equal(staleSeq.accepted, true);
    assert.equal(staleSeq.reason, 'stale_seq_ignored');

    const validEvt = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'balance:update',
        seq: 12,
        eventId: 'ev_valid_12',
        externalUserId: extId,
        metat5AccountRef: realRef,
        currency: 'USD',
        balance: 140,
      }),
      extId,
      fakeStream
    );
    assert.equal(validEvt.accepted, true);

    const dupEvt = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'balance:update',
        seq: 12,
        eventId: 'ev_valid_12',
        externalUserId: extId,
        metat5AccountRef: realRef,
        currency: 'USD',
        balance: 500,
      }),
      extId,
      fakeStream
    );
    assert.equal(dupEvt.reason, 'duplicate_ignored');
    assert.equal((await store.getAccountById(account.id))?.balance, 140);
  });

  it('resolves canonical env vars, ignores unsupported TRADE_EVENTS_PATH, honors TRADE_DERIV_EVENTS_PATH overrides, and syncs REST events strictly in ascending monotonic sequence', async () => {
    const prevAuthPrimary = process.env.TRADEDERIV_AUTH_LOGIN_PATH;
    const prevAuthLegacy = process.env.TRADE_DERIV_AUTH_LOGIN_PATH;
    const prevEventsPath = process.env.TRADE_DERIV_EVENTS_PATH;
    const prevUnsupportedEventsPath = process.env.TRADE_EVENTS_PATH;
    const prevFetch = globalThis.fetch;

    const capturedUrls: string[] = [];

    try {
      // 1. Unsupported TRADE_EVENTS_PATH must be ignored
      delete process.env.TRADE_DERIV_EVENTS_PATH;
      process.env.TRADE_EVENTS_PATH = '/api/should-never-be-used';
      assert.equal(
        getTradeDerivS2SConfig().eventsPath,
        '/api/integrations/metat5/accounts/{accountRef}/events'
      );

      // 2. Legacy TRADE_DERIV_AUTH_LOGIN_PATH fallback aligns with configValidation, and canonical wins
      delete process.env.TRADEDERIV_AUTH_LOGIN_PATH;
      process.env.TRADE_DERIV_AUTH_LOGIN_PATH = '/api/integrations/metat5/auth/legacy-login';
      assert.equal(
        getTradeDerivS2SConfig().authLoginPath,
        '/api/integrations/metat5/auth/legacy-login'
      );
      process.env.TRADEDERIV_AUTH_LOGIN_PATH = '/api/integrations/metat5/auth/verify-credentials';
      assert.equal(
        getTradeDerivS2SConfig().authLoginPath,
        '/api/integrations/metat5/auth/verify-credentials'
      );

      // 3. fetchEventsSince must fail closed (422) on invalid accountRef
      const badTdRef = await tradeDerivClient.fetchEventsSince('TD1234567', 0, 10);
      assert.equal(badTdRef.ok, false);
      assert.equal(badTdRef.status, 422);
      const badEmptyRef = await tradeDerivClient.fetchEventsSince('', 0, 10);
      assert.equal(badEmptyRef.ok, false);
      assert.equal(badEmptyRef.status, 422);
      const badTravRef = await tradeDerivClient.fetchEventsSince('../bad/ref', 0, 10);
      assert.equal(badTravRef.ok, false);
      assert.equal(badTravRef.status, 422);

      // 4. Intercept event sync calls to verify template mode & query mode + ordered/dedup sync
      const { user } = await createAuthedTrader('event_sync_env');
      const extId = user.externalUserId!;
      const validRef = `mt5_ev_${generateId().slice(0, 8)}`;
      const { account } = await store.ensureTradeDerivCfdAccountForUser({
        userId: user.id,
        externalUserId: extId,
        displayName: user.fullName,
        currency: 'USD',
        metat5AccountRef: validRef,
        initialBalance: 100,
      });

      const returnedEvents = [
        {
          type: 'balance:update',
          seq: 15,
          eventId: `ev_sync_15_${validRef}`,
          externalUserId: extId,
          metat5AccountRef: validRef,
          currency: 'USD',
          balance: 150,
        },
        {
          type: 'balance:update',
          seq: 11,
          eventId: `ev_sync_11_${validRef}`,
          externalUserId: extId,
          metat5AccountRef: validRef,
          currency: 'USD',
          balance: 110,
        },
        {
          type: 'balance:update',
          seq: 15,
          eventId: `ev_sync_15_${validRef}`,
          externalUserId: extId,
          metat5AccountRef: validRef,
          currency: 'USD',
          balance: 999,
        },
        {
          type: 'balance:update',
          seq: 13,
          eventId: `ev_sync_13_${validRef}`,
          externalUserId: extId,
          metat5AccountRef: validRef,
          currency: 'USD',
          balance: 130,
        },
      ];

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.startsWith(`${HTTPS_BROKER_ORIGIN}/`)) {
          capturedUrls.push(urlStr);
          return new Response(JSON.stringify({ ok: true, events: returnedEvents }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return prevFetch(input, init);
      }) as typeof fetch;

      // (a) Path template override mode
      process.env.TRADE_DERIV_EVENTS_PATH = '/api/integrations/metat5/custom/{accountRef}/events';
      await store.recordBrokerEventCursor(extId, 12);
      const sync1 = await tradeDerivWsClient.syncEventsFromRest({
        externalUserId: extId,
        limit: 50,
      });
      assert.equal(sync1.ok, true);
      assert.equal(sync1.processed, 2); // seq 13 and seq 15 (seq 11 stale, dup 15 ignored)
      assert.equal(sync1.ignored, 2);
      assert.equal(sync1.lastSeq, 15);
      assert.match(
        capturedUrls[0],
        new RegExp(`/api/integrations/metat5/custom/${validRef}/events\\?sinceSeq=12&afterSeq=12&limit=50$`)
      );
      assert.equal((await store.getAccountById(account.id))?.balance, 150);
      assert.equal((await store.getTradeDerivCfdLinkByExternalUserId(extId))?.lastBrokerEventSeq, 15);

      // (b) Query param override mode (no {accountRef}) + stale afterSeq must NOT regress cursor or overwrite newer balance
      process.env.TRADE_DERIV_EVENTS_PATH = '/api/integrations/metat5/feed/events';
      const sync2 = await tradeDerivWsClient.syncEventsFromRest({
        externalUserId: extId,
        afterSeq: 5,
        limit: 25,
      });
      assert.equal(sync2.ok, true);
      assert.equal(sync2.processed, 0);
      assert.match(
        capturedUrls[1],
        new RegExp(`/api/integrations/metat5/feed/events\\?accountRef=${validRef}&sinceSeq=5&afterSeq=5&limit=25$`)
      );
      assert.equal((await store.getAccountById(account.id))?.balance, 150);
      assert.equal((await store.getTradeDerivCfdLinkByExternalUserId(extId))?.lastBrokerEventSeq, 15);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevAuthPrimary === undefined) delete process.env.TRADEDERIV_AUTH_LOGIN_PATH;
      else process.env.TRADEDERIV_AUTH_LOGIN_PATH = prevAuthPrimary;
      if (prevAuthLegacy === undefined) delete process.env.TRADE_DERIV_AUTH_LOGIN_PATH;
      else process.env.TRADE_DERIV_AUTH_LOGIN_PATH = prevAuthLegacy;
      if (prevEventsPath === undefined) delete process.env.TRADE_DERIV_EVENTS_PATH;
      else process.env.TRADE_DERIV_EVENTS_PATH = prevEventsPath;
      if (prevUnsupportedEventsPath === undefined) delete process.env.TRADE_EVENTS_PATH;
      else process.env.TRADE_EVENTS_PATH = prevUnsupportedEventsPath;
    }
  });
});
