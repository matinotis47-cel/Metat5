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

export function validateIntegrationConfig(): IntegrationConfigReport {
  const sso = resolveSsoConfig();
  const database = Boolean(
    (process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || '').trim()
  );
  const authSecretRaw = (process.env.AUTH_SECRET || process.env.JWT_SECRET || '').trim();
  const authSecret = authSecretRaw.length >= 16;
  const encryptionKey = Boolean(
    (process.env.ENCRYPTION_KEY || process.env.CREDENTIALS_ENCRYPTION_KEY || '').trim()
  );
  const tradeDerivApiBaseUrl = Boolean(process.env.TRADE_DERIV_API_BASE_URL?.trim());
  const tradeDerivS2SSecret = (process.env.TRADE_DERIV_S2S_SECRET?.trim() || '').length >= 16;
  const authLoginPathConfigured = Boolean(process.env.TRADE_DERIV_AUTH_LOGIN_PATH?.trim());
  const directBrokerLogin = tradeDerivApiBaseUrl && tradeDerivS2SSecret && authLoginPathConfigured;
  const executionMode =
    process.env.TRADE_DERIV_EXECUTION_MODE?.trim().toLowerCase() === 'local_internal'
      ? 'local_internal'
      : 'broker_authoritative';
  const derivWsUrlRaw = (process.env.DERIV_WS_URL || '').trim();
  const derivWsUrl = derivWsUrlRaw.startsWith('wss://');
  const autoGrantDemoCapital = process.env.AUTO_GRANT_DEMO_CAPITAL === 'true';

  const missingRequired: string[] = [];
  const warnings: string[] = [];

  if (!database) missingRequired.push('DATABASE_URL');
  if (!authSecret) missingRequired.push('AUTH_SECRET');
  if (!encryptionKey) missingRequired.push('ENCRYPTION_KEY');
  if (!sso.metat5Url) missingRequired.push('METAT5_URL');
  if (!sso.sharedSecretConfigured) missingRequired.push('METAT5_SSO_SHARED_SECRET');
  if (!sso.issuer) missingRequired.push('METAT5_SSO_ISSUER');
  if (!sso.audience) missingRequired.push('METAT5_SSO_AUDIENCE');
  if (!tradeDerivApiBaseUrl) missingRequired.push('TRADE_DERIV_API_BASE_URL');
  if (!tradeDerivS2SSecret) missingRequired.push('TRADE_DERIV_S2S_SECRET');

  if (!authLoginPathConfigured) {
    warnings.push(
      'TRADE_DERIV_AUTH_LOGIN_PATH is unset; direct credential login federation to TRADE DERIV is disabled until the contract endpoint path is supplied.'
    );
  }
  if (!derivWsUrl) {
    warnings.push(
      'DERIV_WS_URL is unset; defaulting to wss://api.derivws.com/trading/v1/options/ws/public (public market data only).'
    );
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
        'Configure these in Render before live cross-application traffic.'
    );
  } else {
    console.log('[Config] All required TRADE DERIV + METAT5 integration env vars are configured.');
  }
  for (const warning of report.warnings) {
    console.warn(`[Config] ${warning}`);
  }
  return report;
}
