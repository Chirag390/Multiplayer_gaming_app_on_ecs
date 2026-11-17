/** REST contract types (docs/04-api-contract.md). Used by the web app now and the API in Phase 3. */

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  createdAt: string;
}

export interface User extends PublicUser {
  email: string;
}

export interface AuthResult {
  user: User;
  accessToken: string;
}

export interface PlayerStats {
  userId: string;
  matchesPlayed: number;
  wins: number;
  eliminations: number;
  deaths: number;
  totalScore: number;
  winRate: number; // 0..1
  kdRatio: number;
  rank: number | null; // null until the player has played a match
}

/**
 * The game a room hosts. There is one game, the tank battle; the field stays on rooms,
 * tokens and stored matches so a second mode could be added without changing the contract.
 */
export type GameType = 'battle';

export type MatchEndReason = 'timer' | 'finished' | 'server_shutdown' | 'abandoned';

export interface MatchPlayerResult {
  userId: string;
  displayName: string;
  avatarColor: string;
  eliminations: number;
  deaths: number;
  score: number;
  placement: number; // 1 = winner
}

export interface MatchSummary {
  id: string;
  /** "battle" for every match played now. A database from an earlier version may hold other values. */
  game: string;
  roomCode: string;
  endedAt: string;
  durationSeconds: number;
  playerCount: number;
  winnerUserId: string | null;
  winnerName: string | null;
  endedReason: MatchEndReason;
  /** The requesting player's own line in this match. */
  me: MatchPlayerResult;
}

export interface MatchDetail extends Omit<MatchSummary, 'me'> {
  players: MatchPlayerResult[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  avatarColor: string;
  totalScore: number;
  wins: number;
  matchesPlayed: number;
}

export interface LeaderboardPage {
  items: LeaderboardEntry[];
  total: number;
}

export type RoomStatus = 'lobby' | 'countdown' | 'playing' | 'ended';

export interface RoomInfo {
  code: string;
  game: GameType;
  status: RoomStatus;
  playerCount: number;
  maxPlayers: number;
  hostId: string;
}

export interface RoomTicket {
  code: string;
  game: GameType;
  maxPlayers: number;
  roomTicket: string;
  isHost: boolean;
}

export interface RoomPlayer {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  isBot?: boolean;
}

/** Error body returned by every endpoint. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: { path: string; message: string }[];
  };
}

export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  USERNAME_TAKEN: 'USERNAME_TAKEN',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_FULL: 'ROOM_FULL',
  ROOM_IN_PROGRESS: 'ROOM_IN_PROGRESS',
  RATE_LIMITED: 'RATE_LIMITED',
  NETWORK_ERROR: 'NETWORK_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
