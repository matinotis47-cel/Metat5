import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createApp } from '../server/app.ts';
import { generateId } from '../server/services/crypto.ts';
import { AccountOwnershipMismatchError, store } from '../server/services/store.ts';

const MOCK_BROKER_ORIGIN = 'https://tradederiv-isolation-test.example';

function signHs256Jwt(payload: Record<string, unknown>, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function extractCookieValue(setCookies: string[], cookieName: string): string | null {
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0] ?? '';
    const eq = firstPart.indexOf('=');
    if (eq <= 0) continue;
    const name = firstPart.slice(0, eq).trim();
    const val = firstPart.slice(eq + 1).trim();
    if (name === cookieName && val && !/max-age=0/i.test(raw)) {
      return val;
    }
  }
  return null;
}

test('Cross-user account isolation: session revocation, 1:1 SSO account scoping, and HTTP 403 ACCOUNT_OWNERSHIP_MISMATCH', async () => {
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

  const ssoSecret = 'sso-isolation-secret-key-min-32-chars-xyz';
  process.env.TRADEDERIV_BASE_URL = MOCK_BROKER_ORIGIN;
  process.env.TRADE_DERIV_API_BASE_URL = MOCK_BROKER_ORIGIN;
  process.env.METAT5_HMAC_SECRET = 'hmac-isolation-secret-key-min-32-chars-987';
  process.env.METAT5_SERVICE_KEY_ID = 'metat5-primary';
  process.env.METAT5_SSO_SHARED_SECRET = ssoSecret;
  process.env.METAT5_SSO_ISSUER = 'https://app.dqianalyser.site';
  process.env.METAT5_SSO_AUDIENCE = 'https://metat5.onrender.com';
  process.env.METAT5_SSO_STRICT_MODE = 'true';
  process.env.TRADE_DERIV_EXECUTION_MODE = 'authoritative';

  const suffix = generateId().replace(/-/g, '').slice(0, 8).toUpperCase();
  const tdUserA = `td_user_a_${suffix}`;
  const tdUserB = `td_user_b_${suffix}`;
  const emailA = `user_a_${suffix.toLowerCase()}@tradederiv.test`;
  const emailB = `user_b_${suffix.toLowerCase()}@tradederiv.test`;
  const refA1 = `MT5A_A1_${suffix}`;
  const refB1 = `MT5A_B1_${suffix}`;
  const cfdA1 = `cfd_a1_${suffix}`;
  const cfdB1 = `cfd_b1_${suffix}`;
  const acctNumA1 = `8100${suffix.slice(0, 4)}`;
  const acctNumB1 = `9200${suffix.slice(0, 4)}`;

  // Mock TradeDeriv S2S endpoints
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith(MOCK_BROKER_ORIGIN)) {
      const parsedUrl = new URL(urlStr);
      const acctA = {
        metat5AccountRef: refA1,
        cfdAccountId: cfdA1,
        accountNumber: acctNumA1,
        accountName: 'Trader Alpha Real',
        serverName: 'Deriv-Server-02',
        serverRegion: 'SVG',
        accountEnv: 'real',
        isVirtual: false,
        currency: 'USD',
        leverage: 500,
        allocatedBalance: 420.5,
        equity: 420.5,
        usedMargin: 0,
        freeMargin: 420.5,
      };
      const acctB = {
        metat5AccountRef: refB1,
        cfdAccountId: cfdB1,
        accountNumber: acctNumB1,
        accountName: 'Trader Beta Real',
        serverName: 'Deriv-Server-02',
        serverRegion: 'SVG',
        accountEnv: 'real',
        isVirtual: false,
        currency: 'USD',
        leverage: 100,
        allocatedBalance: 55.25,
        equity: 55.25,
        usedMargin: 0,
        freeMargin: 55.25,
      };
      if (parsedUrl.pathname === '/api/integrations/metat5/sso/redeem') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        const code = String(body.sso_code ?? body.ssoCode ?? '');
        const stateEcho = String(body.state ?? '');
        const baseEnvelope = {
          iss: 'https://app.dqianalyser.site',
          aud: 'https://metat5.onrender.com',
          state: stateEcho,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        };
        if (code === `code_a_${suffix}`) {
          return new Response(
            JSON.stringify({
              ...baseEnvelope,
              user: { externalUserId: tdUserA, email: emailA, fullName: 'Trader Alpha' },
              account: acctA,
              accounts: [acctA],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (code === `code_b_${suffix}`) {
          return new Response(
            JSON.stringify({
              ...baseEnvelope,
              user: { externalUserId: tdUserB, email: emailB, fullName: 'Trader Beta' },
              account: acctB,
              accounts: [acctB],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (code === `code_b_steal_${suffix}`) {
          return new Response(
            JSON.stringify({
              ...baseEnvelope,
              user: { externalUserId: tdUserB, email: emailB, fullName: 'Trader Beta' },
              account: { ...acctA },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }
      if (parsedUrl.pathname.includes('/accounts/by-user/')) {
        const ext = decodeURIComponent(parsedUrl.pathname.split('/accounts/by-user/')[1] ?? '');
        if (ext === tdUserA) {
          return new Response(JSON.stringify({ account: acctA, accounts: [acctA] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (ext === tdUserB) {
          return new Response(JSON.stringify({ account: acctB, accounts: [acctB] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      if (parsedUrl.pathname.includes('/accounts/')) {
        if (parsedUrl.pathname.includes(encodeURIComponent(refA1)) || parsedUrl.pathname.includes(refA1)) {
          return new Response(JSON.stringify({ account: acctA, accounts: [acctA] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (parsedUrl.pathname.includes(encodeURIComponent(refB1)) || parsedUrl.pathname.includes(refB1)) {
          return new Response(JSON.stringify({ account: acctB, accounts: [acctB] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return prevFetch(input as any, init);
  }) as typeof fetch;

  const app = createApp();
  const server = app.listen(0);
  const address = server.address();
  assert(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // (a) User A logs in via SSO and binds MT5A_A1 ($420.50)
    const redeemA = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: `code_a_${suffix}`, state: 'state_a' }),
    });
    const rawRedeemA = await redeemA.text();
    assert.equal(redeemA.status, 200, `Expected 200 from redeemA, got ${redeemA.status}: ${rawRedeemA}`);
    const dataA = JSON.parse(rawRedeemA) as any;
    const cookieA = extractCookieValue(redeemA.headers.getSetCookie(), 'oauth_session');
    assert(cookieA, 'User A must receive oauth_session cookie');
    assert.equal(dataA.account.metat5AccountRef, refA1);
    assert.equal(dataA.account.balance, 420.5);
    const userAAccountId = dataA.account.id as string;
    const userAId = dataA.user.id as string;

    // (b) User B logs in via SSO on the same browser sending User A's cookie
    const redeemB = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `oauth_session=${cookieA}`,
      },
      body: JSON.stringify({ sso_code: `code_b_${suffix}`, state: 'state_b' }),
    });
    assert.equal(redeemB.status, 200);
    const dataB = (await redeemB.json()) as any;
    const cookieB = extractCookieValue(redeemB.headers.getSetCookie(), 'oauth_session');
    assert(cookieB, 'User B must receive a fresh oauth_session cookie');
    assert.notEqual(cookieB, cookieA, 'User B must not reuse User A cookie');
    assert.equal(dataB.account.metat5AccountRef, refB1);
    assert.equal(dataB.account.balance, 55.25);
    assert.notEqual(dataB.account.id, userAAccountId);
    const userBId = dataB.user.id as string;
    const tokenB = dataB.token as string;

    // User A's old session cookie must be revoked immediately on switch
    const oldSessionCheck = await fetch(`${baseUrl}/api/auth/sso/session`, {
      headers: { Cookie: `oauth_session=${cookieA}` },
    });
    const oldSessionJson = (await oldSessionCheck.json()) as any;
    assert.equal(oldSessionJson.authenticated, false, 'Previous user session cookie must be revoked on SSO switch');

    // User B lists accounts — receives ONLY User B's account, never MT5A_A1 or $420.50
    const accountsBRes = await fetch(`${baseUrl}/api/brokers/accounts`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(accountsBRes.status, 200);
    const accountsBJson = (await accountsBRes.json()) as any;
    assert.equal(accountsBJson.accounts.length, 1);
    assert.equal(accountsBJson.accounts[0].metat5AccountRef, refB1);
    assert.equal(accountsBJson.accounts[0].balance, 55.25);
    assert.ok(
      accountsBJson.accounts.every((a: any) => a.metat5AccountRef !== refA1 && a.id !== userAAccountId),
      'User B must never see User A account'
    );

    // (c1) User B attempting GET /api/trading/overview?accountId=<UserA_AccountId> receives HTTP 403
    const overviewCross = await fetch(
      `${baseUrl}/api/trading/overview?accountId=${encodeURIComponent(userAAccountId)}`,
      { headers: { Authorization: `Bearer ${tokenB}` } }
    );
    assert.equal(overviewCross.status, 403);
    const overviewCrossJson = (await overviewCross.json()) as any;
    assert.equal(overviewCrossJson.code, 'ACCOUNT_OWNERSHIP_MISMATCH');

    // (c2) User B attempting POST /api/brokers/accounts/<UserA_AccountId>/select & /sync receives HTTP 403
    const selectCross = await fetch(`${baseUrl}/api/brokers/accounts/${userAAccountId}/select`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(selectCross.status, 403);
    assert.equal(((await selectCross.json()) as any).code, 'ACCOUNT_OWNERSHIP_MISMATCH');

    const syncCross = await fetch(`${baseUrl}/api/brokers/accounts/${userAAccountId}/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(syncCross.status, 403);
    assert.equal(((await syncCross.json()) as any).code, 'ACCOUNT_OWNERSHIP_MISMATCH');

    // (c3) User B attempting to bind User A's MT5A_A1 via SSO redeem receives HTTP 403 ACCOUNT_OWNERSHIP_MISMATCH
    const stealRedeem = await fetch(`${baseUrl}/api/auth/sso/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sso_code: `code_b_steal_${suffix}`, state: 'state_steal' }),
    });
    assert.equal(stealRedeem.status, 403);
    assert.equal(((await stealRedeem.json()) as any).code, 'ACCOUNT_OWNERSHIP_MISMATCH');

    // (c4) Store-level guard: User B attempting to bind MT5A_A1 via signed SSO exchange rejects with 403
    const nowSec = Math.floor(Date.now() / 1000);
    const stealAssertion = signHs256Jwt(
      {
        iss: 'https://app.dqianalyser.site',
        aud: 'https://metat5.onrender.com',
        jti: `jti_steal_${suffix}`,
        sub: tdUserB,
        email: emailB,
        name: 'Trader Beta',
        metat5_account_ref: refA1,
        iat: nowSec,
        exp: nowSec + 60,
      },
      ssoSecret
    );
    const stealExchange = await fetch(`${baseUrl}/api/auth/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assertion: stealAssertion }),
    });
    assert.equal(stealExchange.status, 403);
    assert.equal(((await stealExchange.json()) as any).code, 'ACCOUNT_OWNERSHIP_MISMATCH');

    // (c5) Direct store-level ownership assertions: selectAccount, syncTradeDerivAccountsForUser, ensureTradeDerivCfdAccountForUser
    const crossSelectResult = await store.selectAccount(userBId, userAAccountId);
    assert.equal(crossSelectResult, undefined, 'selectAccount must refuse cross-user account IDs');
    const userBAccountsAfter = await store.listAccountsByUser(userBId);
    assert.equal(userBAccountsAfter[0]?.isSelected, true, 'User B selection must remain intact');

    await assert.rejects(
      () =>
        store.ensureTradeDerivCfdAccountForUser({
          userId: userBId,
          externalUserId: tdUserB,
          displayName: 'Trader Beta',
          metat5AccountRef: refA1,
          cfdAccountId: cfdA1,
        }),
      (err: unknown) => err instanceof AccountOwnershipMismatchError && err.code === 'ACCOUNT_OWNERSHIP_MISMATCH'
    );

    await assert.rejects(
      () =>
        store.syncTradeDerivAccountsForUser({
          userId: userBId,
          externalUserId: tdUserB,
          displayName: 'Trader Beta',
          snapshots: [
            {
              metat5AccountRef: refA1,
              cfdAccountId: cfdA1,
              accountNumber: acctNumA1,
              allocatedBalance: 420.5,
            },
          ],
        }),
      (err: unknown) => err instanceof AccountOwnershipMismatchError && err.code === 'ACCOUNT_OWNERSHIP_MISMATCH'
    );

    // Confirm User A's account row remains completely intact & owned by User A
    const userAAccountFinal = await store.getAccountById(userAAccountId);
    assert(userAAccountFinal);
    assert.equal(userAAccountFinal.userId, userAId);
    assert.equal(userAAccountFinal.tradeDerivUserId, tdUserA);
    assert.equal(userAAccountFinal.metat5AccountRef, refA1);
    assert.equal(userAAccountFinal.balance, 420.5);
  } finally {
    server.close();
    globalThis.fetch = prevFetch;
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }
});
