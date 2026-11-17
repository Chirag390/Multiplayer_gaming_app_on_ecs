import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresResultsSink, type MatchResult } from '../results';

/* The game server's half of storage: one finished game in, one transaction out. Needs PostgreSQL. */

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
const MIGRATIONS = fileURLToPath(new URL('../../../../db/migrations', import.meta.url));
let pool: pg.Pool;

describe.runIf(DATABASE_URL)('storing results in PostgreSQL', () => {
  beforeAll(async () => {
    if (!/test/.test(DATABASE_URL)) throw new Error('TEST_DATABASE_URL must name a test database');
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
    // Normally the API's migration runner does this; a fresh test database may not have it yet.
    const { rows } = await pool.query("SELECT to_regclass('public.matches') AS present");
    if (!rows[0].present) {
      for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
        await pool.query(readFileSync(`${MIGRATIONS}/${file}`, 'utf8'));
      }
    }
  });
  afterAll(async () => pool?.end());
  beforeEach(async () => {
    await pool.query('TRUNCATE users, refresh_tokens, matches, match_players, player_stats CASCADE');
  });

  async function user(name: string): Promise<string> {
    const { rows } = await pool.query(
      `INSERT INTO users (username, email, password_hash, display_name) VALUES ($1, $2, 'x', $3) RETURNING id`,
      [name, `${name}@example.com`, name],
    );
    return String(rows[0].id);
  }

  function battle(players: { userId: string; placement: number; score: number }[]): MatchResult {
    return {
      game: 'battle',
      roomCode: 'TANK22',
      startedAt: new Date(Date.now() - 90_000),
      endedAt: new Date(),
      durationSeconds: 90,
      endedReason: 'timer',
      players: players.map((p) => ({ ...p, displayName: 'p', avatarColor: '#3df0ff', eliminations: p.score / 100, deaths: 1 })),
    };
  }

  it('writes the match, every player line and their lifetime totals', async () => {
    const a = await user('alpha');
    const b = await user('bravo');
    await postgresResultsSink({ pool, logger: pino({ level: 'silent' }) }).record(
      battle([{ userId: a, placement: 1, score: 600 }, { userId: b, placement: 2, score: 300 }]),
    );
    const match = await pool.query('SELECT game, winner_user_id, player_count FROM matches');
    expect(match.rows).toEqual([{ game: 'battle', winner_user_id: a, player_count: 2 }]);
    const stats = await pool.query('SELECT user_id, wins, total_score::int AS total FROM player_stats ORDER BY total DESC');
    expect(stats.rows).toEqual([{ user_id: a, wins: 1, total: 600 }, { user_id: b, wins: 0, total: 300 }]);
  });

  it('stores nothing, and logs the whole result for replay, when the data is refused', async () => {
    const a = await user('alpha');
    const lines: Record<string, unknown>[] = [];
    const logger = pino({ level: 'error' }, { write: (text: string) => void lines.push(JSON.parse(text)) });
    // The second player does not exist: the foreign key refuses it half-way through the transaction.
    await postgresResultsSink({ pool, logger, retryDelayMs: 1 }).record(
      battle([{ userId: a, placement: 1, score: 600 }, { userId: '00000000-0000-4000-8000-000000000000', placement: 2, score: 0 }]),
    );
    const counts = await pool.query('SELECT (SELECT count(*) FROM matches)::int AS matches, (SELECT count(*) FROM player_stats)::int AS stats');
    expect(counts.rows[0]).toEqual({ matches: 0, stats: 0 });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ msg: expect.stringMatching(/could not be stored/), result: { roomCode: 'TANK22' } });
  });
});
