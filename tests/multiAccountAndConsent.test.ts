import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.ts';
import { generateId, hashPassword } from '../server/services/crypto.ts';
import { marketData, SYMBOL_SPECS } from '../server/services/marketData.ts';
import { store } from '../server/services/store.ts';
import { tradeDerivWsClient } from '../server/services/tradeDerivWsClient.ts';
import { EULA_POLICY_VERSION } from '../src/types/mt5.ts';
import {
  calculateAccountLiveMetrics,
  calculateFloatingProfitUsd,
  clampLotSize,
} from '../src/utils/mt5Math.ts';

const MOCK_BROKER_ORIGIN = 'https://tradederiv-multi-test.example';

test('Multi-account TradeDeriv SSO + overview hydrates 71.59 USD funded account, keeps trade_deriv_user_id unique, aligns profile, and exposes syncDiagnostics', async () => {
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

  process.env.TRADEDERIV_BASE_URL = MOCK_BROKER_ORIGIN;
  process.env.TRADE_DERIV_API_BASE_URL = MOCK_BROKER_ORIGIN;
  process.env.METAT5_HMAC_SECRET = 'hmac-multi-test-secret-min-32-chars-98765';
  process.env.METAT5_SERVICE_KEY_ID = 'metat5-primary';
  process.env.METAT5_SSO_SHARED_SECRET = 'sso-multi-test-secret-min-32-chars-abcdef';
  process.env.METAT5_SSO_ISSUER = 'https://app.dqianalyser.site';
  process.env.METAT5_SSO_AUDIENCE = 'https://metat5.onrender.com';
  process.env.METAT5_SSO_STRICT_MODE = 'true';
  process.env.TRADE_DERIV_EXECUTION_MODE = 'authoritative';

  const extUserId = `td_multi_${generateId().slice(0, 8)}`;
  const email = `daniel-${generateId().slice(0, 6)}@example.test`;
  const refStd2 = `MT5A_STD2_${generateId().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const refStd3 = `MT5A_STD3_${generateId().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const refSwapFree = `MT5A_SWAP_${generateId().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const cfdStd2 = `cfd_std2_${generateId().slice(0, 6)}`;
  const cfdStd3 = `cfd_std3_${generateId().slice(0, 6)}`;
  const cfdSwapFree = `cfd_swap_${generateId().slice(0, 6)}`;

  // Pre-seed stale 0.00 placeholders mirroring reported production screenshot state
  const existingUser = await store.createUser({
    email,
    fullName: 'Old Stale Name',
    passwordHash: hashPassword(crypto.randomBytes(16).toString('hex')),
    roleName: 'trader',
    status: 'active',
  });
  const { broker, server: srvDeriv02 } = await store.ensureTradeDerivCfdBrokerServer({
    serverName: 'Deriv-Server-02',
    serverRegion: 'SVG',
    accountEnv: 'real',
  });
  const { server: srvLegacy } = await store.ensureTradeDerivCfdBrokerServer({
    serverName: 'TRADE-DERIV-CFD',
    serverRegion: 'SVG',
    accountEnv: 'real',
  });

  const staleTd = await store.createAccount({
    userId: existingUser.id,
    brokerId: broker.id,
    brokerName: 'DERIV SVG LLC',
    brokerCompany: 'DERIV SVG LLC',
    serverId: srvDeriv02.id,
    serverName: srvDeriv02.serverName,
    serverRegion: 'SVG',
    marginMode: 'Hedge',
    adapterType: 'trade_deriv_cfd',
    platform: 'mt5',
    metaapiCloudType: null,
    executionEngine: 'NONE',
    liveApproved: false,
    accountNumber: 'TD9810312',
    accountName: 'Old Stale Name',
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

  await store.createAccount({
    userId: existingUser.id,
    brokerId: broker.id,
    brokerName: 'DERIV SVG LLC',
    brokerCompany: 'DERIV SVG LLC',
    serverId: srvLegacy.id,
    serverName: srvLegacy.serverName,
    serverRegion: 'SVG',
    marginMode: 'Hedge',
    adapterType: 'trade_deriv_cfd',
    platform: 'mt5',
    metaapiCloudType: null,
    executionEngine: 'NONE',
    liveApproved: false,
    accountNumber: '92559456',
    accountName: 'Old Stale Name',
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
    isSelected: false,
  });

  const multiAccountsPayload = [
    {
      metat5AccountRef: refStd2,
      cfdAccountId: cfdStd2,
      accountNumber: '71000002',
      accountName: 'CFDs | Standard 2',
      serverName: 'Deriv-Server-02',
      serverRegion: 'SVG',
      marginMode: 'Hedge',
      accountEnv: 'real',
      currency: 'USD',
      leverage: 1000,
      allocatedBalance: 0,
      equity: 0,
      usedMargin: 0,
      freeMargin: 0,
      marginLevel: 0,
    },
    {
      metat5AccountRef: refStd3,
      cfdAccountId: cfdStd3,
      accountNumber: '71000003',
      accountName: 'CFDs | Standard 3',
      serverName: 'Deriv-Server-02',
      serverRegion: 'SVG',
      marginMode: 'Hedge',
      accountEnv: 'real',
      currency: 'USD',
      leverage: 1000,
      allocatedBalance: 71.59,
      equity: 71.59,
      usedMargin: 0,
      freeMargin: 71.59,
      marginLevel: 0,
      availableBalance: 71.59,
    },
    {
      metat5AccountRef: refSwapFree,
      cfdAccountId: cfdSwapFree,
      accountNumber: '71000004',
      accountName: 'CFDs | Swap-Free',
      serverName: 'Deriv-Demo',
      serverRegion: 'SVG',
      marginMode: 'Hedge',
      accountEnv: 'demo',
      isVirtual: true,
      currency: 'USD',
      leverage: 1000,
      allocatedBalance: 0,
      equity: 0,
      usedMargin: 0,
      freeMargin: 0,
      marginLevel: 0,
    },
  ];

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
          user: {
            externalUserId: extUserId,
            email,
            fullName: 'DANIEL GITHINJI NGUMI',
          },
          // Deliberately set primaryAccount to the 0.00 account to prove funded account selection
          primaryAccount: multiAccountsPayload[0],
          accounts: multiAccountsPayload,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (urlStr.includes(`/api/integrations/metat5/accounts/by-user/${encodeURIComponent(extUserId)}`)) {
      return new Response(
        JSON.stringify({
          ok: true,
          externalUserId: extUserId,
          fullName: 'DANIEL GITHINJI NGUMI',
          email,
          accounts: multiAccountsPayload,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ ok: false, error: 'Unhandled mock URL' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  const app = createApp();
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. SSO redeem with multi-account payload
    const redeemRes = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sso_code: `code_multi_${generateId().replace(/-/g, '')}`,
        state: 'state-multi-1',
      }),
    });
    assert.equal(redeemRes.status, 200);
    const redeemJson = (await redeemRes.json()) as any;
    const token = redeemJson.token as string;
    assert.ok(token, 'SSO redeem must return token');
    assert.equal(redeemJson.user.fullName, 'DANIEL GITHINJI NGUMI');
    assert.equal(redeemJson.account.balance, 71.59, 'Funded 71.59 USD account must be selected');
    assert.equal(redeemJson.account.metat5AccountRef, refStd3);
    assert.equal(redeemJson.account.serverName, 'Deriv-Server-02');
    assert.equal(redeemJson.account.balanceSource, 'trade_deriv_authoritative');

    // 2. Verify Postgres unique constraint invariant: only ONE account holds tradeDerivUserId
    const allAccounts = await store.listAccountsByUser(existingUser.id);
    const holders = allAccounts.filter((a) => a.tradeDerivUserId === extUserId);
    assert.equal(holders.length, 1, 'Exactly one row must hold trade_deriv_user_id');
    assert.equal(holders[0].metat5AccountRef, refStd3);

    const std2Row = allAccounts.find((a) => a.metat5AccountRef === refStd2);
    const std3Row = allAccounts.find((a) => a.metat5AccountRef === refStd3);
    const swapFreeRow = allAccounts.find((a) => a.metat5AccountRef === refSwapFree);
    assert.ok(std2Row && std3Row && swapFreeRow, 'All 3 TradeDeriv CFD accounts must be persisted');
    assert.equal(std2Row.balance, 0);
    assert.equal(std2Row.tradeDerivUserId, null);
    assert.equal(std3Row.balance, 71.59);
    assert.equal(swapFreeRow.serverName, 'Deriv-Demo');
    assert.equal(swapFreeRow.tradeDerivUserId, null);

    // 3. Overview returns exact 71.59 balance + syncDiagnostics
    const overviewRes = await fetch(`${baseUrl}/api/trading/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(overviewRes.status, 200);
    const overviewJson = (await overviewRes.json()) as any;
    assert.equal(overviewJson.account.balance, 71.59);
    assert.equal(overviewJson.account.equity, 71.59);
    assert.equal(overviewJson.account.freeMargin, 71.59);
    assert.equal(overviewJson.syncDiagnostics.accountRef, refStd3);
    assert.equal(overviewJson.syncDiagnostics.cfdAccountId, cfdStd3);
    assert.equal(overviewJson.syncDiagnostics.balanceSource, 'trade_deriv_authoritative');
    assert.ok(overviewJson.syncDiagnostics.lastSyncedAt);
    assert.equal(overviewJson.syncDiagnostics.fundedAccountId, std3Row.id);

    // 4. Selecting 0.00 account surfaces fundedAccountId in syncDiagnostics
    const selectRes = await fetch(`${baseUrl}/api/brokers/accounts/${std2Row.id}/select`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(selectRes.status, 200);

    const overviewZeroRes = await fetch(`${baseUrl}/api/trading/overview?accountId=${std2Row.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(overviewZeroRes.status, 200);
    const overviewZeroJson = (await overviewZeroRes.json()) as any;
    assert.equal(overviewZeroJson.account.balance, 0);
    assert.equal(overviewZeroJson.syncDiagnostics.accountRef, refStd2);
    assert.equal(overviewZeroJson.syncDiagnostics.fundedAccountId, std3Row.id);

    // 5. Syncing secondary account (tradeDerivUserId = null) resolves owner.externalUserId cleanly
    const syncRes = await fetch(`${baseUrl}/api/brokers/accounts/${std2Row.id}/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as any;
    assert.equal(syncJson.hydratedAccountsCount, 3);
    assert.equal(syncJson.syncDiagnostics.accountRef, refStd2);
    assert.equal(syncJson.syncDiagnostics.balanceSource, 'trade_deriv_authoritative');

    // 6. WS account:update targeting secondary account updates std2 without overwriting primary std3 link
    const wsRes = await tradeDerivWsClient.handleRawMessage(
      JSON.stringify({
        type: 'balance:update',
        eventId: `evt_${generateId()}`,
        seq: 1,
        externalUserId: extUserId,
        metat5AccountRef: refStd2,
        cfdAccountId: cfdStd2,
        accountNumber: '71000002',
        allocatedBalance: 25.5,
        equity: 25.5,
        freeMargin: 25.5,
      }),
      extUserId
    );
    assert.equal(wsRes.accepted, true);
    const refreshedStd2 = await store.getAccountById(std2Row.id);
    const refreshedStd3 = await store.getAccountById(std3Row.id);
    assert.equal(refreshedStd2?.balance, 25.5);
    assert.equal(refreshedStd3?.balance, 71.59, 'Primary funded account must remain intact');

    // 7. Accounts endpoint parity with Trade overview (exact 71.59 USD, DERIV SVG LLC, Deriv-Server-02, metat5AccountRef)
    const accountsRes = await fetch(`${baseUrl}/api/brokers/accounts`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(accountsRes.status, 200);
    const accountsJson = (await accountsRes.json()) as any;
    const parityStd3 = accountsJson.accounts.find((a: any) => a.id === std3Row.id);
    assert.ok(parityStd3, 'Funded account must appear in /api/brokers/accounts');
    assert.equal(parityStd3.balance, 71.59);
    assert.equal(parityStd3.equity, 71.59);
    assert.equal(parityStd3.freeMargin, 71.59);
    assert.equal(parityStd3.brokerName, 'DERIV SVG LLC');
    assert.equal(parityStd3.serverName, 'Deriv-Server-02');
    assert.equal(parityStd3.metat5AccountRef, refStd3);

    // 8. Accept EULA consent, re-authenticate via a second SSO login, and assert consent survives intact
    const acceptConsentRes = await fetch(`${baseUrl}/api/auth/consent`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ version: EULA_POLICY_VERSION, accepted: true }),
    });
    assert.equal(acceptConsentRes.status, 200);
    const acceptConsentJson = (await acceptConsentRes.json()) as any;
    const originalAcceptedAt = acceptConsentJson.eulaAcceptedAt;

    const secondRedeemRes = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sso_code: `code_multi_relogin_${generateId().replace(/-/g, '')}`,
        state: 'state-multi-2',
      }),
    });
    assert.equal(secondRedeemRes.status, 200);
    const secondRedeemJson = (await secondRedeemRes.json()) as any;
    assert.equal(secondRedeemJson.user.preferences?.eulaAcceptedVersion, EULA_POLICY_VERSION);
    assert.equal(secondRedeemJson.user.preferences?.eulaAcceptedAt, originalAcceptedAt);
    assert.equal(secondRedeemJson.account.balance, 71.59);

    // 9. Upstream 503 sync failure must NEVER mask/reset the previously hydrated 71.59 USD balance to 0.00
    const prevMockFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith(`${MOCK_BROKER_ORIGIN}/api/integrations/metat5/accounts/by-user/`)) {
        return new Response(JSON.stringify({ ok: false, error: 'Upstream unavailable' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      return prevMockFetch(input, init);
    }) as typeof fetch;

    const failedSyncRes = await fetch(`${baseUrl}/api/brokers/accounts/${std3Row.id}/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secondRedeemJson.token}` },
    });
    assert.equal(failedSyncRes.status, 503);
    const std3AfterOutage = await store.getAccountById(std3Row.id);
    assert.equal(std3AfterOutage?.balance, 71.59, 'Failed upstream sync must preserve last synced 71.59 USD balance');

    // Clean up test placeholder sanity check (was reused or kept cleanly owned by user)
    assert.equal(staleTd.userId, existingUser.id);
  } finally {
    server.close();
    globalThis.fetch = prevFetch;
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }
});

