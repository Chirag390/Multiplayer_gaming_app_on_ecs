import { z } from 'zod';
import type { Standing } from './sim';
import type { GameType, MatchEndReason, RoomPlayer, RoomStatus } from './types';

/**
 * The real-time wire format (docs/05-realtime-protocol.md): every message that
 * crosses the socket between a browser and the game server. Both sides compile
 * against these types, so a changed field is a compile error on both.
 */

/** Signed tokens are issued by the API and verified by the game server; both must agree on these. */
export const TOKEN_ISSUER = 'neon-arena-api';
export const TOKEN_AUDIENCE = 'neon-arena';

/** One input message. Validated by the server on every arrival. */
export const inputFrameSchema = z.object({
  seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  up: z.boolean(),
  down: z.boolean(),
  left: z.boolean(),
  right: z.boolean(),
  aim: z.number().refine(Number.isFinite),
  fire: z.boolean(),
});

export const joinRoomSchema = z.object({ ticket: z.string().min(1).max(2000) });

export interface RoomStateMsg {
  code: string;
  game: GameType;
  status: RoomStatus;
  hostId: string;
  maxPlayers: number;
  players: RoomPlayer[];
}

export interface MatchStartedMsg {
  matchId: string;
  game: GameType;
  players: RoomPlayer[];
  durationSeconds: number;
}

export interface BattlePlayerSnap {
  id: string;
  x: number;
  y: number;
  aim: number;
  hp: number;
  alive: boolean;
  respawnAt: number;
  protectedUntil: number;
  eliminations: number;
  deaths: number;
  score: number;
  scoreReachedAt: number;
  shield: number;
  shieldUntil: number;
  rapidUntil: number;
  spreadUntil: number;
  streak: number;
  /** The last input sequence number the server has applied for this player. */
  lastSeq: number;
}

export interface ProjectileSnap {
  id: number;
  ownerId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface BattleSnapshot {
  game: 'battle';
  tick: number;
  /** Simulation time in milliseconds since the match started. */
  time: number;
  secondsLeft: number;
  players: BattlePlayerSnap[];
  projectiles: ProjectileSnap[];
  /** Per map pad: the simulation time it offers its power-up again (at or before `time` = ready now). */
  pickups: number[];
}

export type Snapshot = BattleSnapshot;

export interface MatchEndMsg {
  matchId: string;
  game: GameType;
  reason: MatchEndReason;
  battle: Standing[];
}

export interface GameErrorMsg {
  code: string;
  message: string;
}

/** What `room:join` answers through its acknowledgement callback. */
export type JoinAck = { ok: true; room: RoomStateMsg } | { ok: false; code: string; message: string };
export type SimpleAck = { ok: true } | { ok: false; code: string; message: string };
