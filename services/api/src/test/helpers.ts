import { fileURLToPath } from 'node:url';
import type { Express } from 'express';
import { Redis } from 'ioredis';
import pg from 'pg';
import { pino, type Logger } from 'pino';
import request from 'supertest';
import { createApp } from '../app';
import { loadConfig, type Config } from '../config';
import { memoryLimiters, redisLimiters } from '../limiters';
import { migrate } from '../migrate';
import { createMemoryRepos } from '../repos/memory';
import { createPostgresRepos } from '../repos/postgres';
import type { MatchRecord, NewMatch, Repos } from '../repos/types';
import type { LimiterFactory } from '../routes/deps';
import { createTokenService, type TokenService } from '../services/tokens';

export const TEST_SECRET = 'test-secret-that-is-comfortably-longer-than-32-characters';
export const MIGRATIONS = fileURLToPath(new URL('../../../../db/migrations', import.meta.url));

/*
  Two storage modes for the same tests:

    npm test            in-memory repositories; needs nothing running
    npm run test:pg     PostgreSQL and Redis, from TEST_DATABASE_URL and TEST_REDIS_URL

  The second mode is what proves the PostgreSQL code behaves exactly like the memory code
  the routes were written against. It wipes the test database before every test, so it
  must never point at a database you care about (the URL must contain "test").
*/
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL?.trim() ?? '';
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL?.trim() || 'redis://localhost:6379/15';
export const usingPostgres = TEST_DATABASE_URL !== '';

let shared: { pool: pg.Pool; redis: Redis } | null = null;

/** One pool and one Redis connection per test file, with the schema migrated once. */
export async function testStores(): Promise<{ pool: pg.Pool; redis: Redis }> {
  if (shared) return shared;
  if (!/test/.test(TEST_DATABASE_URL)) throw new Error('TEST_DATABASE_URL must name a test database: every table in it is wiped');
  await migrate(TEST_DATABASE_URL, MIGRATIONS, () => undefined);
  shared = {
    pool: new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 5 }),
    redis: new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: 1 }),
  };
  return shared;
}

/** Empties every table and the Redis test database. TRUNCATE is far faster than recreating the schema. */
export async function resetStores(): Promise<void> {
  const { pool, redis } = await testStores();
  await pool.query('TRUNCATE users, refresh_tokens, matches, match_players, player_stats RESTART IDENTITY CASCADE');
  await redis.flushdb();
}

export async function closeTestStores(): Promise<void> {
  if (!shared) return;
  await shared.pool.end();
  shared.redis.disconnect();
  shared = null;
}

export interface TestApp {
  app: Express;
  config: Config;
  repos: Repos;
  tokens: TokenService;
}

/** A complete API with no port and no network, and empty storage for every test. */
export async function makeApp(
  env: Record<string, string> = {},
  repoOverrides: Partial<Repos> = {},
  logger: Logger = pino({ level: 'silent' }),
): Promise<TestApp> {
  const config = loadConfig({
    NODE_ENV: 'test',
    JWT_ACCESS_SECRET: TEST_SECRET,
    RATE_LIMIT_AUTH_PER_MIN: '1000',
    RATE_LIMIT_API_PER_MIN: '1000',
    ...env,
  });
  let base: Repos;
  let limiters: LimiterFactory;
  if (usingPostgres) {
    await resetStores();
    const { pool, redis } = await testStores();
    base = createPostgresRepos(pool, redis, logger);
    limiters = redisLimiters(redis);
  } else {
    base = createMemoryRepos();
    limiters = memoryLimiters;
  }
  const repos = { ...base, ...repoOverrides };
  const tokens = createTokenService(config);
  const app = createApp({ config, repos, tokens, logger, limiters });
  return { app, config, repos, tokens };
}

export const PASSWORD = 'correct-horse-battery';

export interface Session {
  id: string;
  token: string;
  /** Keeps the refresh cookie between calls, like a browser. */
  agent: ReturnType<typeof request.agent>;
}

export async function register(app: Express, username: string): Promise<Session> {
  const agent = request.agent(app);
  const response = await agent
    .post('/api/v1/auth/register')
    .send({ username, email: `${username}@example.com`, password: PASSWORD })
    .expect(201);
  return { id: response.body.user.id, token: response.body.accessToken, agent };
}

/** Stores a finished game the way the game server does: straight into the store, with no HTTP endpoint involved. */
export function recordMatch(repos: Repos, match: NewMatch): Promise<MatchRecord> {
  return repos.matches.record(match);
}

export function bearer(token: string): [string, string] {
  return ['Authorization', `Bearer ${token}`];
}
