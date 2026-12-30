import dotenv from 'dotenv';
import { runDatabaseMigrations } from './bootstrap.ts';
import { getNeonPool, isNeonConfigured } from './neon.ts';

dotenv.config();

async function main() {
  const isOptional = process.argv.includes('--optional');

  if (!isNeonConfigured()) {
    if (isOptional) {
      console.log('[Migrate] DATABASE_URL/POSTGRES_URL not set at build time; skipping build-time migration (runtime auto-init enabled).');
      return;
    }
    console.error('DATABASE_URL is not configured. Set DATABASE_URL in your environment to migrate Neon PostgreSQL.');
    process.exit(1);
  }

  try {
    const result = await runDatabaseMigrations();
    if (result.applied.length > 0) {
      console.log(`Applied ${result.applied.length} Neon PostgreSQL migration(s): ${result.applied.join(', ')}`);
    } else {
      console.log('All Neon PostgreSQL migrations are already applied.');
    }
  } catch (err: any) {
    if (isOptional) {
      console.warn('[Migrate] Build-time database migration skipped/deferred to runtime:', err?.message || err);
    } else {
      console.error('Migration failed:', err);
      process.exitCode = 1;
    }
  } finally {
    const pool = getNeonPool();
    if (pool) {
      await pool.end().catch(() => {});
    }
  }
}

main();
