import type { Redis } from 'ioredis';
import type pg from 'pg';
import { createApp } from './app';
import { ConfigError, loadConfig } from './config';
import { createPool, createRedis } from './db';
import { memoryLimiters, redisLimiters } from './limiters';
import { createLogger } from './logger';
import { createMemoryRepos } from './repos/memory';
import { createPostgresRepos } from './repos/postgres';
import type { Repos } from './repos/types';
import type { LimiterFactory } from './routes/deps';
import { createTokenService } from './services/tokens';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    // Bad configuration: say exactly what is wrong and exit non-zero, so the
    // container stops instead of running half-configured.
    console.error(error instanceof ConfigError ? error.message : error);
    process.exit(1);
  }

  const logger = createLogger(config);

  /*
    DATA_STORE picks the data layer. "postgres" (the default, and the only value allowed
    in production) uses PostgreSQL and Redis. "memory" keeps everything in this process,
    for working on the frontend without running any database.
  */
  let repos: Repos;
  let limiters: LimiterFactory;
  let pool: pg.Pool | null = null;
  let redis: Redis | null = null;
  if (config.dataStore === 'postgres') {
    pool = createPool(config.databaseUrl, logger);
    redis = createRedis(config.redisUrl, logger);
    repos = createPostgresRepos(pool, redis, logger);
    limiters = redisLimiters(redis);
    await checkSchema(pool, logger);
  } else {
    repos = createMemoryRepos();
    limiters = memoryLimiters;
  }

  const app = createApp({ config, logger, repos, limiters, tokens: createTokenService(config) });

  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, env: config.env }, 'api listening');
    if (config.usingDevSecrets) {
      logger.warn('JWT_ACCESS_SECRET is not set: using the built-in development value');
    }
    if (config.dataStore === 'memory') {
      logger.warn('DATA_STORE=memory: all data is lost when the API stops, and the game server cannot store results');
    } else {
      // The URL is logged without its password.
      logger.info({ database: redact(config.databaseUrl), redis: redact(config.redisUrl) }, 'using PostgreSQL and Redis');
    }
  });

  // The ALB reuses idle connections. If Node closes one first, the ALB's next request on
  // it fails with a 502. Keeping connections open slightly longer than the load balancer's
  // idle timeout (120 s in docs/06) removes that whole class of intermittent error.
  server.keepAliveTimeout = 125_000;
  server.headersTimeout = 130_000;

  /*
    Graceful shutdown. ECS stops a task by sending SIGTERM, waiting stopTimeout seconds,
    then sending SIGKILL. On SIGTERM: stop accepting new connections, let requests that
    are in flight finish, then exit. That is what makes a rolling deployment invisible
    to players.
  */
  let stopping = false;
  function shutdown(signal: string): void {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down: finishing in-flight requests');
    server.close(async (error) => {
      if (error) logger.error({ err: error }, 'error while closing the server');
      // Only after the last request has finished: close the connections it may have been using.
      await pool?.end().catch(() => undefined);
      redis?.disconnect();
      logger.info('shutdown complete');
      process.exit(error ? 1 : 0);
    });
    server.closeIdleConnections();
    // Safety net: never hang past the platform's patience.
    setTimeout(() => {
      logger.error('shutdown timed out; exiting');
      process.exit(1);
    }, 10_000).unref();
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

/** Says clearly at start-up if the tables do not exist yet, instead of failing on the first request. */
async function checkSchema(pool: pg.Pool, logger: ReturnType<typeof createLogger>): Promise<void> {
  try {
    const { rows } = await pool.query('SELECT max(name) AS latest FROM schema_migrations');
    logger.info({ latestMigration: rows[0]?.latest ?? null }, 'database schema found');
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === '42P01') {
      logger.error('the database has no tables yet: run "npm run migrate -w services/api" first');
    } else {
      // Not fatal: the database may be starting up. /ready reports it until it is reachable.
      logger.error({ err: (error as Error).message }, 'could not reach PostgreSQL at start-up');
    }
  }
}

function redact(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return '(unparseable URL)';
  }
}

void main();
