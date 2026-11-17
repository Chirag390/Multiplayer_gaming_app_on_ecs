import { describe, expect, it } from 'vitest';
import { ConfigError, DEV_DATABASE_URL, DEV_JWT_SECRET, DEV_REDIS_URL, loadConfig } from '../config';

const SECRET = 'a-real-secret-with-more-than-thirty-two-characters';
const DATABASE = 'postgres://app:generated-password@db.internal:5432/neon_arena';
const REDIS = 'rediss://cache.internal:6379';

describe('configuration', () => {
  it('applies defaults in development, including the shared development secrets', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({ env: 'development', port: 3000, trustProxy: 0, cookieSecure: false });
    expect(config.usingDevSecrets).toBe(true);
    expect(config.jwtAccessSecret).toBe(DEV_JWT_SECRET);
    expect(config).toMatchObject({ dataStore: 'postgres', databaseUrl: DEV_DATABASE_URL, redisUrl: DEV_REDIS_URL });
  });

  it('refuses to start in production without a real secret', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(ConfigError);
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET: 'replace-with-generated-value' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET: 'too-short' })).toThrow(/32 characters/);
  });

  it('refuses development values and insecure cookies in production', () => {
    const production = { NODE_ENV: 'production', JWT_ACCESS_SECRET: SECRET, DATABASE_URL: DATABASE, REDIS_URL: REDIS };
    expect(() => loadConfig({ ...production, JWT_ACCESS_SECRET: DEV_JWT_SECRET })).toThrow(/development default/);
    expect(() => loadConfig({ ...production, COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
  });

  it('refuses to start in production without PostgreSQL and Redis', () => {
    const production = { NODE_ENV: 'production', JWT_ACCESS_SECRET: SECRET, DATABASE_URL: DATABASE, REDIS_URL: REDIS };
    expect(() => loadConfig({ ...production, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...production, REDIS_URL: '' })).toThrow(/REDIS_URL/);
    // In-memory storage loses every account on restart and is per task: never in production.
    expect(() => loadConfig({ ...production, DATA_STORE: 'memory' })).toThrow(/DATA_STORE/);
  });

  it('accepts a valid production configuration with secure cookies on', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: SECRET,
      DATABASE_URL: DATABASE,
      REDIS_URL: REDIS,
      TRUST_PROXY: '2',
    });
    expect(config).toMatchObject({
      env: 'production',
      cookieSecure: true,
      trustProxy: 2,
      usingDevSecrets: false,
      dataStore: 'postgres',
      databaseUrl: DATABASE,
      redisUrl: REDIS,
    });
  });

  it('names the variable when a value is malformed', () => {
    expect(() => loadConfig({ API_PORT: 'eighty' })).toThrow(/API_PORT/);
    expect(() => loadConfig({ JWT_ACCESS_TTL: 'soon' })).toThrow(/JWT_ACCESS_TTL/);
  });
});
