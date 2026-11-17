import { recordMatch, redisKeys, type MatchToStore } from '@neon-arena/shared';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Logger } from 'pino';

/** A finished game, ready to be stored. The same shape the shared recordMatch() writes. */
export type MatchResult = MatchToStore;

export interface ResultsSink {
  record(result: MatchResult): Promise<void>;
}

interface PostgresSinkOptions {
  pool: pg.Pool;
  /** Optional: told about every stored match so cached leaderboard pages are refreshed. */
  redis?: Redis | null;
  logger: Logger;
  retryDelayMs?: number;
}

/**
 * Writes a finished game straight to PostgreSQL, in one transaction: the match, a row per
 * player, and every player's lifetime totals, or none of them (ADR 0010 is superseded:
 * there is no internal API endpoint any more).
 *
 * The write is retried, because a result that took three minutes to produce should
 * survive the database failing over during a deployment. If every attempt fails, the
 * whole result is written to the log, so nothing is lost silently and it can be
 * replayed by hand.
 */
export function postgresResultsSink({ pool, redis, logger, retryDelayMs = 400 }: PostgresSinkOptions): ResultsSink {
  const attempts = 4;
  return {
    async record(result) {
      let lastError = '';
      for (let attempt = 1; attempt <= attempts; attempt++) {
        const client = await pool.connect().catch((error: Error) => {
          lastError = error.message;
          return null;
        });
        if (client) {
          try {
            await client.query('BEGIN');
            const matchId = await recordMatch(client, result);
            await client.query('COMMIT');
            logger.info({ matchId, room: result.roomCode, game: result.game }, 'match result stored');
            // Every cached leaderboard page is now stale. Best effort: they also expire on their own.
            await redis?.incr(redisKeys.leaderboardVersion).catch(() => undefined);
            return;
          } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            lastError = error instanceof Error ? error.message : String(error);
            // 23xxx are integrity errors (a constraint said no). The same data will be refused again.
            if ((error as { code?: string }).code?.startsWith('23')) break;
          } finally {
            client.release();
          }
        }
        if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, retryDelayMs * 2 ** (attempt - 1)));
      }
      logger.error({ lastError, result }, 'match result could not be stored; full result logged for replay');
    },
  };
}

/** DATA_STORE=memory: there is nowhere to store a result, so it is logged and nothing else. */
export function logResultsSink(logger: Logger): ResultsSink {
  return {
    async record(result) {
      logger.info({ result }, 'match finished (DATA_STORE=memory: result not stored)');
    },
  };
}
