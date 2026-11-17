import { z } from 'zod';

/**
 * All configuration comes from environment variables and is validated once, at
 * start-up. A missing or malformed value stops the process immediately with a
 * message naming the variable, instead of surfacing later as a strange runtime
 * error. In a container platform that turns a bad deploy into a task that fails
 * its first health check, which is exactly what the ECS circuit breaker watches for.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_ACCESS_TTL: z
    .string()
    .regex(/^\d+[smh]$/, 'use a number followed by s, m or h, for example 15m')
    .default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  ROOM_TICKET_TTL_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  RATE_LIMIT_AUTH_PER_MIN: z.coerce.number().int().min(1).default(10),
  RATE_LIMIT_API_PER_MIN: z.coerce.number().int().min(1).default(120),
  CORS_ORIGIN: z.string().optional(),
  COOKIE_SECURE: z.enum(['true', 'false', '']).optional(),
  DATA_STORE: z.enum(['postgres', 'memory']).default('postgres'),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
});

export interface Config {
  env: 'development' | 'test' | 'production';
  port: number;
  logLevel: string;
  jwtAccessSecret: string;
  /** True when no secret was supplied and the well-known development one is in use. */
  usingDevSecrets: boolean;
  /** 'postgres' is the real thing. 'memory' keeps everything in the process: tests, and running without Docker. */
  dataStore: 'postgres' | 'memory';
  databaseUrl: string;
  redisUrl: string;
  jwtAccessTtl: string;
  refreshTokenTtlDays: number;
  roomTicketTtlSeconds: number;
  trustProxy: number;
  rateLimitAuthPerMin: number;
  rateLimitApiPerMin: number;
  corsOrigin: string | null;
  cookieSecure: boolean;
}

const PLACEHOLDER_SECRETS = new Set(['', 'replace-with-generated-value', 'changeme', 'secret']);

/*
  Development defaults. The API and the game service must hold the same values, and making
  a developer copy values between two .env files before anything works teaches nothing.
  So outside production both services fall back to these well-known values. They are in
  the repository, so they protect nothing, which is why production refuses to start with them.
*/
export const DEV_JWT_SECRET = 'dev-only-jwt-secret-not-for-production-0123456789abcdef';
/** Where `docker compose up -d postgres redis` puts the data stores. Development only. */
export const DEV_DATABASE_URL = 'postgres://neon:neon-local-only@localhost:5432/neon_arena';
export const DEV_REDIS_URL = 'redis://localhost:6379';
const MIN_SECRET_LENGTH = 32;

export class ConfigError extends Error {
  constructor(problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
  }
  const values = parsed.data;
  const production = values.NODE_ENV === 'production';
  const problems: string[] = [];

  const suppliedSecret = values.JWT_ACCESS_SECRET?.trim() ?? '';
  const hasRealSecret = !PLACEHOLDER_SECRETS.has(suppliedSecret);
  if (production && !hasRealSecret) {
    problems.push('JWT_ACCESS_SECRET: required in production (inject it from Secrets Manager)');
  } else if (hasRealSecret && suppliedSecret.length < MIN_SECRET_LENGTH) {
    problems.push(`JWT_ACCESS_SECRET: must be at least ${MIN_SECRET_LENGTH} characters`);
  }

  if (production && suppliedSecret === DEV_JWT_SECRET) {
    problems.push('JWT_ACCESS_SECRET: the development default cannot be used in production');
  }

  const databaseUrl = values.DATABASE_URL?.trim() ?? '';
  const redisUrl = values.REDIS_URL?.trim() ?? '';
  if (production) {
    if (values.DATA_STORE !== 'postgres') problems.push('DATA_STORE: must be postgres in production');
    if (!databaseUrl) problems.push('DATABASE_URL: required in production (inject it from Secrets Manager)');
    if (!redisUrl) problems.push('REDIS_URL: required in production');
  }
  if (production && values.COOKIE_SECURE === 'false') {
    problems.push('COOKIE_SECURE: cannot be false in production');
  }

  if (problems.length > 0) throw new ConfigError(problems);

  return {
    env: values.NODE_ENV,
    port: values.API_PORT,
    logLevel: values.NODE_ENV === 'test' && !env.LOG_LEVEL ? 'silent' : values.LOG_LEVEL,
    jwtAccessSecret: hasRealSecret ? suppliedSecret : DEV_JWT_SECRET,
    usingDevSecrets: !hasRealSecret,
    dataStore: values.DATA_STORE,
    databaseUrl: databaseUrl || DEV_DATABASE_URL,
    redisUrl: redisUrl || DEV_REDIS_URL,
    jwtAccessTtl: values.JWT_ACCESS_TTL,
    refreshTokenTtlDays: values.REFRESH_TOKEN_TTL_DAYS,
    roomTicketTtlSeconds: values.ROOM_TICKET_TTL_SECONDS,
    trustProxy: values.TRUST_PROXY,
    rateLimitAuthPerMin: values.RATE_LIMIT_AUTH_PER_MIN,
    rateLimitApiPerMin: values.RATE_LIMIT_API_PER_MIN,
    corsOrigin: values.CORS_ORIGIN?.trim() || null,
    // Secure cookies are only sent over HTTPS. Local development runs on plain http://localhost.
    cookieSecure: values.COOKIE_SECURE ? values.COOKIE_SECURE === 'true' : production,
  };
}
