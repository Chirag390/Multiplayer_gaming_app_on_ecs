import { createAdapter } from '@socket.io/redis-adapter';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import { localCluster, redisCluster, type Cluster } from './cluster';
import { ConfigError, loadConfig, type GameConfig } from './config';
import { connectRedis, createPool } from './db';
import { createLogger } from './logger';
import { createGameMetrics } from './metrics';
import { logResultsSink, postgresResultsSink, type ResultsSink } from './results';
import { createGameServer, type GameServerDeps } from './server';
import { createTokenVerifier } from './tokens';

async function main(): Promise<void> {
  let config: GameConfig;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(error instanceof ConfigError ? error.message : error);
    process.exit(1);
  }

  const logger = createLogger(config);
  let pool: pg.Pool | null = null;
  const connections: Redis[] = [];
  let cluster: Cluster;
  let results: ResultsSink;
  let adapter: GameServerDeps['adapter'];
  let health: GameServerDeps['health'];

  if (config.dataStore === 'postgres') {
    try {
      const [commands, relay, adapterPub, adapterSub] = await Promise.all(
        ['commands', 'relay', 'adapter-pub', 'adapter-sub'].map((name) => connectRedis(config.redisUrl, logger, name)),
      );
      connections.push(commands!, relay!, adapterPub!, adapterSub!);
      pool = createPool(config.databaseUrl, logger);
      cluster = redisCluster(commands!, relay!, config.instanceId, logger);
      await cluster.start();
      results = postgresResultsSink({ pool, redis: commands!, logger });
      adapter = createAdapter(adapterPub!, adapterSub!, { key: 'neon-arena' });
      const db = pool;
      health = async () => [
        await probe('redis', () => commands!.ping()),
        await probe('postgres', () => db.query('SELECT 1')),
      ];
    } catch (error) {
      // Without Redis this process cannot share rooms with the others. Exit, and let ECS retry.
      logger.fatal({ err: (error as Error).message }, 'could not connect to Redis or PostgreSQL');
      process.exit(1);
    }
  } else {
    cluster = localCluster(config.instanceId);
    results = logResultsSink(logger);
  }

  const metrics = createGameMetrics();
  const server = createGameServer({
    config,
    logger,
    tokens: createTokenVerifier(config.jwtAccessSecret),
    results,
    cluster,
    adapter,
    health,
    metrics,
  });
  metrics.bind(server.stats);

  server.httpServer.listen(config.port, () => {
    logger.info({ port: config.port, env: config.env, instance: config.instanceId, dataStore: config.dataStore }, 'game server listening');
    if (config.usingDevSecrets) logger.warn('JWT_ACCESS_SECRET is not set: using the built-in development value');
    if (config.dataStore === 'memory') logger.warn('DATA_STORE=memory: results are logged, not stored, and only one game process can run');
  });

  /*
    Graceful shutdown. Unlike the API, this service holds state that cannot be handed to
    another task: the games in progress. On SIGTERM it marks itself as draining in Redis
    (no new rooms come here), ends each running game, stores the results, and only then
    exits. ECS allows at most 120 seconds (stopTimeout) for this. Phase 10 moves this
    service to blue-green deployments so that live games are not cut short at all.
  */
  let stopping = false;
  function shutdown(signal: string): void {
    if (stopping) return;
    stopping = true;
    logger.info({ signal, ...server.stats() }, 'shutting down: ending games and storing results');
    server
      .close()
      .then(async () => {
        await pool?.end().catch(() => undefined);
        for (const connection of connections) connection.disconnect();
        logger.info('shutdown complete');
        process.exit(0);
      })
      .catch((error: unknown) => {
        logger.error({ err: error }, 'shutdown failed');
        process.exit(1);
      });
    setTimeout(() => {
      logger.error('shutdown timed out; exiting');
      process.exit(1);
    }, 30_000).unref();
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

async function probe(name: string, check: () => Promise<unknown>) {
  try {
    await check();
    return { name, ok: true };
  } catch (error) {
    return { name, ok: false, detail: (error as Error).message };
  }
}

void main();
