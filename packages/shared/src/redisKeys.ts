/**
 * Every Redis key the two services share, in one place. The API creates rooms and the
 * game server updates them, so a typo in either would be a silent bug: the other
 * service would simply never see the data. Server-only; the browser never uses these.
 *
 * Redis holds only state that may be lost: rooms (they expire), which game task owns
 * a room, which tasks are alive, rate-limit counters and a cached leaderboard.
 * Anything that must survive goes to PostgreSQL.
 */

/** A room lives two hours after its last join, then Redis deletes it by itself. */
export const ROOM_TTL_SECONDS = 2 * 60 * 60;

export const redisKeys = {
  /** Hash: game, hostId, status, maxPlayers, createdAt, and owner (the game task running it). */
  room: (code: string) => `room:${code}`,
  /** Set of user ids holding a seat in the room. */
  roomPlayers: (code: string) => `room:${code}:players`,
  /** One key per running game task, refreshed every few seconds. Missing = that task is gone. */
  instance: (instanceId: string) => `game:instance:${instanceId}`,
  /** Pub/sub channel a game task listens on for events relayed from other tasks. */
  instanceChannel: (instanceId: string) => `game:relay:${instanceId}`,
  /** Bumped whenever a match is stored, so every cached leaderboard page becomes stale at once. */
  leaderboardVersion: 'leaderboard:version',
  leaderboardPage: (version: string, limit: number, offset: number) => `leaderboard:v${version}:${limit}:${offset}`,
} as const;
