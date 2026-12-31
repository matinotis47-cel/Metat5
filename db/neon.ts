import { Pool } from 'pg';

let neonPool: Pool | null = null;
let poolCreatedCount = 0;
let queryCount = 0;
let queryErrorCount = 0;
let lastQueryAt: string | null = null;

function sanitizeDbUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.includes('MY_DATABASE')) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      return undefined;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'base' || host === 'host' || host === 'localhost.localdomain') {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return trimmed;
}

/**
 * Pooled connection URL for ordinary application requests (Neon Free friendly).
 */
export function getDatabaseUrl(): string | undefined {
  return (
    sanitizeDbUrl(process.env.DATABASE_URL) ||
    sanitizeDbUrl(process.env.POSTGRES_URL) ||
    sanitizeDbUrl(process.env.POSTGRES_PRISMA_URL)
  );
}

/**
 * Direct (unpooled) connection URL for controlled schema migrations only.
 * Falls back to DATABASE_URL when no separate DIRECT_URL / DATABASE_URL_UNPOOLED is configured.
 */
export function getDirectMigrationUrl(): string | undefined {
  return (
    sanitizeDbUrl(process.env.DIRECT_URL) ||
    sanitizeDbUrl(process.env.DATABASE_URL_UNPOOLED) ||
    sanitizeDbUrl(process.env.POSTGRES_URL_NON_POOLING) ||
    getDatabaseUrl()
  );
}

export function isUsingPooledUrl(): boolean {
  const url = getDatabaseUrl();
  if (!url) return false;
  return /-pooler\./i.test(url) || /pgbouncer=true/i.test(url);
}

export function isNeonConfigured(): boolean {
  return Boolean(getDatabaseUrl());
}

export function createPoolForUrl(url: string, maxOverride?: number): Pool {
  const disableSsl =
    url.includes('localhost') ||
    url.includes('127.0.0.1') ||
    url.includes('sslmode=disable');

  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const pool = new Pool({
    connectionString: url,
    ssl: disableSsl ? false : { rejectUnauthorized: true },
    max: maxOverride ?? (isServerless ? 2 : 3),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    query_timeout: 15_000,
    allowExitOnIdle: true,
  });

  // Lightweight query counter without adding any extra DB round-trips
  const originalQuery = pool.query.bind(pool) as (...args: any[]) => any;
  (pool as any).query = (...args: any[]) => {
    queryCount += 1;
    lastQueryAt = new Date().toISOString();
    const res = originalQuery(...args);
    if (res && typeof res.catch === 'function') {
      res.catch(() => {
        queryErrorCount += 1;
      });
    }
    return res;
  };

  pool.on('error', (err) => {
    queryErrorCount += 1;
    console.error('[NeonPool] Idle client error:', err.message);
  });

  return pool;
}

export function getNeonPool(): Pool | null {
  const url = getDatabaseUrl();
  if (!url) {
    return null;
  }
  if (!neonPool) {
    neonPool = createPoolForUrl(url);
    poolCreatedCount += 1;
  }
  return neonPool;
}

export interface NeonPoolStats {
  configured: boolean;
  initialized: boolean;
  usingPooledUrl: boolean;
  directMigrationUrlConfigured: boolean;
  poolCreatedCount: number;
  maxConnections: number;
  totalCount: number;
  idleCount: number;
  waitingCount: number;
  queryCount: number;
  queryErrorCount: number;
  lastQueryAt: string | null;
}

export function getNeonPoolStats(): NeonPoolStats {
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  return {
    configured: isNeonConfigured(),
    initialized: Boolean(neonPool),
    usingPooledUrl: isUsingPooledUrl(),
    directMigrationUrlConfigured: Boolean(
      sanitizeDbUrl(process.env.DIRECT_URL) ||
        sanitizeDbUrl(process.env.DATABASE_URL_UNPOOLED) ||
        sanitizeDbUrl(process.env.POSTGRES_URL_NON_POOLING)
    ),
    poolCreatedCount,
    maxConnections: isServerless ? 2 : 3,
    totalCount: neonPool?.totalCount ?? 0,
    idleCount: neonPool?.idleCount ?? 0,
    waitingCount: neonPool?.waitingCount ?? 0,
    queryCount,
    queryErrorCount,
    lastQueryAt,
  };
}

export async function closeNeonPool(): Promise<void> {
  if (neonPool) {
    const p = neonPool;
    neonPool = null;
    await p.end();
  }
}
