/**
 * Canonical environment-variable resolution and non-secret startup validation
 * for METAT5 + TRADE DERIV production integration.
 *
 * Never logs or exposes secret values. Resolves definitive production names
 * (TRADEDERIV_BASE_URL, TRADEDERIV_WS_URL, TRADEDERIV_AUTH_LOGIN_PATH,
 * METAT5_HMAC_SECRET, METAT5_SERVICE_KEY_ID, METAT5_SSO_SHARED_SECRET)
 * alongside backward-compatible legacy aliases with explicit conflict warnings.
 */

export const DEFAULT_TRADE_DERIV_AUTH_LOGIN_PATH =
  '/api/integrations/metat5/auth/verify-credentials';
export const DEFAULT_TRADE_DERIV_STREAM_TOKEN_PATH =
  '/api/integrations/metat5/stream/token';

export interface ResolvedSsoConfig {
  metat5Url: string | null;
  issuer: string | null;
  audience: string | null;
  sharedSecret: string | null;
  sharedSecretConfigured: boolean;
  ticketTtlSeconds: number;
  strictMode: boolean;
}

export interface SecretSeparationStatus {
  hmacSecretConfigured: boolean;
  s2sSecretConfigured: boolean;
  ssoSecretConfigured: boolean;
  hmacDistinctFromSso: boolean | null;
  hmacDistinctFromS2s: boolean | null;
  ssoDistinctFromS2s: boolean | null;
}

export interface IntegrationConfigReport {
  ok: boolean;
  strictMode: boolean;
  missingRequired: string[];
  warnings: string[];
  configured: {
    database: boolean;
    authSecret: boolean;
    encryptionKey: boolean;
    metat5Url: boolean;
    ssoSharedSecret: boolean;
    ssoIssuer: boolean;
    ssoAudience: boolean;
    tradeDerivBaseUrl: boolean;
    tradeDerivApiBaseUrl: boolean;
    tradeDerivWsUrl: boolean;
    hmacSecret: boolean;
    serviceKeyId: boolean;
    tradeDerivS2SSecret: boolean;
    directBrokerLogin: boolean;
    derivWsUrl: boolean;
  };
  secretSeparation: SecretSeparationStatus;
  authLoginPath: string | null;
  streamTokenPath: string;
  serviceKeyId: string;
  actionableDiagnostics: Array<{ key: string; severity: 'error' | 'warning'; message: string }>;
  ticketTtlSeconds: number;
  brokerAuthority: 'trade_deriv';
  executionMode: 'broker_authoritative' | 'local_internal';
  autoGrantDemoCapital: boolean;
}

