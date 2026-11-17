import type {
  AuthResult,
  ErrorCode,
  GameType,
  LeaderboardPage,
  LoginInput,
  MatchDetail,
  MatchPlayerResult,
  MatchSummary,
  Page,
  PlayerStats,
  PublicUser,
  RegisterInput,
  RoomInfo,
  RoomTicket,
  UpdateProfileInput,
  User,
} from '@neon-arena/shared';

/** Every failed call rejects with this, whichever implementation is in use. */
export class ApiError extends Error {
  readonly code: ErrorCode | string;
  readonly status: number;
  readonly details: { path: string; message: string }[];
  readonly requestId?: string;

  constructor(
    code: ErrorCode | string,
    message: string,
    status = 0,
    details: { path: string; message: string }[] = [],
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.requestId = requestId;
  }
}

/** What the browser reports after a locally simulated match. Phase 2 only. */
export interface LocalMatchReport {
  game: GameType;
  roomCode: string;
  durationSeconds: number;
  players: (Omit<MatchPlayerResult, 'userId'> & { userId: string; isBot: boolean })[];
}

/**
 * The one interface the UI talks to. Two implementations exist:
 *   http.ts  - calls the real REST API (docs/04-api-contract.md)
 *   mock.ts  - an in-browser stand-in so every screen works before the backend exists
 * Screens never know which one they got.
 */
export interface Api {
  register(input: RegisterInput): Promise<AuthResult>;
  login(input: LoginInput): Promise<AuthResult>;
  /** Called once on page load: turns a still-valid refresh cookie back into a session. */
  restoreSession(): Promise<AuthResult | null>;
  logout(): Promise<void>;

  getMe(): Promise<User>;
  updateMe(patch: UpdateProfileInput): Promise<User>;
  getUser(id: string): Promise<PublicUser>;
  getStats(userId: string): Promise<PlayerStats>;

  listMatches(cursor?: string | null): Promise<Page<MatchSummary>>;
  getMatch(id: string): Promise<MatchDetail>;

  getLeaderboard(limit?: number, offset?: number): Promise<LeaderboardPage>;

  createRoom(maxPlayers: number, game?: GameType): Promise<RoomTicket>;
  joinRoom(code: string): Promise<RoomTicket>;
  getRoom(code: string): Promise<RoomInfo>;

  /**
   * A valid access token for the game server's socket handshake, refreshing the session
   * first if needed. Only the HTTP implementation has one; the mock has no server to talk to.
   */
  getAccessToken?(): Promise<string | null>;

  /**
   * Mock only: stores the result of a practice game played in the browser. With a real
   * backend the browser never reports a result; the game server decides it and stores it.
   */
  recordLocalMatch?(report: LocalMatchReport): Promise<void>;
}
