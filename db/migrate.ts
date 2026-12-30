import dotenv from 'dotenv';
import { runDatabaseMigrations } from './bootstrap.ts';
import { createPoolForUrl, getDirectMigrationUrl, isNeonConfigured } from './neon.ts';

dotenv.config();

async function main() {
  const isOptional = process.argv.includes('--optional');
  const migrationUrl = getDirectMigrationUrl();

  if (!isNeonConfigured() && !migrationUrl) {
    if (isOptional) {
      console.log('[Migrate] DATABASE_URL/DIRECT_URL not set at build time; skipping build-time migration (runtime auto-init enabled).');
      return;
    }
    console.error('DATABASE_URL or DIRECT_URL is not configured. Set it in your environment to migrate Neon PostgreSQL.');
    process.exit(1);
  }

  const migrationPool = migrationUrl ? createPoolForUrl(migrationUrl, 1) : undefined;
  try {
    const result = await runDatabaseMigrations(migrationPool);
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
    if (migrationPool) {
      await migrationPool.end().catch(() => {});
    }
  }
}

main();
