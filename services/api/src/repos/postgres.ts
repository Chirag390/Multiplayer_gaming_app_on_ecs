import { recordMatch, redisKeys, type MatchEndReason, type MatchPlayerResult } from '@neon-arena/shared';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Logger } from 'pino';
import { inTransaction } from '../db';
import { createRedisRoomStore } from './redisRooms';
import {
  UniqueViolation,
  type DependencyHealth,
  type LeaderboardRow,
  type MatchRecord,
  type MatchRepo,
  type RefreshTokenRecord,
  type RefreshTokenRepo,
  type Repos,
  type StatTotals,
  type UserRecord,
  type UserRepo,
} from './types';

/*
  PostgreSQL implementations of the repository interfaces in types.ts. The routes do not
  know this file exists: they were written against the interfaces in Phase 3, and the
  same tests run against both implementations (src/test/repos.test.ts).

  Rules followed in every query below:
  - Always parameters ($1, $2 ...), never string concatenation. That is what makes SQL
    injection impossible, whatever a player types into a username.
  - Select named columns, never *, so adding a column later cannot change what is returned.
  - Rows are converted to records in one place per table (toUser, toMatch ...).
*/

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id from a URL that is not a UUID cannot exist, and PostgreSQL would reject it with an error. */
const isUuid = (value: string) => UUID.test(value);

type Row = Record<string, unknown>;

const USER_COLUMNS = 'id, username, email, password_hash, display_name, avatar_color, created_at';

function toUser(row: Row): UserRecord {
  return {
    id: String(row.id),
    username: String(row.username),
    email: String(row.email),
    passwordHash: String(row.password_hash),
    displayName: String(row.display_name),
    avatarColor: String(row.avatar_color),
    createdAt: row.created_at as Date,
  };
}

/** PostgreSQL error 23505 is a UNIQUE violation; the constraint name says which column. */
function asUniqueViolation(error: unknown): UniqueViolation | null {
  const pgError = error as { code?: string; constraint?: string };
  if (pgError?.code !== '23505') return null;
  return new UniqueViolation(pgError.constraint?.includes('email') ? 'email' : 'username');
}

function userRepo(pool: pg.Pool): UserRepo {
  return {
    async create(input) {
      try {
        const { rows } = await pool.query(
          `INSERT INTO users (username, email, password_hash, display_name, avatar_color)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING ${USER_COLUMNS}`,
          [input.username, input.email, input.passwordHash, input.displayName, input.avatarColor],
        );
        return toUser(rows[0]!);
      } catch (error) {
        // Two people registering the same name at the same moment both pass the route's
        // "is it taken?" check; the UNIQUE constraint is what actually decides.
        throw asUniqueViolation(error) ?? error;
      }
    },
    async findById(id) {
      if (!isUuid(id)) return null;
      const { rows } = await pool.query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
      return rows[0] ? toUser(rows[0]) : null;
    },
    async findByEmail(email) {
      // citext column: the comparison is case-insensitive without lower() on either side.
      const { rows } = await pool.query(`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [email]);
      return rows[0] ? toUser(rows[0]) : null;
    },
    async findByUsername(username) {
      const { rows } = await pool.query(`SELECT ${USER_COLUMNS} FROM users WHERE username = $1`, [username]);
      return rows[0] ? toUser(rows[0]) : null;
    },
    async update(id, patch) {
      if (!isUuid(id)) return null;
      const { rows } = await pool.query(
        `UPDATE users
            SET display_name = COALESCE($2, display_name),
                avatar_color = COALESCE($3, avatar_color),
                updated_at   = now()
          WHERE id = $1
          RETURNING ${USER_COLUMNS}`,
        [id, patch.displayName ?? null, patch.avatarColor ?? null],
      );
      return rows[0] ? toUser(rows[0]) : null;
    },
  };
}

const TOKEN_COLUMNS = 'id, user_id, token_hash, expires_at, revoked_at, user_agent, created_at';

function toToken(row: Row): RefreshTokenRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    tokenHash: String(row.token_hash),
    expiresAt: row.expires_at as Date,
    revokedAt: (row.revoked_at as Date | null) ?? null,
    userAgent: String(row.user_agent),
    createdAt: row.created_at as Date,
  };
}

function refreshTokenRepo(pool: pg.Pool): RefreshTokenRepo {
  return {
    async create(input) {
      const { rows } = await pool.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent)
         VALUES ($1, $2, $3, $4)
         RETURNING ${TOKEN_COLUMNS}`,
        [input.userId, input.tokenHash, input.expiresAt, input.userAgent.slice(0, 300)],
      );
      return toToken(rows[0]!);
    },
    async findByHash(tokenHash) {
      const { rows } = await pool.query(`SELECT ${TOKEN_COLUMNS} FROM refresh_tokens WHERE token_hash = $1`, [tokenHash]);
      return rows[0] ? toToken(rows[0]) : null;
    },
    async revoke(id) {
      // "AND revoked_at IS NULL" keeps the first revocation time, which is the one that matters in an investigation.
      await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id]);
    },
    async revokeAllForUser(userId) {
      await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
    },
  };
}

