import { Pool } from 'pg';

let neonPool: Pool | null = null;

export function getDatabaseUrl(): string | undefined {
  const raw =
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.POSTGRES_PRISMA_URL?.trim();
  if (!raw || raw.includes('MY_DATABASE')) {
    return undefined;
  }
  return raw;
}

export function isNeonConfigured(): boolean {
  return Boolean(getDatabaseUrl());
}

export function getNeonPool(): Pool | null {
  const url = getDatabaseUrl();
  if (!url) {
    return null;
  }
  if (!neonPool) {
    const disableSsl =
      url.includes('localhost') ||
      url.includes('127.0.0.1') ||
      url.includes('sslmode=disable');

    const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
    neonPool = new Pool({
      connectionString: url,
      ssl: disableSsl ? false : { rejectUnauthorized: true },
      max: isServerless ? 2 : 4,
      idleTimeoutMillis: isServerless ? 10000 : 20000,
      connectionTimeoutMillis: 10000,
      statement_timeout: 15000,
      query_timeout: 15000,
      allowExitOnIdle: isServerless,
    });
    neonPool.on('error', (err) => {
      console.error('[NeonPool] Idle client error:', err.message);
    });
  }
  return neonPool;
}

export async function closeNeonPool(): Promise<void> {
  if (neonPool) {
    const p = neonPool;
    neonPool = null;
    await p.end();
  }
}
