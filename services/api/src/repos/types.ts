import type { GameType, MatchEndReason, MatchPlayerResult, RoomStatus } from '@neon-arena/shared';

/**
 * The data access layer, as interfaces. Routes depend on these, never on a
 * database driver. Phase 3 supplies in-memory implementations (memory.ts);
 * Phase 5 adds PostgreSQL and Redis implementations of the same interfaces and
 * no route changes. It is also what makes the API testable without a database.
 */

export interface UserRecord {
  id: string;
  username: string;
  email: string;
  passwordHash: string;
  displayName: string;
  avatarColor: string;
  createdAt: Date;
}

/** Thrown by UserRepo.create when the username or email is taken, the way a UNIQUE constraint would. */
export class UniqueViolation extends Error {
  constructor(readonly field: 'username' | 'email') {
    super(`${field} already exists`);
    this.name = 'UniqueViolation';
  }
}

export interface UserRepo {
  create(user: Omit<UserRecord, 'id' | 'createdAt'>): Promise<UserRecord>;
  findById(id: string): Promise<UserRecord | null>;
  /** Case-insensitive, as the citext columns will be. */
  findByEmail(email: string): Promise<UserRecord | null>;
  findByUsername(username: string): Promise<UserRecord | null>;
  update(id: string, patch: Partial<Pick<UserRecord, 'displayName' | 'avatarColor'>>): Promise<UserRecord | null>;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  /** SHA-256 of the token. The token itself is never stored. */
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  userAgent: string;
  createdAt: Date;
}

export interface RefreshTokenRepo {
  create(token: Omit<RefreshTokenRecord, 'id' | 'createdAt' | 'revokedAt'>): Promise<RefreshTokenRecord>;
  findByHash(tokenHash: string): Promise<RefreshTokenRecord | null>;
  revoke(id: string): Promise<void>;
  revokeAllForUser(userId: string): Promise<void>;
}

/** A match about to be stored. New matches are always of a game that exists today. */
export type NewMatch = Omit<MatchRecord, 'id' | 'game'> & { id?: string; game: GameType };

export interface MatchRecord {
  id: string;
  /** "battle" for every match recorded now; older rows may hold the removed "race" mode. */
  game: string;
  roomCode: string;
  startedAt: Date;
  endedAt: Date;
  durationSeconds: number;
  endedReason: MatchEndReason;
  players: MatchPlayerResult[];
}

export interface StatTotals {
  matchesPlayed: number;
  wins: number;
  eliminations: number;
  deaths: number;
  totalScore: number;
}

export interface LeaderboardRow extends Pick<StatTotals, 'matchesPlayed' | 'wins' | 'totalScore'> {
  userId: string;
  displayName: string;
  avatarColor: string;
}

export interface MatchRepo {
  /**
   * Stores a finished match and updates every player's totals. One transaction in PostgreSQL.
   * An `id` that is already stored is not stored again (safe to retry).
   */
  record(match: NewMatch): Promise<MatchRecord>;
  findById(id: string): Promise<MatchRecord | null>;
  /** Newest first. `cursor` is the value returned as nextCursor by the previous page. */
  listForUser(userId: string, limit: number, cursor: string | null): Promise<{ items: MatchRecord[]; nextCursor: string | null }>;
  totalsFor(userId: string): Promise<StatTotals>;
  /** Players with at least one match, by lifetime score. */
  leaderboard(limit: number, offset: number): Promise<{ items: LeaderboardRow[]; total: number }>;
  /** 1-based position on the leaderboard, or null for a player with no matches. */
  rankOf(userId: string): Promise<number | null>;
}

export interface RoomRecord {
  code: string;
  game: GameType;
  hostId: string;
  status: RoomStatus;
  maxPlayers: number;
  playerIds: string[];
  createdAt: Date;
}

/** Rooms are short-lived and belong in Redis (Phase 5). Entries expire on their own. */
export interface RoomStore {
  create(room: Pick<RoomRecord, 'game' | 'hostId' | 'maxPlayers'>): Promise<RoomRecord>;
  get(code: string): Promise<RoomRecord | null>;
  /** Returns the updated room, or null if the room no longer exists. Adding a player twice is harmless. */
  addPlayer(code: string, userId: string): Promise<RoomRecord | null>;
}

export interface DependencyHealth {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface Repos {
  users: UserRepo;
  refreshTokens: RefreshTokenRepo;
  matches: MatchRepo;
  rooms: RoomStore;
  /** What /ready reports. Phase 5 makes this ping PostgreSQL and Redis. */
  health(): Promise<DependencyHealth[]>;
}
