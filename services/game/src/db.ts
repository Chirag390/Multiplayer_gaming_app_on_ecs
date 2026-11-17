import { Redis } from 'ioredis';
import pg from 'pg';
import type { Logger } from 'pino';

/**
 * PostgreSQL pool for storing results. The game server writes one match at the end of
 * each game, so it needs few connections; keeping `max` small leaves the database's
 * connection budget (about 80 on a db.t4g.micro) for the API.
 */
export function createPool(databaseUrl: string, logger: Logger): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 4, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
  pool.on('error', (error) => logger.error({ err: error }, 'idle postgres connection failed'));
  return pool;
}

/**
 * A Redis connection that is ready to use, or an error after `timeoutMs`.
 * The game server needs several: one for commands, one for its relay subscription, and
 * two for the Socket.IO adapter (publish and subscribe). A connection in subscribe mode
 * cannot run other commands, which is why they cannot be shared.
 */
export async function connectRedis(redisUrl: string, logger: Logger, name: string, timeoutMs = 10_000): Promise<Redis> {
  const redis = new Redis(redisUrl, {
    connectionName: `neon-game-${name}`,
    maxRetriesPerRequest: 2,
    connectTimeout: 5_000,
    lazyConnect: true,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2_000),
  });
  redis.on('error', (error) => logger.warn({ err: error.message, connection: name }, 'redis connection problem'));
  await Promise.race([
    redis.connect(),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Redis not reachable at start-up (${name})`)), timeoutMs).unref()),
  ]);
  return redis;
}