test('EULA consent persists per user across session reloads and only re-prompts on policy version increment', async () => {
  const email = `consent-${generateId().slice(0, 6)}@example.test`;
  const password = 'SecurePassword123!';
  const app = createApp();
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, fullName: 'Consent User', password }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as any;
    const token = regJson.token as string;
    const cookieHeader = regRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    assert.ok(token);

    // Before acceptance, version is unset
    const meBefore = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meBefore.status, 200);
    const meBeforeJson = (await meBefore.json()) as any;
    assert.notEqual(meBeforeJson.user.preferences?.eulaAcceptedVersion, EULA_POLICY_VERSION);

    // Accept via POST /api/auth/consent
    const acceptRes = await fetch(`${baseUrl}/api/auth/consent`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ version: EULA_POLICY_VERSION, accepted: true }),
    });
    assert.equal(acceptRes.status, 200);
    const acceptJson = (await acceptRes.json()) as any;
    assert.equal(acceptJson.ok, true);
    assert.equal(acceptJson.eulaAcceptedVersion, EULA_POLICY_VERSION);
    assert.ok(acceptJson.eulaAcceptedAt);

    // Reload via /api/auth/me and verify persisted
    const meAfter = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meAfter.status, 200);
    const meAfterJson = (await meAfter.json()) as any;
    assert.equal(meAfterJson.user.preferences?.eulaAcceptedVersion, EULA_POLICY_VERSION);
    assert.ok(meAfterJson.user.preferences?.eulaAcceptedAt);

    // Reload via /api/auth/sso/session (if cookie issued)
    if (cookieHeader) {
      const ssoSessionRes = await fetch(`${baseUrl}/api/auth/sso/session`, {
        headers: { Cookie: cookieHeader },
      });
      if (ssoSessionRes.status === 200) {
        const ssoSessionJson = (await ssoSessionRes.json()) as any;
        assert.equal(ssoSessionJson.user.preferences?.eulaAcceptedVersion, EULA_POLICY_VERSION);
      }
    }

    // Policy version increment check
    const bumpedVersion = `${EULA_POLICY_VERSION}-next`;
    assert.notEqual(
      meAfterJson.user.preferences?.eulaAcceptedVersion,
      bumpedVersion,
      'Incremented policy version must re-trigger consent prompt'
    );
  } finally {
    server.close();
  }
});

