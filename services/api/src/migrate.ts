import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { DEV_DATABASE_URL } from './config';

/**
 * Applies database migrations: every .sql file in db/migrations that this database has
 * not seen yet, in file-name order, each in its own transaction.
 *
 *   npm run migrate            locally, against DATABASE_URL
 *   node dist/migrate.js       in AWS, as a one-off ECS task run by the pipeline before
 *                              the new version of the service starts (ADR 0008)
 *
 * Safe to run repeatedly, and safe to run from two places at once: an advisory lock makes
 * the second runner wait for the first, then find nothing left to do.
 */
const LOCK_ID = 727_461_001; // any fixed number; it only has to be the same for every runner

export async function migrate(databaseUrl: string, directory: string, log: (line: string) => void = console.log): Promise<string[]> {
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name       text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((row) => row.name as string));

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = readFileSync(resolve(directory, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (error) {
        // The failed migration leaves nothing behind, and no later one is attempted.
        await client.query('ROLLBACK');
        throw new Error(`migration ${file} failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      applied.push(file);
      log(`applied ${file}`);
    }
    if (applied.length === 0) log(`database is up to date (${files.length} migration${files.length === 1 ? '' : 's'} already applied)`);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
    await client.end();
  }
  return applied;
}

/** Where the .sql files are: next to the repository root when run from source, or wherever MIGRATIONS_DIR says. */
export function migrationsDirectory(): string {
  return process.env.MIGRATIONS_DIR ?? resolve(process.cwd(), '../../db/migrations');
}

// Run as a program (npm run migrate / node dist/migrate.js), as opposed to being imported by a test.
if (process.argv[1] && /migrate\.(ts|js)$/.test(process.argv[1])) {
  try {
    // Only DATABASE_URL is read: the migration task needs no other secret, so it is given none.
    const url = process.env.DATABASE_URL?.trim();
    if (!url && process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is required in production');
    await migrate(url || DEV_DATABASE_URL, migrationsDirectory());
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1); // non-zero: the pipeline stops and no new task is started on an old schema
  }
}
