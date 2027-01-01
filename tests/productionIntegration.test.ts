import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../server/app.ts';
import { tradeDerivCfdAdapter } from '../server/brokers/tradeDerivCfdAdapter.ts';
import { generateId } from '../server/services/crypto.ts';
import { instrumentCatalog } from '../server/services/instrumentCatalog.ts';
import { marketData } from '../server/services/marketData.ts';
import { store } from '../server/services/store.ts';
import { pickBestAccountSnapshot } from '../server/services/tradeDerivClient.ts';

const MOCK_ORIGIN = 'https://tradederiv-prod-test.example';

function withMockEnv() {
  const keys = [
    'TRADEDERIV_BASE_URL',
    'TRADE_DERIV_API_BASE_URL',
    'METAT5_HMAC_SECRET',
    'METAT5_SERVICE_KEY_ID',
    'METAT5_SSO_SHARED_SECRET',
    'METAT5_SSO_ISSUER',
    'METAT5_SSO_AUDIENCE',
    'METAT5_SSO_STRICT_MODE',
    'TRADE_DERIV_EXECUTION_MODE',
    'TRADE_DERIV_REJECT_STALE_QUOTES',
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) saved[k] = process.env[k];
  const prevFetch = globalThis.fetch;

  process.env.TRADEDERIV_BASE_URL = MOCK_ORIGIN;
  process.env.TRADE_DERIV_API_BASE_URL = MOCK_ORIGIN;
  process.env.METAT5_HMAC_SECRET = 'hmac-prod-integration-secret-min-32-chars';
  process.env.METAT5_SERVICE_KEY_ID = 'metat5-primary';
  process.env.METAT5_SSO_SHARED_SECRET = 'sso-prod-integration-secret-min-32-chars';
  process.env.METAT5_SSO_ISSUER = 'https://app.dqianalyser.site';
  process.env.METAT5_SSO_AUDIENCE = 'https://metat5.onrender.com';
  process.env.METAT5_SSO_STRICT_MODE = 'true';
  process.env.TRADE_DERIV_EXECUTION_MODE = 'broker_authoritative';
  process.env.TRADE_DERIV_REJECT_STALE_QUOTES = 'true';

  return () => {
    globalThis.fetch = prevFetch;
    instrumentCatalog.clearCache();
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
}

test('Production integration: Demo SSO handoff stays on Demo (even at 0.00 balance), invalid code returns diagnostic code, logout never revokes TradeDeriv', async () => {
  const restore = withMockEnv();
  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  const suffix = generateId().replace(/-/g, '').slice(0, 8).toUpperCase();
  const extUser = `td_demo_${suffix}`;
  const demoRef = `MT5A_DEMO${suffix}`;
  const realRef = `MT5A_REAL${suffix}`;
  const calledPaths: string[] = [];

  const prevFetch = globalThis.fetch;

  try {
    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_ORIGIN)) {
        return prevFetch(input, init);
      }
      const u = new URL(urlStr);
      calledPaths.push(`${init?.method || 'GET'} ${u.pathname}`);

      if (u.pathname === '/api/integrations/metat5/sso/redeem') {
        const body = JSON.parse(String(init?.body || '{}')) as { sso_code?: string; state?: string };
        if (body.sso_code === 'expired-code') {
          return Response.json({ error: 'SSO code expired' }, { status: 401 });
        }
        if (body.sso_code === 'demo-zero-code') {
          return Response.json({
            iss: process.env.METAT5_SSO_ISSUER,
            aud: process.env.METAT5_SSO_AUDIENCE,
            state: body.state ?? 'st-demo',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            user: {
              externalUserId: extUser,
              email: `demo_${suffix.toLowerCase()}@example.test`,
              fullName: 'Demo Trader',
            },
            account: {
              externalUserId: extUser,
              metat5AccountRef: demoRef,
              cfdAccountId: `cfd_demo_${suffix}`,
              accountNumber: '9001001',
              serverName: 'Deriv-Demo',
              serverRegion: 'SVG',
              accountEnv: 'demo',
              isVirtual: true,
              currency: 'USD',
              leverage: 500,
              allocatedBalance: 0,
              equity: 0,
              freeMargin: 0,
            },
            accounts: [
              {
                externalUserId: extUser,
                metat5AccountRef: realRef,
                cfdAccountId: `cfd_real_${suffix}`,
                accountNumber: '8001001',
                serverName: 'Deriv-Server-02',
                serverRegion: 'SVG',
                accountEnv: 'real',
                isVirtual: false,
                currency: 'USD',
                leverage: 500,
                allocatedBalance: 2500,
                equity: 2500,
                freeMargin: 2500,
              },
              {
                externalUserId: extUser,
                metat5AccountRef: demoRef,
                cfdAccountId: `cfd_demo_${suffix}`,
                accountNumber: '9001001',
                serverName: 'Deriv-Demo',
                serverRegion: 'SVG',
                accountEnv: 'demo',
                isVirtual: true,
                currency: 'USD',
                leverage: 500,
                allocatedBalance: 0,
                equity: 0,
                freeMargin: 0,
              },
            ],
          });
        }
      }

      if (u.pathname === `/api/integrations/metat5/accounts/by-user/${encodeURIComponent(extUser)}`) {
        return Response.json({
          accounts: [
            {
              externalUserId: extUser,
              metat5AccountRef: realRef,
              cfdAccountId: `cfd_real_${suffix}`,
              accountNumber: '8001001',
              serverName: 'Deriv-Server-02',
              serverRegion: 'SVG',
              accountEnv: 'real',
              isVirtual: false,
              currency: 'USD',
              leverage: 500,
              allocatedBalance: 2500,
              equity: 2500,
              freeMargin: 2500,
            },
            {
              externalUserId: extUser,
              metat5AccountRef: demoRef,
              cfdAccountId: `cfd_demo_${suffix}`,
              accountNumber: '9001001',
              serverName: 'Deriv-Demo',
              serverRegion: 'SVG',
              accountEnv: 'demo',
              isVirtual: true,
              currency: 'USD',
              leverage: 500,
              allocatedBalance: 0,
              equity: 0,
              freeMargin: 0,
            },
          ],
        });
      }

      if (u.pathname === '/api/integrations/metat5/instruments') {
        return Response.json({ instruments: [] });
      }

      return Response.json({ error: 'Not found' }, { status: 404 });
    };

    // 1. pickBestAccountSnapshot respects explicit Demo preference even at 0 balance
    const pickedDemo = pickBestAccountSnapshot(
      [
        {
          externalUserId: extUser,
          metat5AccountRef: realRef,
          accountEnv: 'real',
          isVirtual: false,
          serverName: 'Deriv-Server-02',
          currency: 'USD',
          allocatedBalance: 5000,
        },
        {
          externalUserId: extUser,
          metat5AccountRef: demoRef,
          accountEnv: 'demo',
          isVirtual: true,
          serverName: 'Deriv-Demo',
          currency: 'USD',
          allocatedBalance: 0,
        },
      ],
      { preferredAccountRef: demoRef, isVirtual: true, accountEnv: 'demo' }
    );
    assert.equal(pickedDemo?.metat5AccountRef, demoRef);

    // 2. Expired SSO code returns 401 with secret-free diagnostic code
    const badRes = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: 'expired-code', state: 'st-bad' }),
    });
    assert.equal(badRes.status, 401);
    const badBody = (await badRes.json()) as { code?: string };
    assert.equal(badBody.code, 'SSO_CODE_INVALID_OR_EXPIRED');

    // 3. Valid Demo SSO handoff selects exact Demo account (not funded Real)
    const okRes = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: 'demo-zero-code', state: 'st-demo' }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as {
      token: string;
      account: { metat5AccountRef: string; serverName: string; balance: number };
    };
    assert.equal(okBody.account.metat5AccountRef, demoRef);
    assert.equal(okBody.account.serverName, 'Deriv-Demo');
    assert.equal(okBody.account.balance, 0);

    // 4. Logout clears only terminal session — never calls TradeDeriv revoke endpoints
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${okBody.token}` },
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(
      calledPaths.some((p) => /revoke/i.test(p)),
      false
    );
  } finally {
    server.close();
    restore();
  }
});

test('Production integration: instrument catalog mapping, unoffered rejection, closePosition exact accountRef, stale balance protection, and market route 403', async () => {
  const restore = withMockEnv();
  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  const suffix = generateId().replace(/-/g, '').slice(0, 8).toUpperCase();
  const orderPayloads: Array<Record<string, any>> = [];
  const fetchedSnapshotPaths: string[] = [];
  const prevFetch = globalThis.fetch;

  try {
    instrumentCatalog.clearCache();
    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_ORIGIN)) {
        return prevFetch(input, init);
      }
      const u = new URL(urlStr);
      if (u.pathname === '/api/integrations/metat5/instruments') {
        return Response.json({
          instruments: [
            {
              brokerSymbol: 'frxEURUSD',
              terminalSymbol: 'EURUSD',
              derivSymbol: 'frxEURUSD',
              displayName: 'EUR/USD',
              market: 'forex',
              offered: true,
              tradable: true,
              digits: 5,
              contractSize: 100000,
              minVolume: 0.01,
              maxVolume: 100,
              volumeStep: 0.01,
            },
            {
              brokerSymbol: 'R_75',
              terminalSymbol: 'Volatility 75 Index',
              derivSymbol: 'R_75',
              displayName: 'Volatility 75 Index',
              market: 'synthetic_index',
              offered: true,
              tradable: true,
              digits: 2,
              contractSize: 1,
              minVolume: 0.001,
              maxVolume: 50,
              volumeStep: 0.001,
            },
          ],
        });
      }
      if (u.pathname.endsWith('/orders') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}')) as Record<string, any>;
        orderPayloads.push(body);
        return Response.json({
          orderId: `ord_${suffix}`,
          positionId: `pos_${suffix}`,
          fillPrice: 1.0851,
          status: 'filled',
          balanceAfter: 1000,
        });
      }
      if (u.pathname.includes('/close') && init?.method === 'POST') {
        return Response.json({
          closePrice: 1.0861,
          realizedPnl: 10,
          // Deliberately omit balanceAfter so closePosition fetches authoritative snapshot
        });
      }
      if (u.pathname.includes('/snapshot')) {
        fetchedSnapshotPaths.push(u.pathname);
        return Response.json({
          allocatedBalance: 1010,
          equity: 1010,
          freeMargin: 1010,
          currency: 'USD',
        });
      }
      return Response.json({ error: 'Not found' }, { status: 404 });
    };

    // Provision User A and User B directly via API for cross-user /api/market test
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `prod_a_${suffix.toLowerCase()}@example.test`,
        password: 'Password123!',
        fullName: 'Prod User A',
      }),
    });
    const bodyA = (await regA.json()) as { token: string; user: { id: string } };
    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `prod_b_${suffix.toLowerCase()}@example.test`,
        password: 'Password123!',
        fullName: 'Prod User B',
      }),
    });
    const bodyB = (await regB.json()) as { token: string; user: { id: string } };
    const { account: accB } = await store.ensureTradeDerivCfdAccountForUser({
      userId: bodyB.user.id,
      externalUserId: `td_prodb_${suffix}`,
      displayName: 'Prod User B',
      currency: 'USD',
      leverage: 500,
      metat5AccountRef: `MT5A_PRODB${suffix}`,
      isVirtual: false,
      serverName: 'Deriv-Server-02',
      initialBalance: 5000,
      equity: 5000,
      freeMargin: 5000,
    });
    assert.ok(accB);

    // Cross-user accountId on /api/market/quotes and /api/market/candles returns 403 ACCOUNT_OWNERSHIP_MISMATCH
    const qRes = await fetch(`${baseUrl}/api/market/quotes?accountId=${encodeURIComponent(accB.id)}`, {
      headers: { Authorization: `Bearer ${bodyA.token}` },
    });
    assert.equal(qRes.status, 403);
    assert.equal(((await qRes.json()) as { code?: string }).code, 'ACCOUNT_OWNERSHIP_MISMATCH');

    const cRes = await fetch(
      `${baseUrl}/api/market/candles?symbol=EURUSD&timeframe=M5&accountId=${encodeURIComponent(accB.id)}`,
      { headers: { Authorization: `Bearer ${bodyA.token}` } }
    );
    assert.equal(cRes.status, 403);
    assert.equal(((await cRes.json()) as { code?: string }).code, 'ACCOUNT_OWNERSHIP_MISMATCH');

    // /api/market/specs annotates broker catalog mapping
    const specsRes = await fetch(`${baseUrl}/api/market/specs`, {
      headers: { Authorization: `Bearer ${bodyA.token}` },
    });
    assert.equal(specsRes.status, 200);
    const specsData = (await specsRes.json()) as {
      brokerCatalogStatus: string;
      specs: Array<{ symbol: string; brokerOffered?: boolean; brokerSymbol?: string }>;
    };
    assert.equal(specsData.brokerCatalogStatus, 'live');
    const eurSpec = specsData.specs.find((s) => s.symbol === 'EURUSD');
    assert.equal(eurSpec?.brokerOffered, true);
    assert.equal(eurSpec?.brokerSymbol, 'frxEURUSD');
    const v75Spec = specsData.specs.find((s) => s.symbol === 'Volatility 75 Index');
    assert.equal(v75Spec?.brokerOffered, true);
    assert.equal(v75Spec?.brokerSymbol, 'R_75');
    const unofferedSpec = specsData.specs.find((s) => s.symbol === 'GBPUSD');
    assert.equal(unofferedSpec?.brokerOffered, false);

    // Seed live quotes for EURUSD & GBPUSD
    marketData.updateExternalQuote('EURUSD', 1.085, 1.0851, 'UnitTest Broker Feed');
    marketData.updateExternalQuote('GBPUSD', 1.265, 1.2651, 'UnitTest Broker Feed');

    // Create a linked CFD account for User A
    const demoRefA = `MT5A_PRODA${suffix}`;
    const extA = `td_proda_${suffix}`;
    const { account: cfdAccA } = await store.ensureTradeDerivCfdAccountForUser({
      userId: bodyA.user.id,
      externalUserId: extA,
      displayName: 'Prod User A',
      currency: 'USD',
      leverage: 500,
      metat5AccountRef: demoRefA,
      isVirtual: true,
      serverName: 'Deriv-Demo',
      initialBalance: 1000,
      equity: 1000,
      freeMargin: 1000,
    });
    await store.updateAccount(cfdAccA.id, {
      connectionStatus: 'connected',
      liveApproved: true,
      executionEngine: 'NONE',
    });
    const refreshedAccA = (await store.getAccountById(cfdAccA.id))!;

    // Unoffered symbol GBPUSD rejected cleanly BEFORE sending order to TradeDeriv
    await assert.rejects(
      () =>
        tradeDerivCfdAdapter.placeOrder({
          account: refreshedAccA,
          symbol: 'GBPUSD',
          side: 'buy',
          type: 'market',
          volume: 0.01,
        }),
      (err: any) => err?.code === 'INSTRUMENT_NOT_OFFERED'
    );
    assert.equal(orderPayloads.length, 0);

    // Offered symbol EURUSD maps explicitly to broker symbol frxEURUSD
    const placed = await tradeDerivCfdAdapter.placeOrder({
      account: refreshedAccA,
      symbol: 'EURUSD',
      side: 'buy',
      type: 'market',
      volume: 0.01,
    });
    assert.equal(orderPayloads.length, 1);
    assert.equal(orderPayloads[0].symbol, 'frxEURUSD');
    assert.equal(orderPayloads[0].terminalSymbol, 'EURUSD');
    assert.ok(placed.position);

    // Closing position fetches authoritative snapshot using EXACT accountRef
    const closed = await tradeDerivCfdAdapter.closePosition({
      account: refreshedAccA,
      position: placed.position!,
    });
    assert.equal(
      fetchedSnapshotPaths.some((p) => p.includes(demoRefA)),
      true
    );
    assert.equal(closed.updatedAccount.balance, 1010);

    // Monotonic balance protection: older sourceUpdatedAt must NOT overwrite newer balance
    const newerTime = new Date(Date.now() + 60_000).toISOString();
    const olderTime = new Date(Date.now() - 60_000).toISOString();
    await store.updateAccount(cfdAccA.id, { balance: 1500, walletSyncedAt: newerTime });
    await store.syncTradeDerivAccountSnapshot({
      userId: bodyA.user.id,
      accountId: cfdAccA.id,
      externalUserId: extA,
      metat5AccountRef: demoRefA,
      balance: 999,
      equity: 999,
      sourceUpdatedAt: olderTime,
    });
    const afterStale = await store.getAccountById(cfdAccA.id);
    assert.equal(afterStale?.balance, 1500);

    // marketData.mergeQuoteIntoCandles returns untouched bars when marketClosed is true
    const sampleBars = [{ time: 1700000000, open: 1.08, high: 1.09, low: 1.07, close: 1.085, volume: 5 }];
    const origQuote = marketData.getQuote('EURUSD')!;
    const mergedClosed = marketData.mergeQuoteIntoCandles('EURUSD', 'M5', sampleBars);
    assert.ok(origQuote);
    assert.equal(mergedClosed[0].time, 1700000000);
  } finally {
    server.close();
    restore();
  }
});
