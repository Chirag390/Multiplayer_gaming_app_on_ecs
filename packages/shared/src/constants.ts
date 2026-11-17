/**
 * Game rules. One copy, imported by the browser (prediction, practice mode)
 * and by the game server (the authority). Changing a number here changes it
 * everywhere, which is the whole point of the shared package.
 */
export const GAME = {
  ARENA_WIDTH: 1600,
  ARENA_HEIGHT: 900,

  PLAYER_RADIUS: 18,
  PLAYER_SPEED: 220, // world units per second
  PLAYER_MAX_HP: 100,

  PROJECTILE_RADIUS: 4,
  PROJECTILE_SPEED: 600,
  PROJECTILE_DAMAGE: 25,
  PROJECTILE_LIFETIME_MS: 1200,
  FIRE_COOLDOWN_MS: 250,

  RAPID_FIRE_COOLDOWN_MS: 120,
  SPREAD_ANGLE: 0.16, // radians between the shells of a spread shot

  PICKUP_RADIUS: 16,
  REPAIR_AMOUNT: 50,
  SHIELD_POINTS: 50,
  POWERUP_DURATION_MS: 8000,
  SHIELD_DURATION_MS: 12000,
  /** How long an emptied pad waits before it offers its power-up again. */
  PICKUP_RESPAWN_MS: { repair: 10000, rapid: 15000, shield: 15000, spread: 20000 },

  RESPAWN_DELAY_MS: 3000,
  SPAWN_PROTECTION_MS: 1500,
  SCORE_PER_ELIMINATION: 100,

  TICK_RATE: 30,
  SNAPSHOT_RATE: 20,

  MATCH_DURATION_SECONDS: 180,
  MATCH_COUNTDOWN_SECONDS: 5,

  ROOM_MIN_PLAYERS: 2,
  ROOM_MAX_PLAYERS: 8,
  ROOM_CODE_LENGTH: 6,
} as const;

/** Length of one simulation step in milliseconds. */
export const TICK_MS = 1000 / GAME.TICK_RATE;

/** Player colours, assigned by join order. Index 0 is always the local player in practice mode. */
export const PLAYER_COLORS = [
  '#3df0ff',
  '#ff3d9a',
  '#f7ff3c',
  '#7dff6b',
  '#b18cff',
  '#ff9a3d',
  '#5c8dff',
  '#ff5c5c',
] as const;

export const DEFAULT_AVATAR_COLOR = PLAYER_COLORS[0];
