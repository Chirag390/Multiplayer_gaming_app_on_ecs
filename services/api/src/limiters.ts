import type { Redis } from 'ioredis';
import { RateLimiterMemory, RateLimiterRedis } from 'rate-limiter-flexible';
import type { LimiterFactory } from './routes/deps';

/** Counters live in this process. Fine for tests and a single instance; wrong for several. */
export const memoryLimiters: LimiterFactory = {
  create: (_name, pointsPerMinute) => new RateLimiterMemory({ points: pointsPerMinute, duration: 60 }),
};

/**
 * Counters live in Redis, so the limit is per client across every API task. With
 * in-memory counters, three tasks behind a load balancer would each allow the full
 * budget, and a "10 logins a minute" rule would really be 30.
 *
 * If Redis is unreachable the limiter falls back to an in-memory one (insuranceLimiter)
 * instead of failing every request: a degraded limit is better than an API outage
 * caused by its own protection.
 */
export function redisLimiters(redis: Redis): LimiterFactory {
  return {
    create: (name, pointsPerMinute) =>
      new RateLimiterRedis({
        storeClient: redis,
        keyPrefix: `rl:${name}`,
        points: pointsPerMinute,
        duration: 60,
        insuranceLimiter: new RateLimiterMemory({ points: pointsPerMinute, duration: 60 }),
      }),
  };
}