export function resolveMetat5Url(): string | null {
  const raw = (process.env.METAT5_URL || process.env.APP_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveSsoConfig(): ResolvedSsoConfig {
  const metat5Url = resolveMetat5Url();
  const issuer =
    (process.env.METAT5_SSO_ISSUER || process.env.TRADE_DERIV_SSO_ISSUER || '').trim() || null;
  const audience =
    (process.env.METAT5_SSO_AUDIENCE || process.env.TRADE_DERIV_SSO_AUDIENCE || '').trim() || null;
  const sharedSecret =
    (process.env.METAT5_SSO_SHARED_SECRET || process.env.TRADE_DERIV_SSO_JWT_SECRET || '').trim() ||
    null;
  const rawTtl = Number(process.env.METAT5_SSO_TICKET_TTL_SEC || 120);
  const ticketTtlSeconds =
    Number.isFinite(rawTtl) && rawTtl >= 15 ? Math.min(120, Math.floor(rawTtl)) : 120;
  const strictMode =
    process.env.NODE_ENV === 'production' || process.env.STRICT_SSO_VALIDATION === 'true';

  return {
    metat5Url,
    issuer,
    audience,
    sharedSecret,
    sharedSecretConfigured: Boolean(sharedSecret && sharedSecret.length >= 16),
    ticketTtlSeconds,
    strictMode,
  };
}

function isSafeRelativeApiPath(raw: string): boolean {
  if (!raw.startsWith('/')) return false;
  if (raw.includes('://') || raw.startsWith('//')) return false;
  if (/\s/.test(raw)) return false;
  return true;
}

function isSafeWssEndpoint(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'wss:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.search && /(secret|token|signature|sig|key|password)=/i.test(parsed.search)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function validateIntegrationConfig(): IntegrationConfigReport {
  const sso = resolveSsoConfig();
  const isProd = process.env.NODE_ENV === 'production';
  const database = Boolean(
    (
      process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      ''
    ).trim()
  );
  const authSecretRaw = (process.env.AUTH_SECRET || process.env.JWT_SECRET || '').trim();
  const authSecret = authSecretRaw.length >= 16;
  const encryptionKey = Boolean(
    (process.env.ENCRYPTION_KEY || process.env.CREDENTIALS_ENCRYPTION_KEY || '').trim()
  );

  // Base URL resolution: definitive TRADEDERIV_BASE_URL, legacy TRADE_DERIV_API_BASE_URL
  const baseUrlPrimary = (process.env.TRADEDERIV_BASE_URL || '').trim();
  const baseUrlLegacy = (process.env.TRADE_DERIV_API_BASE_URL || '').trim();
  const effectiveBaseUrl = baseUrlPrimary || baseUrlLegacy;
  const tradeDerivBaseUrl = Boolean(effectiveBaseUrl);

  // WebSocket URL resolution: definitive TRADEDERIV_WS_URL
  const wsUrlRaw = (process.env.TRADEDERIV_WS_URL || '').trim();
  const tradeDerivWsUrlValid = !wsUrlRaw || isSafeWssEndpoint(wsUrlRaw);
  const tradeDerivWsUrl = Boolean(wsUrlRaw && tradeDerivWsUrlValid);

  // Distinct secrets (never silently merge unrelated credentials)
  const hmacSecretRaw = (process.env.METAT5_HMAC_SECRET || '').trim();
  const s2sSecretRaw = (process.env.TRADE_DERIV_S2S_SECRET || '').trim();
  const ssoSecretRaw = sso.sharedSecret || '';

  const hmacSecretConfigured = hmacSecretRaw.length >= 16;
  const s2sSecretConfigured = s2sSecretRaw.length >= 16;
  const anyBrokerAuthSecret = hmacSecretConfigured || s2sSecretConfigured;

  const serviceKeyIdPrimary = (process.env.METAT5_SERVICE_KEY_ID || '').trim();
  const serviceKeyIdLegacy = (process.env.TRADE_DERIV_S2S_KEY_ID || '').trim();
  const serviceKeyIdConfigured = Boolean(serviceKeyIdPrimary || serviceKeyIdLegacy);
  const serviceKeyId = serviceKeyIdPrimary || serviceKeyIdLegacy || 'metat5-primary';

  // Direct login path: definitive TRADEDERIV_AUTH_LOGIN_PATH -> legacy TRADE_DERIV_AUTH_LOGIN_PATH -> confirmed contract default
  const authLoginPrimary = process.env.TRADEDERIV_AUTH_LOGIN_PATH?.trim() || '';
  const authLoginLegacy = process.env.TRADE_DERIV_AUTH_LOGIN_PATH?.trim() || '';
  const explicitAuthLoginRaw = authLoginPrimary || authLoginLegacy;
  const authLoginPathValid =
    !explicitAuthLoginRaw || isSafeRelativeApiPath(explicitAuthLoginRaw);
  const authLoginPath = authLoginPathValid
    ? explicitAuthLoginRaw || DEFAULT_TRADE_DERIV_AUTH_LOGIN_PATH
    : null;

  const streamTokenRaw = process.env.TRADEDERIV_STREAM_TOKEN_PATH?.trim() || '';
  const streamTokenPath =
    streamTokenRaw && isSafeRelativeApiPath(streamTokenRaw)
      ? streamTokenRaw
      : DEFAULT_TRADE_DERIV_STREAM_TOKEN_PATH;

  const eventsPathRaw = process.env.TRADE_DERIV_EVENTS_PATH?.trim() || '';
  const eventsPathValid = !eventsPathRaw || isSafeRelativeApiPath(eventsPathRaw);

  const directBrokerLogin = tradeDerivBaseUrl && anyBrokerAuthSecret && Boolean(authLoginPath);
  const rawExecMode = process.env.TRADE_DERIV_EXECUTION_MODE?.trim().toLowerCase() || '';
  const executionMode: 'broker_authoritative' | 'local_internal' =
    rawExecMode === 'local_internal' && !isProd ? 'local_internal' : 'broker_authoritative';

  const derivWsUrlRaw = (process.env.DERIV_WS_URL || '').trim();
  const derivWsUrl = derivWsUrlRaw.startsWith('wss://');
  const autoGrantDemoCapital = process.env.AUTO_GRANT_DEMO_CAPITAL === 'true';

  const secretSeparation: SecretSeparationStatus = {
    hmacSecretConfigured,
    s2sSecretConfigured,
    ssoSecretConfigured: sso.sharedSecretConfigured,
    hmacDistinctFromSso:
      hmacSecretRaw && ssoSecretRaw ? hmacSecretRaw !== ssoSecretRaw : null,
    hmacDistinctFromS2s:
      hmacSecretRaw && s2sSecretRaw ? hmacSecretRaw !== s2sSecretRaw : null,
    ssoDistinctFromS2s:
      ssoSecretRaw && s2sSecretRaw ? ssoSecretRaw !== s2sSecretRaw : null,
  };

  const missingRequired: string[] = [];
  const warnings: string[] = [];
  const actionableDiagnostics: Array<{ key: string; severity: 'error' | 'warning'; message: string }> = [];

  if (!database) {
    missingRequired.push('DATABASE_URL');
    actionableDiagnostics.push({
      key: 'DATABASE_URL',
      severity: 'error',
      message:
        'Set PostgreSQL connection string (Neon/Render). Without it, sessions and accounts fall back to ephemeral local storage.',
    });
  }
  if (!authSecret) {
    missingRequired.push('AUTH_SECRET');
    actionableDiagnostics.push({
      key: 'AUTH_SECRET',
      severity: 'error',
      message:
        'Set AUTH_SECRET (min 16 chars; 32+ bytes recommended). When unset, an ephemeral key is generated on every restart, invalidating all active sessions.',
    });
    warnings.push(
      'AUTH_SECRET is unset or shorter than 16 chars; sessions will be invalidated on every server restart or Render spin-down.'
    );
  }
  if (!encryptionKey) {
    missingRequired.push('ENCRYPTION_KEY');
    actionableDiagnostics.push({
      key: 'ENCRYPTION_KEY',
      severity: 'error',
      message:
        'Set ENCRYPTION_KEY (32-byte secret). Required to encrypt/decrypt persisted broker credentials across restarts.',
    });
  }
  if (!sso.metat5Url) {
    missingRequired.push('METAT5_URL');
    actionableDiagnostics.push({
      key: 'METAT5_URL',
      severity: 'error',
      message:
        'Set METAT5_URL to the canonical origin (e.g. https://metat5.onrender.com) for secure cookies, CSRF Origin checks, and SSO callbacks.',
    });
  }
  if (!sso.sharedSecretConfigured) {
    missingRequired.push('METAT5_SSO_SHARED_SECRET');
    actionableDiagnostics.push({
      key: 'METAT5_SSO_SHARED_SECRET',
      severity: 'error',
      message:
        'Set METAT5_SSO_SHARED_SECRET (min 16 chars) matching TRADE DERIV SSO signing secret; SSO ticket assertions fail closed until set.',
    });
  }
  if (!sso.issuer) {
    missingRequired.push('METAT5_SSO_ISSUER');
    actionableDiagnostics.push({
      key: 'METAT5_SSO_ISSUER',
      severity: 'error',
      message:
        'Set METAT5_SSO_ISSUER to the exact TRADE DERIV issuer URL (e.g. https://app.dqianalyser.site).',
    });
  }
  if (!sso.audience) {
    missingRequired.push('METAT5_SSO_AUDIENCE');
    actionableDiagnostics.push({
      key: 'METAT5_SSO_AUDIENCE',
      severity: 'error',
      message:
        'Set METAT5_SSO_AUDIENCE to the exact METAT5 audience URL (e.g. https://metat5.onrender.com).',
    });
  }
  if (!tradeDerivBaseUrl) {
    missingRequired.push('TRADEDERIV_BASE_URL');
    actionableDiagnostics.push({
      key: 'TRADEDERIV_BASE_URL',
      severity: 'error',
      message:
        'Set TRADEDERIV_BASE_URL=https://app.dqianalyser.site. All CFD execution, direct login, and account sync fail closed (503) without it.',
    });
  }
  if (!hmacSecretConfigured) {
    missingRequired.push('METAT5_HMAC_SECRET');
    actionableDiagnostics.push({
      key: 'METAT5_HMAC_SECRET',
      severity: 'error',
      message:
        'Set METAT5_HMAC_SECRET (min 16 chars) matching TRADE DERIV METAT5_HMAC_SECRET for v1= HMAC-SHA256 broker requests and stream JWT verification.',
    });
  }
  if (!serviceKeyIdConfigured) {
    const msg =
      'METAT5_SERVICE_KEY_ID is unset; defaulting to "metat5-primary". Set explicitly to match TRADE DERIV.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'METAT5_SERVICE_KEY_ID', severity: 'warning', message: msg });
  }
  if (!wsUrlRaw) {
    const msg =
      'TRADEDERIV_WS_URL is unset; authenticated broker account event streaming (/ws/metat5) is disabled. Set TRADEDERIV_WS_URL=wss://app.dqianalyser.site/ws/metat5.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADEDERIV_WS_URL', severity: 'warning', message: msg });
  } else if (!tradeDerivWsUrlValid) {
    const msg =
      'TRADEDERIV_WS_URL must use wss:// with no embedded credentials or query-string secrets; broker WebSocket client is disabled.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADEDERIV_WS_URL', severity: 'warning', message: msg });
  }
  if (!s2sSecretConfigured) {
    const msg =
      'TRADE_DERIV_S2S_SECRET is unset. Keep it distinct from METAT5_HMAC_SECRET and METAT5_SSO_SHARED_SECRET if TRADE DERIV sends legacy S2S webhooks signed with a separate secret.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADE_DERIV_S2S_SECRET', severity: 'warning', message: msg });
  }

  // Conflict & legacy alias warnings
  if (baseUrlPrimary && baseUrlLegacy && baseUrlPrimary !== baseUrlLegacy) {
    const msg =
      'TRADEDERIV_BASE_URL and legacy TRADE_DERIV_API_BASE_URL differ; TRADEDERIV_BASE_URL takes precedence.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADEDERIV_BASE_URL', severity: 'warning', message: msg });
  } else if (!baseUrlPrimary && baseUrlLegacy) {
    warnings.push(
      'Using legacy TRADE_DERIV_API_BASE_URL; rename to definitive TRADEDERIV_BASE_URL=https://app.dqianalyser.site.'
    );
  }
  if (serviceKeyIdPrimary && serviceKeyIdLegacy && serviceKeyIdPrimary !== serviceKeyIdLegacy) {
    warnings.push(
      'METAT5_SERVICE_KEY_ID and legacy TRADE_DERIV_S2S_KEY_ID differ; METAT5_SERVICE_KEY_ID takes precedence.'
    );
  }
  if (authLoginPrimary && authLoginLegacy && authLoginPrimary !== authLoginLegacy) {
    warnings.push(
      'TRADEDERIV_AUTH_LOGIN_PATH and legacy TRADE_DERIV_AUTH_LOGIN_PATH differ; TRADEDERIV_AUTH_LOGIN_PATH takes precedence.'
    );
  }
  if (
    process.env.METAT5_SSO_SHARED_SECRET &&
    process.env.TRADE_DERIV_SSO_JWT_SECRET &&
    process.env.METAT5_SSO_SHARED_SECRET.trim() !== process.env.TRADE_DERIV_SSO_JWT_SECRET.trim()
  ) {
    warnings.push(
      'METAT5_SSO_SHARED_SECRET and legacy TRADE_DERIV_SSO_JWT_SECRET differ; METAT5_SSO_SHARED_SECRET takes precedence.'
    );
  }

  // Distinct secret enforcement warnings
  if (secretSeparation.hmacDistinctFromSso === false) {
    const msg =
      'METAT5_HMAC_SECRET and METAT5_SSO_SHARED_SECRET share the same value; keep HMAC and SSO secrets distinct.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'METAT5_HMAC_SECRET', severity: 'warning', message: msg });
  }
  if (secretSeparation.hmacDistinctFromS2s === false) {
    const msg =
      'METAT5_HMAC_SECRET and TRADE_DERIV_S2S_SECRET share the same value; keep HMAC and S2S secrets distinct unless intentionally coordinated.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADE_DERIV_S2S_SECRET', severity: 'warning', message: msg });
  }
  if (secretSeparation.ssoDistinctFromS2s === false) {
    const msg =
      'METAT5_SSO_SHARED_SECRET and TRADE_DERIV_S2S_SECRET share the same value; keep SSO and S2S secrets distinct.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'METAT5_SSO_SHARED_SECRET', severity: 'warning', message: msg });
  }

  if (rawExecMode === 'local_internal' && isProd) {
    const msg =
      'TRADE_DERIV_EXECUTION_MODE=local_internal is ignored in production; broker_authoritative mode is strictly enforced.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADE_DERIV_EXECUTION_MODE', severity: 'warning', message: msg });
  }

  if (!authLoginPathValid) {
    const msg =
      'TRADEDERIV_AUTH_LOGIN_PATH / TRADE_DERIV_AUTH_LOGIN_PATH must be a relative path starting with "/" and no scheme or host; direct credential login is disabled.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADEDERIV_AUTH_LOGIN_PATH', severity: 'warning', message: msg });
  }

  if (!eventsPathValid) {
    const msg =
      'TRADE_DERIV_EVENTS_PATH must be a relative path starting with "/" and no scheme or host.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADE_DERIV_EVENTS_PATH', severity: 'warning', message: msg });
  }

  if (!derivWsUrl) {
    warnings.push(
      'DERIV_WS_URL is unset; defaulting to wss://api.derivws.com/trading/v1/options/ws/public (public market data only; no app_id required).'
    );
  } else if (/red\.derivws\.com/i.test(derivWsUrlRaw)) {
    const msg =
      'DERIV_WS_URL points to deprecated red.derivws.com; update Render to wss://api.derivws.com/trading/v1/options/ws/public (automatically overridden at runtime).';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'DERIV_WS_URL', severity: 'warning', message: msg });
  }

  if (autoGrantDemoCapital) {
    warnings.push(
      'AUTO_GRANT_DEMO_CAPITAL=true is set, but TRADE DERIV CFD accounts strictly ignore automatic demo grants and start at 0.00 until allocated.'
    );
  }

  return {
    ok: missingRequired.length === 0,
    strictMode: sso.strictMode,
    missingRequired,
    warnings,
    configured: {
      database,
      authSecret,
      encryptionKey,
      metat5Url: Boolean(sso.metat5Url),
      ssoSharedSecret: sso.sharedSecretConfigured,
      ssoIssuer: Boolean(sso.issuer),
      ssoAudience: Boolean(sso.audience),
      tradeDerivBaseUrl,
      tradeDerivApiBaseUrl: tradeDerivBaseUrl,
      tradeDerivWsUrl,
      hmacSecret: hmacSecretConfigured,
      serviceKeyId: serviceKeyIdConfigured,
      tradeDerivS2SSecret: s2sSecretConfigured,
      directBrokerLogin,
      derivWsUrl,
    },
    secretSeparation,
    authLoginPath,
    streamTokenPath,
    serviceKeyId,
    actionableDiagnostics,
    ticketTtlSeconds: sso.ticketTtlSeconds,
    brokerAuthority: 'trade_deriv',
    executionMode,
    autoGrantDemoCapital: false,
  };
}

export function logStartupConfigStatus(): IntegrationConfigReport {
  const report = validateIntegrationConfig();
  if (report.missingRequired.length > 0) {
    console.warn(
      `[Config] Missing production integration env vars: ${report.missingRequired.join(', ')}. ` +
        'Unsafe broker operations will fail closed (HTTP 503). Configure these in Render before live cross-application traffic.'
    );
    for (const diag of report.actionableDiagnostics.filter((d) => d.severity === 'error')) {
      console.warn(`[Config]   - ${diag.key}: ${diag.message}`);
    }
  } else {
    console.log('[Config] All required TRADE DERIV + METAT5 integration env vars are configured.');
  }
  for (const warning of report.warnings) {
    console.warn(`[Config] ${warning}`);
  }
  return report;
}
