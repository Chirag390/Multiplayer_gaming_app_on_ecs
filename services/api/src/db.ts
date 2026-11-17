import { Redis } from 'ioredis';
import pg from 'pg';
import type { Logger } from 'pino';

/**
 * One pool of PostgreSQL connections for the whole process. Opening a connection costs
 * a TCP and TLS handshake plus authentication, so connections are kept and reused.
 *
 * `max` matters operationally: every API task holds up to this many connections, and
 * RDS has a hard limit (about 80 on a db.t4g.micro). Tasks x max must stay under it,
 * which is the reason "database connections" is on the monitoring list in Phase 11.
 */
export function createPool(databaseUrl: string, logger: Logger): pg.Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  // An idle connection can be cut by the database or the network. Without this handler
  // that would be an unhandled error and crash the process.
  pool.on('error', (error) => logger.error({ err: error }, 'idle postgres connection failed'));
  return pool;
}

export function createRedis(redisUrl: string, logger: Logger): Redis {
  const redis = new Redis(redisUrl, {
    // Fail a command quickly when Redis is down instead of queueing it indefinitely:
    // a request should get an error (or a fallback) in a second, not hang.
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    enableOfflineQueue: false,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2_000),
  });
  redis.on('error', (error) => logger.warn({ err: error.message }, 'redis connection problem'));
  return redis;
}

/** Runs `work` inside one transaction: everything it does is committed together, or not at all. */
export async function inTransaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
