import type { GameType, MatchEndReason, MatchPlayerResult } from './types';

/** Anything that can run a parameterised SQL statement: a pg Pool, or a client inside a transaction. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface MatchToStore {
  /**
   * The game server's own match id. Using it as the primary key makes the write
   * idempotent: if a retry repeats a write that had in fact committed, the second
   * one finds the row and stores nothing twice. Omit it to let PostgreSQL pick one.
   */
  id?: string;
  game: GameType;
  roomCode: string;
  startedAt: Date;
  endedAt: Date;
  durationSeconds: number;
  endedReason: MatchEndReason;
  players: MatchPlayerResult[];
}

/**
 * Writes one finished game: the match, a line per player, and each player's lifetime
 * totals. The caller MUST run it inside a transaction (BEGIN ... COMMIT), so a failure
 * half-way leaves nothing behind. A leaderboard that counted a win for a match that
 * was never stored would be wrong forever.
 *
 * It lives in the shared package because two services store matches the same way:
 * the game server (after a real game) and the API's tests (to set up history).
 * It is server-only code; the browser bundle never includes it.
 */
export async function recordMatch(db: Queryable, match: MatchToStore): Promise<string> {
  const winner = match.players.find((p) => p.placement === 1 && p.score > 0) ?? null;

  const inserted = await db.query(
    `INSERT INTO matches (id, game, room_code, started_at, ended_at, duration_seconds, ended_reason, winner_user_id, player_count)
     VALUES (COALESCE($9::uuid, gen_random_uuid()), $1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [
      match.game,
      match.roomCode,
      match.startedAt,
      match.endedAt,
      match.durationSeconds,
      match.endedReason,
      winner?.userId ?? null,
      match.players.length,
      match.id ?? null,
    ],
  );
  // No row back: this exact match is already stored (a retried write). Nothing more to do.
  if (inserted.rows.length === 0) return match.id!;
  const matchId = String(inserted.rows[0]!.id);

  for (const player of match.players) {
    await db.query(
      `INSERT INTO match_players
         (match_id, user_id, display_name, avatar_color, eliminations, deaths, score, placement)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        matchId,
        player.userId,
        player.displayName,
        player.avatarColor,
        player.eliminations,
        player.deaths,
        player.score,
        player.placement,
      ],
    );

    // Upsert: the first match creates the player's row, every later one adds to it.
    // The addition happens inside PostgreSQL, so two games ending at once cannot lose an update.
    await db.query(
      `INSERT INTO player_stats (user_id, matches_played, wins, eliminations, deaths, total_score)
       VALUES ($1, 1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET
         matches_played = player_stats.matches_played + 1,
         wins           = player_stats.wins + EXCLUDED.wins,
         eliminations   = player_stats.eliminations + EXCLUDED.eliminations,
         deaths         = player_stats.deaths + EXCLUDED.deaths,
         total_score    = player_stats.total_score + EXCLUDED.total_score,
         updated_at     = now()`,
      [player.userId, player === winner ? 1 : 0, player.eliminations, player.deaths, player.score],
    );
  }

  return matchId;
}