function toPlayer(row: Row): MatchPlayerResult {
  return {
    userId: String(row.user_id),
    displayName: String(row.display_name),
    avatarColor: String(row.avatar_color),
    eliminations: Number(row.eliminations),
    deaths: Number(row.deaths),
    score: Number(row.score),
    placement: Number(row.placement),
  };
}

const MATCH_COLUMNS = 'm.id, m.game, m.room_code, m.started_at, m.ended_at, m.duration_seconds, m.ended_reason';

/** Matches plus their players, with the players fetched in one query for the whole page (not one query per match). */
async function withPlayers(pool: pg.Pool, rows: Row[]): Promise<MatchRecord[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => String(row.id));
  const players = await pool.query(
    `SELECT match_id, user_id, display_name, avatar_color, eliminations, deaths, score, placement
       FROM match_players
      WHERE match_id = ANY($1::uuid[])
      ORDER BY placement, display_name`,
    [ids],
  );
  const byMatch = new Map<string, MatchPlayerResult[]>();
  for (const row of players.rows) {
    const list = byMatch.get(String(row.match_id)) ?? [];
    list.push(toPlayer(row));
    byMatch.set(String(row.match_id), list);
  }
  return rows.map((row) => ({
    id: String(row.id),
    game: String(row.game),
    roomCode: String(row.room_code),
    startedAt: row.started_at as Date,
    endedAt: row.ended_at as Date,
    durationSeconds: Number(row.duration_seconds),
    endedReason: row.ended_reason as MatchEndReason,
    players: byMatch.get(String(row.id)) ?? [],
  }));
}

/*
  Keyset pagination. The cursor is the (ended_at, id) of the last match on the previous
  page, and the next page is "everything strictly older than that". Unlike OFFSET, this
  costs the same on page 500 as on page 1 (it is an index range scan), and a match
  stored while someone is paging cannot make them see a row twice.
  The cursor is opaque to clients: base64url of "<iso time>|<id>".
*/
function encodeCursor(endedAt: Date, id: string): string {
  return Buffer.from(`${endedAt.toISOString()}|${id}`).toString('base64url');
}

