/**
 * Canonical environment-variable resolution and non-secret startup validation
 * for METAT5 + TRADE DERIV production integration.
 *
 * Never logs or exposes secret values. Supports canonical METAT5_* variable names
 * alongside backward-compatible TRADE_DERIV_SSO_* / APP_URL aliases.
 */

export interface ResolvedSsoConfig {
  metat5Url: string | null;
  issuer: string | null;
  audience: string | null;
  sharedSecret: string | null;
  sharedSecretConfigured: boolean;
  ticketTtlSeconds: number;
  strictMode: boolean;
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
    tradeDerivApiBaseUrl: boolean;
    tradeDerivS2SSecret: boolean;
    directBrokerLogin: boolean;
    derivWsUrl: boolean;
  };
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
  const issuer = (process.env.METAT5_SSO_ISSUER || process.env.TRADE_DERIV_SSO_ISSUER || '').trim() || null;
  const audience =
    (process.env.METAT5_SSO_AUDIENCE || process.env.TRADE_DERIV_SSO_AUDIENCE || '').trim() || null;
  const sharedSecret =
    (process.env.METAT5_SSO_SHARED_SECRET || process.env.TRADE_DERIV_SSO_JWT_SECRET || '').trim() || null;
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

export function validateIntegrationConfig(): IntegrationConfigReport {
  const sso = resolveSsoConfig();
  const isProd = process.env.NODE_ENV === 'production';
  const database = Boolean(
    (process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || '').trim()
  );
  const authSecretRaw = (process.env.AUTH_SECRET || process.env.JWT_SECRET || '').trim();
  const authSecret = authSecretRaw.length >= 16;
  const encryptionKey = Boolean(
    (process.env.ENCRYPTION_KEY || process.env.CREDENTIALS_ENCRYPTION_KEY || '').trim()
  );
  const tradeDerivApiBaseUrl = Boolean(process.env.TRADE_DERIV_API_BASE_URL?.trim());
  const tradeDerivS2SSecretRaw = (process.env.TRADE_DERIV_S2S_SECRET?.trim() || '');
  const tradeDerivS2SSecret = tradeDerivS2SSecretRaw.length >= 16;
  const authLoginPathRaw = process.env.TRADE_DERIV_AUTH_LOGIN_PATH?.trim() || '';
  const authLoginPathValid = !authLoginPathRaw || isSafeRelativeApiPath(authLoginPathRaw);
  const authLoginPathConfigured = Boolean(authLoginPathRaw && authLoginPathValid);
  const eventsPathRaw = process.env.TRADE_DERIV_EVENTS_PATH?.trim() || '';
  const eventsPathValid = !eventsPathRaw || isSafeRelativeApiPath(eventsPathRaw);
  const directBrokerLogin = tradeDerivApiBaseUrl && tradeDerivS2SSecret && authLoginPathConfigured;
  const rawExecMode = process.env.TRADE_DERIV_EXECUTION_MODE?.trim().toLowerCase() || '';
  const executionMode: 'broker_authoritative' | 'local_internal' =
    rawExecMode === 'local_internal' && !isProd ? 'local_internal' : 'broker_authoritative';
  const derivWsUrlRaw = (process.env.DERIV_WS_URL || '').trim();
  const derivWsUrl = derivWsUrlRaw.startsWith('wss://');
  const autoGrantDemoCapital = process.env.AUTO_GRANT_DEMO_CAPITAL === 'true';

  const missingRequired: string[] = [];
  const warnings: string[] = [];
  const actionableDiagnostics: Array<{ key: string; severity: 'error' | 'warning'; message: string }> = [];

  if (!database) {
    missingRequired.push('DATABASE_URL');
    actionableDiagnostics.push({
      key: 'DATABASE_URL',
      severity: 'error',
      message: 'Set PostgreSQL connection string (Neon/Render). Without it, sessions and accounts fall back to ephemeral local storage.',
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
      message: 'Set ENCRYPTION_KEY (32-byte secret). Required to encrypt/decrypt persisted broker credentials across restarts.',
    });
  }
  if (!sso.metat5Url) {
    missingRequired.push('METAT5_URL');
    actionableDiagnostics.push({
      key: 'METAT5_URL',
      severity: 'error',
      message: 'Set METAT5_URL to the canonical origin (e.g. https://metat5.onrender.com) for secure cookies, CSRF Origin checks, and SSO callbacks.',
    });
  }
  if (!sso.sharedSecretConfigured) {
    missingRequired.push('METAT5_SSO_SHARED_SECRET');
    actionableDiagnostics.push({
      key: 'METAT5_SSO_SHARED_SECRET',
      severity: 'error',
      message: 'Set METAT5_SSO_SHARED_SECRET (min 16 chars) matching TRADE DERIV SSO signing secret; SSO ticket assertions fail closed until set.',
    });
  }
  if (!sso.issuer) {
    missingRequired.push('METAT5_SSO_ISSUER');
    actionableDiagnostics.push({
      key: 'METAT5_SSO_ISSUER',
      severity: 'error',
      message: 'Set METAT5_SSO_ISSUER to the exact TRADE DERIV issuer URL (e.g. https://app.dqianalyser.site).',
    });
  }
  if (!sso.audience) {
    missingRequired.push('METAT5_SSO_AUDIENCE');
    actionableDiagnostics.push({
      key: 'METAT5_SSO_AUDIENCE',
      severity: 'error',
      message: 'Set METAT5_SSO_AUDIENCE to the exact METAT5 audience URL (e.g. https://metat5.onrender.com).',
    });
  }
  if (!tradeDerivApiBaseUrl) {
    missingRequired.push('TRADE_DERIV_API_BASE_URL');
    actionableDiagnostics.push({
      key: 'TRADE_DERIV_API_BASE_URL',
      severity: 'error',
      message: 'Set TRADE_DERIV_API_BASE_URL (https://app.dqianalyser.site). All CFD execution and account sync fail closed (503) without it.',
    });
  }
  if (!tradeDerivS2SSecret) {
    missingRequired.push('TRADE_DERIV_S2S_SECRET');
    actionableDiagnostics.push({
      key: 'TRADE_DERIV_S2S_SECRET',
      severity: 'error',
      message:
        'Set TRADE_DERIV_S2S_SECRET (min 16 chars) matching TRADE DERIV HMAC-SHA256 S2S secret. All broker execution, account sync, and inbound allocation webhooks fail closed (503) until configured.',
    });
  }

  if (rawExecMode === 'local_internal' && isProd) {
    const msg =
      'TRADE_DERIV_EXECUTION_MODE=local_internal is ignored in production; broker_authoritative mode is strictly enforced.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADE_DERIV_EXECUTION_MODE', severity: 'warning', message: msg });
  }

  if (!authLoginPathValid) {
    const msg =
      'TRADE_DERIV_AUTH_LOGIN_PATH must be a relative path starting with "/" and no scheme or host; direct credential login is disabled.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADE_DERIV_AUTH_LOGIN_PATH', severity: 'warning', message: msg });
  } else if (!authLoginPathConfigured) {
    const msg =
      'TRADE_DERIV_AUTH_LOGIN_PATH is unset; direct credential login federation to TRADE DERIV is disabled until the contract endpoint path is supplied.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADE_DERIV_AUTH_LOGIN_PATH', severity: 'warning', message: msg });
  }

  if (!eventsPathValid) {
    const msg = 'TRADE_DERIV_EVENTS_PATH must be a relative path starting with "/" and no scheme or host.';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'TRADE_DERIV_EVENTS_PATH', severity: 'warning', message: msg });
  }

  if (!derivWsUrl) {
    warnings.push(
      'DERIV_WS_URL is unset; defaulting to wss://api.derivws.com/trading/v1/options/ws/public (public market data only; no app_id required).'
    );
  } else if (/red\.derivws\.com/i.test(derivWsUrlRaw) && process.env.ALLOW_LEGACY_DERIV_WS !== 'true') {
    const msg =
      'DERIV_WS_URL points to deprecated red.derivws.com; update Render to wss://api.derivws.com/trading/v1/options/ws/public (auto-overridden at runtime).';
    warnings.push(msg);
    actionableDiagnostics.push({ key: 'DERIV_WS_URL', severity: 'warning', message: msg });
  }

  if (autoGrantDemoCapital) {
    warnings.push(
      'AUTO_GRANT_DEMO_CAPITAL=true is set, but TRADE DERIV CFD accounts strictly ignore automatic demo grants and start at 0.00 until allocated.'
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
      tradeDerivApiBaseUrl,
      tradeDerivS2SSecret,
      directBrokerLogin,
      derivWsUrl,
    },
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
