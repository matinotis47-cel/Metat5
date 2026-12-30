import fs from 'node:fs';
import path from 'node:path';
import { getNeonPool, isNeonConfigured } from './neon.ts';

let readyPromise: Promise<{ initialized: boolean; applied: string[] }> | null = null;
let databaseInitialized = false;

function resolveMigrationsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'db/migrations'),
    path.resolve(process.cwd(), 'migrations'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) {
      return dir;
    }
  }
  return candidates[0];
}

export function isDatabaseInitialized(): boolean {
  return !isNeonConfigured() || databaseInitialized;
}

export async function runDatabaseMigrations(
  poolOverride?: import('pg').Pool | null
): Promise<{ initialized: boolean; applied: string[] }> {
  if (!poolOverride && !isNeonConfigured()) {
    databaseInitialized = true;
    return { initialized: false, applied: [] };
  }

  const pool = poolOverride ?? getNeonPool();
  if (!pool) {
    throw new Error('Failed to initialize PostgreSQL connection pool.');
  }

  const migrationsDir = resolveMigrationsDir();
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found at ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const applied: string[] = [];
  const client = await pool.connect();

  try {
    // Serialize concurrent Vercel cold-start migrations safely
    await client.query('SELECT pg_advisory_lock(74000101)');

    await client.query(`
      CREATE TABLE IF NOT EXISTS _schema_migrations (
        filename VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existingRes = await client.query('SELECT filename FROM _schema_migrations');
    const existingSet = new Set(existingRes.rows.map((r) => String(r.filename)));

    for (const file of files) {
      if (existingSet.has(file)) {
        continue;
      }
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log(`[DBBootstrap] Applying migration: ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO _schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING',
          [file]
        );
        await client.query('COMMIT');
        applied.push(file);
        console.log(`[DBBootstrap] Applied migration: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    databaseInitialized = true;
    return { initialized: true, applied };
  } finally {
    await client.query('SELECT pg_advisory_unlock(74000101)').catch(() => {});
    client.release();
  }
}

/**
 * Ensures PostgreSQL schema + seed data are initialized once per process.
 * Safe under concurrent cold starts; retries automatically if an earlier attempt failed.
 */
export async function ensureDatabaseReady(): Promise<{ initialized: boolean; applied: string[] }> {
  if (!isNeonConfigured()) {
    databaseInitialized = true;
    return { initialized: false, applied: [] };
  }
  if (databaseInitialized && readyPromise) {
    return readyPromise;
  }
  if (!readyPromise) {
    readyPromise = runDatabaseMigrations().catch((err) => {
      readyPromise = null;
      databaseInitialized = false;
      throw err;
    });
  }
  return readyPromise;
}
