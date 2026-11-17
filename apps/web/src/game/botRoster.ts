import { PLAYER_COLORS, type RoomPlayer } from '@neon-arena/shared';

/**
 * Stand-in opponents for Phase 2. They fill lobbies, play practice matches and
 * seed the leaderboard so no screen is empty before real players exist.
 * Phase 4 replaces them with real players over Socket.IO; the bots stay as a practice mode.
 */
export interface BotProfile {
  id: string;
  name: string;
  /** Seed lifetime stats so the leaderboard has a believable spread. */
  seed: { matchesPlayed: number; wins: number; eliminations: number; deaths: number };
}

export const BOTS: BotProfile[] = [
  { id: 'bot-kestrel', name: 'Kestrel', seed: { matchesPlayed: 64, wins: 31, eliminations: 402, deaths: 255 } },
  { id: 'bot-vanta', name: 'Vanta', seed: { matchesPlayed: 58, wins: 22, eliminations: 351, deaths: 270 } },
  { id: 'bot-juno', name: 'Juno', seed: { matchesPlayed: 71, wins: 19, eliminations: 338, deaths: 341 } },
  { id: 'bot-rook', name: 'Rook', seed: { matchesPlayed: 40, wins: 14, eliminations: 229, deaths: 198 } },
  { id: 'bot-halcyon', name: 'Halcyon', seed: { matchesPlayed: 37, wins: 9, eliminations: 176, deaths: 190 } },
  { id: 'bot-mirage', name: 'Mirage', seed: { matchesPlayed: 29, wins: 8, eliminations: 141, deaths: 152 } },
  { id: 'bot-sable', name: 'Sable', seed: { matchesPlayed: 22, wins: 4, eliminations: 96, deaths: 131 } },
  { id: 'bot-onyx', name: 'Onyx', seed: { matchesPlayed: 15, wins: 2, eliminations: 58, deaths: 94 } },
  { id: 'bot-pixel', name: 'Pixel', seed: { matchesPlayed: 9, wins: 1, eliminations: 27, deaths: 60 } },
];

export function isBotId(id: string): boolean {
  return id.startsWith('bot-');
}

export function botColor(index: number): string {
  // Colour 0 is reserved for the local player.
  return PLAYER_COLORS[1 + (index % (PLAYER_COLORS.length - 1))]!;
}

/**
 * `count` bots as room players, in a stable order. Pass the local player's colour
 * as `exclude` so no bot is drawn in the same colour as the human.
 */
export function botPlayers(count: number, exclude?: string): RoomPlayer[] {
  const palette = PLAYER_COLORS.filter((color) => color.toLowerCase() !== exclude?.toLowerCase());
  const out: RoomPlayer[] = [];
  for (let i = 0; i < count; i++) {
    const bot = BOTS[i % BOTS.length]!;
    out.push({ id: bot.id, name: bot.name, color: palette[i % palette.length]!, isHost: false, isBot: true });
  }
  return out;
}