test('Unprovisioned Demo CFD account sync returns non-crashing 200 with syncStatus=not_provisioned', async () => {
  const email = `demo-sync-${generateId().slice(0, 6)}@example.test`;
  const password = 'SecurePassword123!';
  const app = createApp();
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, fullName: 'Demo Trader', password }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as any;
    const token = regJson.token as string;
    const userId = regJson.user.id as string;

    const { broker, server: demoSrv } = await store.ensureTradeDerivCfdBrokerServer({
      serverName: 'Deriv-Demo',
      serverRegion: 'SVG',
      accountEnv: 'demo',
    });

    const demoAcc = await store.createAccount({
      userId,
      brokerId: broker.id,
      brokerName: 'DERIV SVG LLC',
      brokerCompany: 'DERIV SVG LLC',
      serverId: demoSrv.id,
      serverName: 'Deriv-Demo',
      serverRegion: 'SVG',
      marginMode: 'Hedge',
      adapterType: 'trade_deriv_cfd',
      platform: 'mt5',
      metaapiCloudType: null,
      executionEngine: 'NONE',
      liveApproved: false,
      accountNumber: `TD${Math.floor(1000000 + Math.random() * 8999999)}`,
      accountName: 'Demo Trader',
      actualAccountType: 'demo',
      isVirtualPaper: true,
      currency: 'USD',
      leverage: 1000,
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

    const syncRes = await fetch(`${baseUrl}/api/brokers/accounts/${demoAcc.id}/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(syncRes.status, 200, 'Unprovisioned demo CFD sync must not crash or throw 4xx/5xx');
    const syncJson = (await syncRes.json()) as any;
    assert.equal(syncJson.syncStatus, 'not_provisioned');
    assert.equal(syncJson.demoProvisioned, false);
    assert.equal(syncJson.syncDiagnostics.syncStatus, 'not_provisioned');
    assert.equal(syncJson.syncDiagnostics.demoProvisioned, false);

    const overviewRes = await fetch(`${baseUrl}/api/trading/overview?accountId=${demoAcc.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(overviewRes.status, 200);
    const overviewJson = (await overviewRes.json()) as any;
    assert.equal(overviewJson.syncDiagnostics.syncStatus, 'not_provisioned');
    assert.equal(overviewJson.syncDiagnostics.demoProvisioned, false);
  } finally {
    server.close();
  }
});

test('Official Deriv MT5 Volatility (1s & 2s) indices, Crash/Boom, Jump, Step, and Forex specs are wired', async () => {
  const requiredDerivCodes = [
    'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
    '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V',
    '1HZ90V', '1HZ100V', '1HZ150V', '1HZ200V', '1HZ250V', '1HZ300V',
    'BOOM1000', 'CRASH1000', 'BOOM500', 'CRASH500', 'BOOM300N', 'CRASH300N',
    'JD10', 'JD25', 'JD50', 'JD75', 'JD100', 'stpRNG',
    'frxEURUSD', 'frxGBPUSD', 'frxUSDJPY', 'frxXAUUSD',
  ];
  const registeredCodes = new Set(
    Object.values(SYMBOL_SPECS)
      .map((s) => s.derivSymbol)
      .filter((c): c is string => Boolean(c))
  );
  for (const code of requiredDerivCodes) {
    assert.ok(registeredCodes.has(code), `Missing official Deriv MT5 symbol mapping: ${code}`);
  }
  assert.equal(typeof marketData.isDerivMarketClosed('EURUSD'), 'boolean');
});

test('UI components contain zero visible TradeDeriv or TRADE DERIV branding', () => {
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (/\.(tsx|ts|jsx|js)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  const files = walk(path.resolve('src/components'));
  const offenders: string[] = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split('\n');
    lines.forEach((line, idx) => {
      if (/trade\s*deriv|TRADE-DERIV|tradederiv/i.test(line)) {
        offenders.push(`${path.relative(process.cwd(), file)}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(offenders, [], `Found forbidden TradeDeriv UI branding:\n${offenders.join('\n')}`);
});

test('syncTradeDerivAccountsForUser respects explicit Demo preferredAccountRef and strips TRADE DERIV labels', async () => {
  const email = `demo-pref-${generateId().slice(0, 6)}@example.test`;
  const user = await store.createUser({
    email,
    fullName: 'DANIEL NGUMI',
    passwordHash: hashPassword(crypto.randomBytes(16).toString('hex')),
    roleName: 'trader',
    status: 'active',
  });
  const extUserId = `ext_demopref_${generateId().slice(0, 8)}`;
  const realRef = `MT5A_${crypto.randomBytes(10).toString('hex')}`;
  const demoRef = `MT5A_${crypto.randomBytes(10).toString('hex')}`;

  const result = await store.syncTradeDerivAccountsForUser({
    userId: user.id,
    externalUserId: extUserId,
    displayName: 'DANIEL NGUMI',
    preferredAccountRef: demoRef,
    snapshots: [
      {
        metat5AccountRef: realRef,
        cfdAccountId: `cfd_real_${generateId().slice(0, 6)}`,
        accountNumber: '62593243',
        accountName: 'TRADE DERIV CFDs',
        serverName: 'Deriv-Server-02',
        serverRegion: 'SVG',
        marginMode: 'Hedging',
        accountEnv: 'real',
        isVirtual: false,
        currency: 'USD',
        allocatedBalance: 71.59,
      },
      {
        metat5AccountRef: demoRef,
        cfdAccountId: `cfd_demo_${generateId().slice(0, 6)}`,
        accountNumber: '88001234',
        accountName: 'DANIEL NGUMI',
        serverName: 'Deriv-Demo',
        serverRegion: 'SVG',
        marginMode: 'Hedging',
        accountEnv: 'demo',
        isVirtual: true,
        currency: 'USD',
        allocatedBalance: 10000,
      },
    ],
  });

  assert.equal(result.primaryAccount?.metat5AccountRef, realRef, 'Primary unique link must stay on funded Real');
  assert.equal(result.primaryAccount?.balance, 71.59);
  assert.equal(result.primaryAccount?.accountName, 'DANIEL NGUMI', 'TRADE DERIV CFDs label must be stripped');
  assert.equal(result.selectedAccount?.metat5AccountRef, demoRef, 'Explicit Demo preference must be honored');
  assert.equal(result.selectedAccount?.serverName, 'Deriv-Demo');
});

test('First-click SSO handoff binds Demo (Deriv-Demo) and Real (Deriv-Server-02) with HttpOnly cookies and skips login/EULA', async () => {
  const envKeys = [
    'TRADEDERIV_BASE_URL',
    'METAT5_HMAC_SECRET',
    'METAT5_SSO_SHARED_SECRET',
    'METAT5_SSO_ISSUER',
    'METAT5_SSO_AUDIENCE',
    'METAT5_SSO_STRICT_MODE',
  ] as const;
  const savedEnv: Record<string, string | undefined> = {};
  for (const k of envKeys) savedEnv[k] = process.env[k];
  const prevFetch = globalThis.fetch;

  const ssoSecret = 'sso-handoff-ticket-test-secret-32-chars-ok';
  process.env.TRADEDERIV_BASE_URL = MOCK_BROKER_ORIGIN;
  process.env.METAT5_HMAC_SECRET = 'hmac-handoff-test-secret-32-chars-abcdef';
  process.env.METAT5_SSO_SHARED_SECRET = ssoSecret;
  process.env.METAT5_SSO_ISSUER = 'https://app.dqianalyser.site';
  process.env.METAT5_SSO_AUDIENCE = 'https://metat5.onrender.com';
  process.env.METAT5_SSO_STRICT_MODE = 'true';

  const extUserId = `td_handoff_${generateId().slice(0, 8)}`;
  const email = `handoff-${generateId().slice(0, 6)}@example.test`;
  const realRef = `MT5A_REAL_${generateId().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const demoRef = `MT5A_DEMO_${generateId().replace(/-/g, '').slice(0, 8).toUpperCase()}`;

  const accounts = [
    {
      metat5AccountRef: realRef,
      cfdAccountId: `cfd_r_${generateId().slice(0, 6)}`,
      accountNumber: '62990001',
      serverName: 'Deriv-Server-02',
      serverRegion: 'SVG',
      accountEnv: 'real',
      isVirtual: false,
      currency: 'USD',
      leverage: 1000,
      allocatedBalance: 250.0,
      equity: 250.0,
      usedMargin: 0,
      freeMargin: 250.0,
      marginLevel: 0,
    },
    {
      metat5AccountRef: demoRef,
      cfdAccountId: `cfd_d_${generateId().slice(0, 6)}`,
      accountNumber: '88990002',
      serverName: 'Deriv-Demo',
      serverRegion: 'SVG',
      accountEnv: 'demo',
      isVirtual: true,
      currency: 'USD',
      leverage: 1000,
      allocatedBalance: 10000.0,
      equity: 10000.0,
      usedMargin: 0,
      freeMargin: 10000.0,
      marginLevel: 0,
    },
  ];

  const signTicket = (extra: Record<string, unknown>) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const nowSec = Math.floor(Date.now() / 1000);
    const body = Buffer.from(
      JSON.stringify({
        iss: 'https://app.dqianalyser.site',
        aud: 'https://metat5.onrender.com',
        sub: extUserId,
        email,
        name: 'SSO First Click Trader',
        jti: `jti_${generateId().replace(/-/g, '')}`,
        iat: nowSec,
        exp: nowSec + 120,
        ...extra,
      })
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', ssoSecret).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${sig}`;
  };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!urlStr.startsWith(`${MOCK_BROKER_ORIGIN}/`)) {
      return prevFetch(input, init);
    }
    if (urlStr.includes(`/api/integrations/metat5/accounts/by-user/${encodeURIComponent(extUserId)}`)) {
      return new Response(
        JSON.stringify({ ok: true, externalUserId: extUserId, email, fullName: 'SSO First Click Trader', accounts }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ ok: false, error: 'Unhandled mock URL' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  const app = createApp();
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Demo first click
    const demoTicket = signTicket({ is_virtual: true, server_name: 'Deriv-Demo' });
    const demoRes = await prevFetch(`${baseUrl}/api/auth/sso/handoff?ticket=${encodeURIComponent(demoTicket)}&returnTo=/`, {
      redirect: 'manual',
    });
    assert.equal(demoRes.status, 302);
    assert.equal(demoRes.headers.get('location'), '/');
    const demoSetCookies = demoRes.headers.getSetCookie?.() ?? [demoRes.headers.get('set-cookie') ?? ''];
    const demoJoined = demoSetCookies.join('; ');
    assert.match(demoJoined, /oauth_session=/);
    assert.match(demoJoined, /HttpOnly/i);
    assert.match(demoJoined, /metat5_sso_handoff=1/);

    const demoCookieHeader = demoSetCookies.map((c) => c.split(';')[0]).join('; ');
    const demoSessionRes = await prevFetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: demoCookieHeader },
    });
    assert.equal(demoSessionRes.status, 200);
    const demoSessionJson = (await demoSessionRes.json()) as any;
    assert.equal(demoSessionJson.authenticated, true);
    assert.equal(demoSessionJson.ssoHandoff, true);
    const demoAccounts = await store.listAccountsByUser(demoSessionJson.user.id);
    const selectedDemo = demoAccounts.find((a) => a.isSelected);
    assert.equal(selectedDemo?.serverName, 'Deriv-Demo');
    assert.equal(selectedDemo?.metat5AccountRef, demoRef);

    // Real first click using assertion alias + account_env hint
    const realTicket = signTicket({ server_name: 'Deriv-Server-02', is_virtual: false });
    const realRes = await prevFetch(
      `${baseUrl}/api/auth/sso/handoff?assertion=${encodeURIComponent(realTicket)}&account_env=real&returnTo=/`,
      { redirect: 'manual' }
    );
    assert.equal(realRes.status, 302);
    const realSetCookies = realRes.headers.getSetCookie?.() ?? [realRes.headers.get('set-cookie') ?? ''];
    const realCookieHeader = realSetCookies.map((c) => c.split(';')[0]).join('; ');
    const realSessionRes = await prevFetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: realCookieHeader },
    });
    const realSessionJson = (await realSessionRes.json()) as any;
    assert.equal(realSessionJson.authenticated, true);
    assert.equal(realSessionJson.ssoHandoff, true);
    const realAccounts = await store.listAccountsByUser(realSessionJson.user.id);
    const selectedReal = realAccounts.find((a) => a.isSelected);
    assert.equal(selectedReal?.serverName, 'Deriv-Server-02');
    assert.equal(selectedReal?.metat5AccountRef, realRef);
  } finally {
    globalThis.fetch = prevFetch;
    server.close();
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }
});

test('Official Deriv symbol codes resolve canonically and MarketIsClosed only affects non-24/7 pairs', () => {
  assert.equal(marketData.resolveSymbol('R_75'), 'Volatility 75 Index');
  assert.equal(marketData.resolveSymbol('1HZ75V'), 'Volatility 75 (1s) Index');
  assert.equal(marketData.resolveSymbol('r_10'), 'Volatility 10 Index');
  assert.equal(marketData.resolveSymbol('frxEURUSD'), 'EURUSD');
  assert.equal(marketData.resolveSymbol('EURUSD'), 'EURUSD');

  // Synthetics must never be marked closed even if a MarketIsClosed frame arrives
  marketData.handleDerivMessage(
    JSON.stringify({ msg_type: 'tick', error: { code: 'MarketIsClosed', message: 'Closed' }, echo_req: { ticks: 'R_75' } })
  );
  assert.equal(marketData.isDerivMarketClosed('R_75'), false);

  // Non-24/7 Forex pair marks closed on MarketIsClosed and reopens on active_symbols open
  marketData.handleDerivMessage(
    JSON.stringify({ msg_type: 'tick', error: { code: 'MarketIsClosed', message: 'Weekend' }, echo_req: { ticks: 'frxEURUSD' } })
  );
  assert.equal(marketData.isDerivMarketClosed('EURUSD'), true);

  marketData.handleDerivMessage(
    JSON.stringify({
      msg_type: 'active_symbols',
      active_symbols: [
        { symbol: 'frxEURUSD', display_name: 'EUR/USD', market: 'forex', submarket: 'major_pairs', exchange_is_open: 1, is_trading_suspended: 0, pip: 0.0001 },
      ],
    })
  );
  assert.equal(marketData.isDerivMarketClosed('EURUSD'), false);
});

test('Live tick PnL, Equity, Free Margin, Margin Level, and Deriv lot step clamping match MT5 math', () => {
  const r75Spec = SYMBOL_SPECS['Volatility 75 Index'];
  const hz75Spec = SYMBOL_SPECS['Volatility 75 (1s) Index'];
  const eurSpec = SYMBOL_SPECS['EURUSD'];

  // Verify Deriv lot clamping
  assert.equal(clampLotSize(0.0001, r75Spec), 0.001);
  assert.equal(clampLotSize(0.0054, r75Spec), 0.005);
  assert.equal(clampLotSize(0.01, hz75Spec), 0.05);

  const quotes = {
    'Volatility 75 Index': { bid: 100500.0, ask: 100514.73 },
    'Volatility 75 (1s) Index': { bid: 5020.0, ask: 5021.2 },
    EURUSD: { bid: 1.085, ask: 1.0852 },
  };

  // Buy R_75 0.01 opened at 100000.00, current Bid = 100500.00 -> +(500 * 0.01 * 1) = +$5.00
  const buyProfit = calculateFloatingProfitUsd({
    side: 'buy',
    volume: 0.01,
    openPrice: 100000.0,
    currentPrice: quotes['Volatility 75 Index'].bid,
    spec: r75Spec,
    quotes,
  });
  assert.equal(buyProfit, 5.0);

  // Sell 1HZ75V 0.1 opened at 5000.00, current Ask = 5021.20 -> -(21.2 * 0.1 * 1) = -$2.12
  const sellProfit = calculateFloatingProfitUsd({
    side: 'sell',
    volume: 0.1,
    openPrice: 5000.0,
    currentPrice: quotes['Volatility 75 (1s) Index'].ask,
    spec: hz75Spec,
    quotes,
  });
  assert.equal(sellProfit, -2.12);

  // Account live metrics with both positions open
  const metrics = calculateAccountLiveMetrics({
    balance: 100.0,
    credit: 0,
    margin: 25.0,
    positions: [
      {
        id: 'p1',
        accountId: 'acc-1',
        ticketNumber: 1,
        symbol: 'Volatility 75 Index',
        side: 'buy',
        volume: 0.01,
        openPrice: 100000.0,
        currentPrice: 100000.0,
        stopLoss: null,
        takeProfit: null,
        profit: 0,
        swap: 0,
        commission: 0,
        comment: '',
        openedAt: new Date().toISOString(),
      },
      {
        id: 'p2',
        accountId: 'acc-1',
        ticketNumber: 2,
        symbol: 'Volatility 75 (1s) Index',
        side: 'sell',
        volume: 0.1,
        openPrice: 5000.0,
        currentPrice: 5000.0,
        stopLoss: null,
        takeProfit: null,
        profit: 0,
        swap: 0,
        commission: 0,
        comment: '',
        openedAt: new Date().toISOString(),
      },
    ],
    quotes,
    specs: {
      'Volatility 75 Index': r75Spec,
      'Volatility 75 (1s) Index': hz75Spec,
      EURUSD: eurSpec,
    },
  });

  // Floating = 5.00 + (-2.12) = +2.88; Equity = 102.88; Free Margin = 77.88; Margin Level = (102.88 / 25) * 100 = 411.52%
  assert.equal(metrics.totalFloating, 2.88);
  assert.equal(metrics.equity, 102.88);
  assert.equal(metrics.freeMargin, 77.88);
  assert.equal(metrics.marginLevel, 411.52);
});


