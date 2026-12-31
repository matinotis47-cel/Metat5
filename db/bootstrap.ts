import fs from 'node:fs';
import path from 'node:path';
import { getNeonPool, isNeonConfigured } from './neon.ts';

export interface SchemaCompatibilityReport {
  ok: boolean;
  checkedAt: string;
  missingTables: string[];
  missingColumns: Array<{ table: string; column: string }>;
  note: string;
}

export const REQUIRED_METAT5_SCHEMA: Record<string, string[]> = {
  users: [
    'id',
    'email',
    'full_name',
    'password_hash',
    'role_id',
    'status',
    'auth_provider',
    'external_user_id',
    'external_email',
    'sso_linked_at',
  ],
  sessions: ['id', 'user_id', 'token_jti', 'is_admin_session', 'expires_at', 'revoked_at'],
  broker_providers: ['id', 'code', 'name', 'company', 'adapter_type'],
  broker_servers: ['id', 'broker_id', 'server_name', 'region'],
  trading_accounts: [
    'id',
    'user_id',
    'broker_id',
    'server_id',
    'account_number',
    'currency',
    'leverage',
    'balance',
    'equity',
    'margin',
    'free_margin',
    'margin_reserved',
    'withdrawable_amount',
    'trade_deriv_user_id',
    'wallet_synced_at',
    'funding_source',
    'metat5_account_ref',
    'cfd_account_id',
    'server_region',
    'margin_mode',
  ],
  orders: [
    'id',
    'ticket_number',
    'account_id',
    'user_id',
    'symbol',
    'side',
    'type',
    'volume',
    'requested_price',
    'status',
    'external_order_id',
  ],
  open_positions: [
    'id',
    'ticket_number',
    'account_id',
    'user_id',
    'symbol',
    'side',
    'volume',
    'open_price',
    'current_price',
    'external_position_id',
  ],
  trading_history: [
    'id',
    'deal_ticket',
    'order_ticket',
    'position_ticket',
    'account_id',
    'user_id',
    'symbol',
    'profit',
    'closed_at',
  ],
  sso_consumed_tickets: [
    'ticket_hash',
    'jti',
    'provider',
    'issuer',
    'audience',
    'external_user_id',
    'expires_at',
    'consumed_at',
  ],
  trade_deriv_cfd_links: [
    'id',
    'external_user_id',
    'user_id',
    'account_id',
    'account_number',
    'metat5_account_ref',
    'cfd_account_id',
    'account_env',
    'server_name',
    'server_region',
    'currency',
    'authoritative_balance',
    'reserved_margin',
    'withdrawable_amount',
    'reconciliation_status',
    'last_broker_event_seq',
    'last_broker_event_at',
  ],
  wallet_transfers: [
    'id',
    'idempotency_key',
    'external_user_id',
    'user_id',
    'account_id',
    'metat5_account_ref',
    'source_account_ref',
    'destination_account_ref',
    'account_env',
    'direction',
    'amount',
    'currency',
    'balance_before',
    'balance_after',
    'status',
  ],
  reconciliation_runs: [
    'id',
    'external_user_id',
    'account_id',
    'metat5_balance',
    'authoritative_balance',
    'ledger_net_sum',
    'ledger_consistent',
    'status',
  ],
};

let readyPromise: Promise<{ initialized: boolean; applied: string[] }> | null = null;
let databaseInitialized = false;
let lastDatabaseError: string | null = null;
let lastSchemaStatus: SchemaCompatibilityReport | null = null;

function sanitizeDbError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Database error');
  return raw.replace(/postgres(?:ql)?:\/\/[^\s@]+@[^\s/]+/gi, 'postgresql://[redacted]').slice(0, 240);
}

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

export function getLastDatabaseError(): string | null {
  return lastDatabaseError;
}

export function getLastSchemaStatus(): SchemaCompatibilityReport | null {
  return lastSchemaStatus;
}

/**
 * Pure helper evaluating information_schema column rows against REQUIRED_METAT5_SCHEMA.
 * Never weakens schema validation; reports missing tables and columns explicitly.
 */
