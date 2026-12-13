import type { PublicUser, User } from '@neon-arena/shared';
import type { Logger } from 'pino';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import type { Config } from '../config';
import type { ApiMetrics } from '../metrics';
import type { Repos, UserRecord } from '../repos/types';
import type { TokenService } from '../services/tokens';

/** Everything a route needs, passed in explicitly. Tests build one of these with their own config and repositories. */
export interface Deps {
  config: Config;
  repos: Repos;
  tokens: TokenService;
  logger: Logger;
  limiters: LimiterFactory;
  /** Prometheus metrics; the app creates one when a caller does not supply it. */
  metrics?: ApiMetrics;
}

/**
 * Makes the rate limiters. In production they count in Redis, so every API task shares
 * one budget per client; in tests they count in memory.
 */
export interface LimiterFactory {
  create(name: string, pointsPerMinute: number): RateLimiterAbstract;
}

/** What other players may see. Deliberately has no email and no password hash. */
export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarColor: user.avatarColor,
    createdAt: user.createdAt.toISOString(),
  };
}

/** What a player may see about themselves. Still no password hash: it is never serialised anywhere. */
export function toUser(user: UserRecord): User {
  return { ...toPublicUser(user), email: user.email };
}
