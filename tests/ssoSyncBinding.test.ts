import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createApp } from '../server/app.ts';
import { recalculateAccountSnapshot } from '../server/brokers/registry.ts';
import { tradeDerivCfdAdapter } from '../server/brokers/tradeDerivCfdAdapter.ts';
import { generateId, hashPassword } from '../server/services/crypto.ts';
import { store } from '../server/services/store.ts';
import { tradeDerivWsClient } from '../server/services/tradeDerivWsClient.ts';

const MOCK_BROKER_ORIGIN = 'https://tradederiv-sync-test.example';

test('SSO redemption binds pre-existing unlinked 62593243 row, issues session cookie, hydrates balances & margin_level, and surfaces execution diagnostics', async () => {
  const envKeys = [
    'TRADEDERIV_BASE_URL',
    'TRADE_DERIV_API_BASE_URL',
    'METAT5_HMAC_SECRET',
    'METAT5_SERVICE_KEY_ID',
    'METAT5_SSO_SHARED_SECRET',
    'METAT5_SSO_ISSUER',
    'METAT5_SSO_AUDIENCE',
    'METAT5_SSO_STRICT_MODE',
    'TRADE_DERIV_EXECUTION_MODE',
  ] as const;
  const savedEnv: Record<string, string | undefined> = {};
  for (const k of envKeys) savedEnv[k] = process.env[k];
  const prevFetch = globalThis.fetch;

  const ssoSecret = 'sso-test-secret-key-min-32-chars-abcdef';
  process.env.TRADEDERIV_BASE_URL = MOCK_BROKER_ORIGIN;
  process.env.TRADE_DERIV_API_BASE_URL = MOCK_BROKER_ORIGIN;
  process.env.METAT5_HMAC_SECRET = 'hmac-test-secret-key-min-32-chars-12345';
  process.env.METAT5_SERVICE_KEY_ID = 'metat5-primary';
  process.env.METAT5_SSO_SHARED_SECRET = ssoSecret;
  process.env.METAT5_SSO_ISSUER = 'https://app.dqianalyser.site';
  process.env.METAT5_SSO_AUDIENCE = 'https://metat5.onrender.com';
  process.env.METAT5_SSO_STRICT_MODE = 'true';
  process.env.TRADE_DERIV_EXECUTION_MODE = 'authoritative';

  const extUserId = `td_usr_${generateId().slice(0, 8)}`;
  const email = `trader-62593243-${generateId().slice(0, 6)}@tradederiv.test`;
  const metat5Ref = `MT5A_${generateId().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
  const cfdAccountId = `cfd_${generateId().slice(0, 10)}`;
  const targetAccountNumber = '62593243';

  // Seed pre-existing unlinked user & trading_accounts row matching reported production state
  const user = await store.createUser({
    email,
    fullName: 'Bound Trader',
    passwordHash: hashPassword(crypto.randomBytes(16).toString('hex')),
    roleName: 'trader',
    status: 'active',
  });
  const { broker, server: brokerServer } = await store.ensureTradeDerivCfdBrokerServer({
    serverName: 'TRADE-DERIV-CFD',
    serverRegion: null,
    accountEnv: 'real',
  });
  const unlinkedAccount = await store.createAccount({
    userId: user.id,
    brokerId: broker.id,
    brokerName: 'DERIV SVG LLC',
    brokerCompany: 'DERIV SVG LLC',
    serverId: brokerServer.id,
    serverName: brokerServer.serverName,
    serverRegion: null,
    marginMode: 'Hedge',
    adapterType: 'trade_deriv_cfd',
    platform: 'mt5',
    metaapiCloudType: null,
    executionEngine: 'NONE',
    liveApproved: false,
    accountNumber: targetAccountNumber,
    accountName: user.fullName,
    actualAccountType: 'real',
    currency: 'USD',
    leverage: 100,
    balance: 0,
    credit: 0,
    equity: 0,
    margin: 0,
    freeMargin: 0,
    marginLevel: 0,
    connectionStatus: 'connecting',
    externalAccountRef: null,
    metat5AccountRef: null,
    cfdAccountId: null,
    tradeDerivUserId: null,
    walletSyncedAt: null,
    fundingSource: 'trade_deriv_cfd',
    isActive: true,
    isSelected: true,
  });

  let orderShouldFail = true;
  let snapshotShouldFail = false;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!urlStr.startsWith(`${MOCK_BROKER_ORIGIN}/`)) {
      return prevFetch(input, init);
    }
    if (urlStr.includes('/api/integrations/metat5/sso/redeem')) {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      return new Response(
        JSON.stringify({
          ok: true,
          iss: 'https://app.dqianalyser.site',
          aud: 'https://metat5.onrender.com',
          state: body.state ?? null,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          user: {
            userId: extUserId,
            email,
            fullName: 'Bound Trader',
          },
          primaryAccount: {
            metat5AccountRef: metat5Ref,
            cfdAccountId,
            accountNumber: targetAccountNumber,
            serverName: 'TRADE-DERIV-CFD',
            serverRegion: 'SVG',
            marginMode: 'Hedge',
            accountEnv: 'real',
            currency: 'USD',
            leverage: 200,
            allocatedBalance: 1250.5,
            equity: 1280.75,
            usedMargin: 125.0,
            freeMargin: 1155.75,
            marginLevel: 1024.6,
            withdrawableAmount: 1125.5,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.includes('/snapshot') || urlStr.includes('/accounts/by-user/')) {
      if (snapshotShouldFail) {
        return new Response(JSON.stringify({ ok: false, error: 'Upstream sync timeout' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          snapshot: {
            externalUserId: extUserId,
            metat5AccountRef: metat5Ref,
            cfdAccountId,
            accountNumber: targetAccountNumber,
            fullName: 'Bound Trader',
            serverName: 'TRADE-DERIV-CFD',
            serverRegion: 'SVG',
            marginMode: 'Hedge',
            accountEnv: 'real',
            currency: 'USD',
            leverage: 200,
            allocatedBalance: 1250.5,
            equity: 1280.75,
            usedMargin: 125.0,
            freeMargin: 1155.75,
            marginLevel: 1024.6,
            availableBalance: 1125.5,
            reservedMargin: 125.0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.includes('/orders') && orderShouldFail) {
      return new Response(JSON.stringify({ ok: false, error: 'Trading restricted by broker policy' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: false, error: `Unhandled mock URL: ${urlStr}` }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. POST /api/auth/sso/redeem binds the pre-existing 62593243 row and sets oauth_session cookie
    const redeemRes = await prevFetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sso_code: `code-${generateId()}`,
        state: `state-${generateId()}`,
      }),
    });
    assert.equal(redeemRes.status, 200);
    const setCookieHeader = redeemRes.headers.get('set-cookie') ?? '';
    assert.match(setCookieHeader, /oauth_session=/);
    assert.match(setCookieHeader, /HttpOnly/i);
    const sessionCookie = setCookieHeader.split(';')[0];

    const redeemJson = (await redeemRes.json()) as any;
    assert.ok(redeemJson.token);
    // Bound existing row ID (not duplicated!)
    assert.equal(redeemJson.account.id, unlinkedAccount.id);
    assert.equal(redeemJson.account.accountNumber, targetAccountNumber);
    assert.equal(redeemJson.account.metat5AccountRef, metat5Ref);
    assert.equal(redeemJson.account.cfdAccountId, cfdAccountId);
    assert.equal(redeemJson.account.tradeDerivUserId, extUserId);
    assert.equal(redeemJson.account.serverRegion, 'SVG');
    assert.equal(redeemJson.account.connectionStatus, 'connected');
    assert.equal(redeemJson.account.balance, 1250.5);
    assert.equal(redeemJson.account.equity, 1280.75);
    assert.equal(redeemJson.account.margin, 125);
    assert.equal(redeemJson.account.freeMargin, 1155.75);
    assert.equal(redeemJson.account.marginLevel, 1024.6);
    assert.ok(redeemJson.account.walletSyncedAt);
    assert.ok(redeemJson.account.lastSyncedAt);

    // Confirm no duplicate account was created for this user
    const userAccounts = await store.listAccountsByUser(user.id);
    assert.equal(userAccounts.length, 1);

    // Confirm trade_deriv_cfd_links record was created & hydrated
    const link = await store.getTradeDerivCfdLinkByExternalUserId(extUserId);
    assert.ok(link);
    assert.equal(link.accountId, unlinkedAccount.id);
    assert.equal(link.metat5AccountRef, metat5Ref);
    assert.equal(link.cfdAccountId, cfdAccountId);
    assert.equal(link.serverRegion, 'SVG');
    assert.equal(link.authoritativeBalance, 1250.5);
    assert.equal(link.reservedMargin, 125);
    assert.equal(link.withdrawableAmount, 1125.5);

    // 2. GET /api/auth/sso/session honors the cookie directly (no second login required)
    const sessionRes = await prevFetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(sessionRes.status, 200);
    const sessionJson = (await sessionRes.json()) as any;
    assert.equal(sessionJson.authenticated, true);
    assert.equal(sessionJson.user.id, user.id);

    // 3. Recalculation must NOT wipe broker-authoritative equity/margin/marginLevel when local positions are empty
    const storedAfterRedeem = (await store.getAccountById(unlinkedAccount.id))!;
    const recalc1 = await tradeDerivCfdAdapter.recalculateAccount(storedAfterRedeem);
    assert.equal(recalc1.equity, 1280.75);
    assert.equal(recalc1.margin, 125);
    assert.equal(recalc1.marginLevel, 1024.6);
    const recalc2 = await recalculateAccountSnapshot(recalc1);
    assert.equal(recalc2.equity, 1280.75);
    assert.equal(recalc2.margin, 125);
    assert.equal(recalc2.marginLevel, 1024.6);

    // 4. WebSocket event sync updates balances + marginLevel and keeps connectionStatus 'connected'
    const wsResult = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'account:update',
        seq: 1,
        eventId: `ev-sync-${generateId().slice(0, 8)}`,
        externalUserId: extUserId,
        metat5AccountRef: metat5Ref,
        cfdAccountId,
        accountNumber: targetAccountNumber,
        serverRegion: 'SVG',
        currency: 'USD',
        balance: 1500.0,
        equity: 1545.25,
        usedMargin: 150.0,
        freeMargin: 1395.25,
        marginLevel: 1030.17,
      })
    );
    assert.equal(wsResult.accepted, true);
    const afterWs = (await store.getAccountById(unlinkedAccount.id))!;
    assert.equal(afterWs.connectionStatus, 'connected');
    assert.equal(afterWs.balance, 1500);
    assert.equal(afterWs.equity, 1545.25);
    assert.equal(afterWs.margin, 150);
    assert.equal(afterWs.freeMargin, 1395.25);
    assert.equal(afterWs.marginLevel, 1030.17);

    // 5. GET /api/trading/overview returns executionDiagnostics reflecting execution_engine='NONE' & live_approved=false
    const overviewRes = await prevFetch(`${baseUrl}/api/trading/overview?accountId=${encodeURIComponent(unlinkedAccount.id)}`, {
      headers: { Authorization: `Bearer ${redeemJson.token}` },
    });
    assert.equal(overviewRes.status, 200);
    const overviewJson = (await overviewRes.json()) as any;
    assert.equal(overviewJson.executionDiagnostics.executionEngine, 'NONE');
    assert.equal(overviewJson.executionDiagnostics.liveApproved, false);
    assert.equal(overviewJson.executionDiagnostics.metat5AccountRefBound, true);
    assert.equal(overviewJson.executionDiagnostics.cfdAccountIdBound, true);
    assert.ok(overviewJson.executionDiagnostics.blockReasons.includes('execution_engine_none'));
    assert.ok(overviewJson.executionDiagnostics.blockReasons.includes('live_not_approved'));

    // 6. POST /api/trading/orders surfaces structured diagnostics when blocked by broker policy
    const orderRes = await prevFetch(`${baseUrl}/api/trading/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${redeemJson.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountId: unlinkedAccount.id,
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: 0.1,
      }),
    });
    assert.equal(orderRes.status, 403);
    const orderJson = (await orderRes.json()) as any;
    assert.ok(orderJson.diagnostics);
    assert.equal(orderJson.diagnostics.executionEngine, 'NONE');
    assert.equal(orderJson.diagnostics.liveApproved, false);
    assert.ok(orderJson.diagnostics.blockReasons.includes('execution_engine_none'));
    assert.ok(orderJson.diagnostics.blockReasons.includes('live_not_approved'));

    // 7. POST /api/brokers/accounts/:id/sync moves 'connecting' -> 'error' when upstream fails
    await store.updateAccount(unlinkedAccount.id, { connectionStatus: 'connecting' });
    snapshotShouldFail = true;
    const syncFailRes = await prevFetch(`${baseUrl}/api/brokers/accounts/${encodeURIComponent(unlinkedAccount.id)}/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${redeemJson.token}` },
    });
    assert.equal(syncFailRes.status, 502);
    const syncFailJson = (await syncFailRes.json()) as any;
    assert.equal(syncFailJson.connectionStatus, 'error');
    assert.equal(syncFailJson.syncStatus, 'error');
    assert.equal((await store.getAccountById(unlinkedAccount.id))?.connectionStatus, 'error');

    // 8. GET /api/auth/sso/handoff also emits oauth_session cookie and redirects cleanly
    snapshotShouldFail = false;
    const handoffRes = await prevFetch(
      `${baseUrl}/api/auth/sso/handoff?sso_code=handoff-${generateId()}&state=st-${generateId()}&returnTo=/`,
      { redirect: 'manual' }
    );
    assert.equal(handoffRes.status, 302);
    assert.match(handoffRes.headers.get('set-cookie') ?? '', /oauth_session=/);
  } finally {
    globalThis.fetch = prevFetch;
    server.close();
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }
});
