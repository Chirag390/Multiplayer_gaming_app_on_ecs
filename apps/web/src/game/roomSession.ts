import type { GameType, RoomPlayer } from '@neon-arena/shared';

/**
 * Hands the lobby's roster to the arena screen. Held in memory only: a page
 * reload forgets it and the arena sends the player back to the lobby.
 *
 * Phase 4 replaces this with the live socket connection, which carries the
 * roster itself and survives the move from lobby to arena.
 */
export interface RoomSession {
  code: string;
  game: GameType;
  players: RoomPlayer[];
  isHost: boolean;
}

const sessions = new Map<string, RoomSession>();

export function setRoomSession(session: RoomSession): void {
  sessions.set(session.code, session);
}

export function getRoomSession(code: string): RoomSession | null {
  return sessions.get(code) ?? null;
}

export function clearRoomSession(code: string): void {
  sessions.delete(code);
}