export function evaluateSchemaColumns(
  presentByTable: Map<string, Set<string>>
): SchemaCompatibilityReport {
  const missingTables: string[] = [];
  const missingColumns: Array<{ table: string; column: string }> = [];

  for (const [table, requiredCols] of Object.entries(REQUIRED_METAT5_SCHEMA)) {
    const present = presentByTable.get(table);
    if (!present || present.size === 0) {
      missingTables.push(table);
      continue;
    }
    for (const col of requiredCols) {
      if (!present.has(col)) {
        missingColumns.push({ table, column: col });
      }
    }
  }

  const ok = missingTables.length === 0 && missingColumns.length === 0;
  return {
    ok,
    checkedAt: new Date().toISOString(),
    missingTables,
    missingColumns,
    note:
      'Checks METAT5 schema only (uses sso_consumed_tickets). TRADE DERIV metat5_sso_tickets.id resides in TRADE DERIV PostgreSQL.',
  };
}

export async function verifyMetat5SchemaCompatibility(
  clientOrPool: Pick<import('pg').Pool, 'query'>
): Promise<SchemaCompatibilityReport> {
  const tableNames = Object.keys(REQUIRED_METAT5_SCHEMA);
  const res = await clientOrPool.query(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [tableNames]
  );

  const presentByTable = new Map<string, Set<string>>();
  for (const row of res.rows as Array<{ table_name: string; column_name: string }>) {
    let set = presentByTable.get(row.table_name);
    if (!set) {
      set = new Set<string>();
      presentByTable.set(row.table_name, set);
    }
    set.add(row.column_name);
  }

  const report = evaluateSchemaColumns(presentByTable);
  lastSchemaStatus = report;
  return report;
}

export async function runDatabaseMigrations(
  poolOverride?: import('pg').Pool | null
): Promise<{ initialized: boolean; applied: string[] }> {
  if (!poolOverride && !isNeonConfigured()) {
    databaseInitialized = true;
    lastDatabaseError = null;
    return { initialized: false, applied: [] };
  }

  const pool = poolOverride ?? getNeonPool();
  if (!pool) {
    const err = new Error('Failed to initialize PostgreSQL connection pool.');
    lastDatabaseError = sanitizeDbError(err);
    throw err;
  }

  const migrationsDir = resolveMigrationsDir();
  if (!fs.existsSync(migrationsDir)) {
    const err = new Error(`Migrations directory not found at ${migrationsDir}`);
    lastDatabaseError = sanitizeDbError(err);
    throw err;
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => {
      const na = Number.parseInt(a.split('_')[0], 10);
      const nb = Number.parseInt(b.split('_')[0], 10);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) {
        return na - nb;
      }
      return a.localeCompare(b);
    });

  const applied: string[] = [];
  const client = await pool.connect();

  try {
    // Serialize concurrent cold-start migrations safely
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
        lastDatabaseError = sanitizeDbError(err);
        throw err;
      }
    }

    const schemaReport = await verifyMetat5SchemaCompatibility(client);
    if (!schemaReport.ok) {
      const msg =
        `DATABASE_SCHEMA_ERROR: missing tables=[${schemaReport.missingTables.join(',')}] ` +
        `missing columns=[${schemaReport.missingColumns.map((c) => `${c.table}.${c.column}`).join(',')}]`;
      lastDatabaseError = msg.slice(0, 240);
      throw new Error(msg);
    }

    databaseInitialized = true;
    lastDatabaseError = null;
    return { initialized: true, applied };
  } catch (err) {
    lastDatabaseError = sanitizeDbError(err);
    throw err;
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
    lastDatabaseError = null;
    return { initialized: false, applied: [] };
  }
  if (databaseInitialized && readyPromise) {
    return readyPromise;
  }
  if (!readyPromise) {
    readyPromise = runDatabaseMigrations().catch((err) => {
      readyPromise = null;
      databaseInitialized = false;
      lastDatabaseError = sanitizeDbError(err);
      throw err;
    });
  }
  return readyPromise;
}