function decodeCursor(cursor: string | null): { endedAt: Date; id: string } | null {
  if (!cursor) return null;
  const [time, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const endedAt = new Date(time ?? '');
  // A cursor that does not decode is treated as "from the start", as the memory store does.
  if (!id || !isUuid(id) || Number.isNaN(endedAt.getTime())) return null;
  return { endedAt, id };
}

/** The ranking order. Used by both the leaderboard and rankOf, so a player's rank always matches their row. */
const RANK_ORDER = 'ps.total_score DESC, ps.wins DESC, u.display_name ASC, ps.user_id ASC';

async function findMatch(pool: pg.Pool, id: string): Promise<MatchRecord | null> {
  if (!isUuid(id)) return null;
  const { rows } = await pool.query(`SELECT ${MATCH_COLUMNS} FROM matches m WHERE m.id = $1`, [id]);
  return (await withPlayers(pool, rows))[0] ?? null;
}

function matchRepo(pool: pg.Pool, redis: Redis | null, logger: Logger): MatchRepo {
  return {
    async record(input) {
      const id = await inTransaction(pool, (client) => recordMatch(client, input));
      if (input.id) {
        // A repeated id may have been stored earlier with different data; return what is actually stored.
        const stored = await findMatch(pool, id);
        if (stored) return stored;
      }
      // Cached leaderboard pages are now out of date. Best effort: they expire by themselves anyway.
      await redis?.incr(redisKeys.leaderboardVersion).catch((error: Error) => {
        logger.warn({ err: error.message }, 'could not invalidate the leaderboard cache');
      });
      return { ...input, id };
    },
    findById: (id) => findMatch(pool, id),
    async listForUser(userId, limit, cursor) {
      if (!isUuid(userId)) return { items: [], nextCursor: null };
      const after = decodeCursor(cursor);
      // One extra row tells us whether there is another page, without a COUNT(*).
      const { rows } = await pool.query(
        `SELECT ${MATCH_COLUMNS}
           FROM matches m
           JOIN match_players mp ON mp.match_id = m.id AND mp.user_id = $1
          WHERE $2::timestamptz IS NULL OR (m.ended_at, m.id) < ($2::timestamptz, $3::uuid)
          ORDER BY m.ended_at DESC, m.id DESC
          LIMIT $4`,
        [userId, after?.endedAt ?? null, after?.id ?? null, limit + 1],
      );
      const more = rows.length > limit;
      const items = await withPlayers(pool, rows.slice(0, limit));
      const last = items[items.length - 1];
      return { items, nextCursor: more && last ? encodeCursor(last.endedAt, last.id) : null };
    },
    async totalsFor(userId) {
      const empty: StatTotals = { matchesPlayed: 0, wins: 0, eliminations: 0, deaths: 0, totalScore: 0 };
      if (!isUuid(userId)) return empty;
      const { rows } = await pool.query(
        'SELECT matches_played, wins, eliminations, deaths, total_score FROM player_stats WHERE user_id = $1',
        [userId],
      );
      const row = rows[0];
      if (!row) return empty;
      return {
        matchesPlayed: Number(row.matches_played),
        wins: Number(row.wins),
        eliminations: Number(row.eliminations),
        deaths: Number(row.deaths),
        // bigint arrives as a string (it can exceed what a JS number holds exactly). Scores never get near that.
        totalScore: Number(row.total_score),
      };
    },
    async leaderboard(limit, offset) {
      const [page, count] = await Promise.all([
        pool.query(
          `SELECT ps.user_id, u.display_name, u.avatar_color, ps.matches_played, ps.wins, ps.total_score
             FROM player_stats ps
             JOIN users u ON u.id = ps.user_id
            WHERE ps.matches_played > 0
            ORDER BY ${RANK_ORDER}
            LIMIT $1 OFFSET $2`,
          [limit, offset],
        ),
        pool.query('SELECT count(*)::int AS total FROM player_stats WHERE matches_played > 0'),
      ]);
      const items: LeaderboardRow[] = page.rows.map((row) => ({
        userId: String(row.user_id),
        displayName: String(row.display_name),
        avatarColor: String(row.avatar_color),
        matchesPlayed: Number(row.matches_played),
        wins: Number(row.wins),
        totalScore: Number(row.total_score),
      }));
      return { items, total: Number(count.rows[0]?.total ?? 0) };
    },
    async rankOf(userId) {
      if (!isUuid(userId)) return null;
      // Fine at this game's scale. With millions of players this becomes a materialised
      // view or a Redis sorted set refreshed by the match writer.
      const { rows } = await pool.query(
        `SELECT position FROM (
           SELECT ps.user_id, row_number() OVER (ORDER BY ${RANK_ORDER}) AS position
             FROM player_stats ps
             JOIN users u ON u.id = ps.user_id
            WHERE ps.matches_played > 0
         ) ranked
         WHERE user_id = $1`,
        [userId],
      );
      return rows[0] ? Number(rows[0].position) : null;
    },
  };
}

/**
 * Leaderboard pages are the same for every visitor and change only when a match ends,
 * so they are cached in Redis. The cache key contains a version number that every
 * stored match increments (here, or in the game server), which makes all cached pages
 * stale at once without having to find and delete them. The TTL is a safety net.
 * If Redis fails, the leaderboard is read from PostgreSQL as if there were no cache.
 */
export function cachedLeaderboard(matches: MatchRepo, redis: Redis, logger: Logger, ttlSeconds = 30): MatchRepo {
  return {
    ...matches,
    async leaderboard(limit, offset) {
      let key: string | null;
      try {
        const version = (await redis.get(redisKeys.leaderboardVersion)) ?? '0';
        key = redisKeys.leaderboardPage(version, limit, offset);
        const hit = await redis.get(key);
        if (hit) return JSON.parse(hit) as Awaited<ReturnType<MatchRepo['leaderboard']>>;
      } catch (error) {
        logger.warn({ err: (error as Error).message }, 'leaderboard cache unavailable; reading PostgreSQL');
        key = null;
      }
      const page = await matches.leaderboard(limit, offset);
      if (key) await redis.set(key, JSON.stringify(page), 'EX', ttlSeconds).catch(() => undefined);
      return page;
    },
  };
}

async function check(name: string, probe: () => Promise<unknown>): Promise<DependencyHealth> {
  try {
    await Promise.race([
      probe(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timed out after 2s')), 2000).unref()),
    ]);
    return { name, ok: true };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : 'check failed' };
  }
}

/** The production data layer: accounts, tokens and matches in PostgreSQL; rooms and caches in Redis. */
export function createPostgresRepos(pool: pg.Pool, redis: Redis, logger: Logger): Repos {
  return {
    users: userRepo(pool),
    refreshTokens: refreshTokenRepo(pool),
    matches: cachedLeaderboard(matchRepo(pool, redis, logger), redis, logger),
    rooms: createRedisRoomStore(redis),
    async health() {
      return Promise.all([check('postgres', () => pool.query('SELECT 1')), check('redis', () => redis.ping())]);
    },
  };
}

/** For tests that exercise PostgreSQL without Redis. */
export function createPostgresMatchRepo(pool: pg.Pool, logger: Logger): MatchRepo {
  return matchRepo(pool, null, logger);
}
export { userRepo as createPostgresUserRepo, refreshTokenRepo as createPostgresRefreshTokenRepo };
