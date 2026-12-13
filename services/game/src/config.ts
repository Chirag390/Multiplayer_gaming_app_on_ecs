import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { GAME } from '@neon-arena/shared';
import { z } from 'zod';

/** Validated once at start-up, exactly like the API's configuration. See services/api/src/config.ts. */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  GAME_PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  JWT_ACCESS_SECRET: z.string().optional(),
  DATA_STORE: z.enum(['postgres', 'memory']).default('postgres'),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  /** Names this process in Redis. Defaults to the host name plus a random suffix, so every task is unique. */
  // An empty line in .env (INSTANCE_ID=) means "not set", not "an invalid name".
  INSTANCE_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).optional()),
  MATCH_DURATION_SECONDS: z.coerce.number().int().min(1).max(3600).default(GAME.MATCH_DURATION_SECONDS),
  MATCH_COUNTDOWN_SECONDS: z.coerce.number().int().min(0).max(30).default(GAME.MATCH_COUNTDOWN_SECONDS),
  /**
   * The simulation runs at a fixed 30 Hz (TICK_MS comes from the shared package and
   * the browser predicts with the same step), so GAME_TICK_RATE is accepted for the
   * record but must equal the compiled constant. The snapshot rate is a real knob:
   * it only changes how often the server broadcasts.
   */
  GAME_TICK_RATE: z.coerce.number().int().min(1).max(120).default(GAME.TICK_RATE),
  GAME_SNAPSHOT_RATE: z.coerce.number().int().min(1).max(60).default(GAME.SNAPSHOT_RATE),
});

export interface GameConfig {
  env: 'development' | 'test' | 'production';
  port: number;
  logLevel: string;
  /** Must equal the API's: the game server verifies tokens the API signed. */
  jwtAccessSecret: string;
  usingDevSecrets: boolean;
  /**
   * "postgres": results go to PostgreSQL, rooms and the cross-task relay use Redis.
   * "memory": a single process with nothing to connect to; results are only logged.
   */
  dataStore: 'postgres' | 'memory';
  databaseUrl: string;
  redisUrl: string;
  instanceId: string;
  matchDurationSeconds: number;
  countdownSeconds: number;
  snapshotRate: number;
}

// The same development defaults as services/api/src/config.ts. Both must match for tokens to verify.
const DEV_JWT_SECRET = 'dev-only-jwt-secret-not-for-production-0123456789abcdef';
const DEV_DATABASE_URL = 'postgres://neon:neon-local-only@localhost:5432/neon_arena';
const DEV_REDIS_URL = 'redis://localhost:6379';
const MIN_SECRET_LENGTH = 32;

export class ConfigError extends Error {
  constructor(problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GameConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
  }
  const values = parsed.data;
  const production = values.NODE_ENV === 'production';
  const problems: string[] = [];

  const secret = values.JWT_ACCESS_SECRET?.trim() ?? '';
  if (production && (secret === '' || secret === DEV_JWT_SECRET)) {
    problems.push('JWT_ACCESS_SECRET: required in production (inject it from Secrets Manager)');
  } else if (secret !== '' && secret.length < MIN_SECRET_LENGTH) {
    problems.push(`JWT_ACCESS_SECRET: must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  if (values.GAME_TICK_RATE !== GAME.TICK_RATE) {
    problems.push(`GAME_TICK_RATE: the simulation is compiled at ${GAME.TICK_RATE} Hz and cannot run at ${values.GAME_TICK_RATE}`);
  }
  if (values.GAME_SNAPSHOT_RATE > GAME.TICK_RATE) {
    problems.push(`GAME_SNAPSHOT_RATE: ${values.GAME_SNAPSHOT_RATE} exceeds the ${GAME.TICK_RATE} Hz simulation rate; more than one snapshot per tick is not possible`);
  }
  const databaseUrl = values.DATABASE_URL?.trim() ?? '';
  const redisUrl = values.REDIS_URL?.trim() ?? '';
  if (production) {
    if (values.DATA_STORE !== 'postgres') problems.push('DATA_STORE: must be postgres in production');
    if (!databaseUrl) problems.push('DATABASE_URL: required in production (inject it from Secrets Manager)');
    if (!redisUrl) problems.push('REDIS_URL: required in production');
  }
  if (problems.length > 0) throw new ConfigError(problems);

  return {
    env: values.NODE_ENV,
    port: values.GAME_PORT,
    logLevel: values.NODE_ENV === 'test' && !env.LOG_LEVEL ? 'silent' : values.LOG_LEVEL,
    jwtAccessSecret: secret || DEV_JWT_SECRET,
    usingDevSecrets: secret === '',
    dataStore: values.DATA_STORE,
    databaseUrl: databaseUrl || DEV_DATABASE_URL,
    redisUrl: redisUrl || DEV_REDIS_URL,
    instanceId: values.INSTANCE_ID ?? `${hostname().replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 40)}-${randomBytes(3).toString('hex')}`,
    matchDurationSeconds: values.MATCH_DURATION_SECONDS,
    countdownSeconds: values.MATCH_COUNTDOWN_SECONDS,
    snapshotRate: values.GAME_SNAPSHOT_RATE,
  };
}
