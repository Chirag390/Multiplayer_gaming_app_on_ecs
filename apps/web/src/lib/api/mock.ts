import {
  DEFAULT_AVATAR_COLOR,
  ERROR_CODES,
  GAME,
  generateRoomCode,
  isValidRoomCode,
  loginSchema,
  normalizeRoomCode,
  registerSchema,
  updateProfileSchema,
  type AuthResult,
  type GameType,
  type LeaderboardEntry,
  type MatchDetail,
  type MatchEndReason,
  type MatchPlayerResult,
  type MatchSummary,
  type PlayerStats,
  type PublicUser,
  type RoomStatus,
  type User,
} from '@neon-arena/shared';
import type { z } from 'zod';
import { BOTS, botColor, isBotId } from '../../game/botRoster';
import type { KeyValueStore } from '../storage';
import { ApiError, type Api } from './types';

/**
 * In-browser stand-in for the backend (Phase 2).
 *
 * It follows docs/04-api-contract.md: same shapes, same error codes, same status
 * numbers. That makes it a real test of the UI, and it means switching to the
 * HTTP client in Phase 3 changes one line (lib/api/index.ts) and no screens.
 *
 * It is a development tool, not a security model. Everything is stored in this
 * browser. Real password hashing (argon2id) and real tokens happen on the server.
 */

/** A room that always exists, so the join-by-code flow can be tried without a second browser. */
export const DEMO_ROOM_CODE = 'ARENA2';

const STORAGE_KEY = 'neon-arena.mock.v1';
const PAGE_SIZE = 20;

interface StoredUser extends User {
  salt: string;
  passwordHash: string;
}

interface StoredMatch {
  id: string;
  /** Missing on matches saved by the first versions; those were all battles. */
  game?: string;
  roomCode: string;
  endedAt: string;
  durationSeconds: number;
  endedReason: MatchEndReason;
  players: MatchPlayerResult[];
}

interface StoredRoom {
  code: string;
  game?: GameType;
  hostId: string;
  maxPlayers: number;
  status: RoomStatus;
}

interface Db {
  users: StoredUser[];
  sessionUserId: string | null;
  matches: StoredMatch[];
  rooms: StoredRoom[];
}

interface Totals {
  matchesPlayed: number;
  wins: number;
  eliminations: number;
  deaths: number;
  totalScore: number;
}

interface MockOptions {
  store: KeyValueStore;
  /** Artificial delay per call, so loading states are visible during development. 0 in tests. */
  latencyMs?: number;
}

export function createMockApi({ store, latencyMs = 150 }: MockOptions): Api {
  function load(): Db {
    const raw = store.get(STORAGE_KEY);
    if (raw) {
      try {
        return JSON.parse(raw) as Db;
      } catch {
        // Corrupt data: start again rather than break every screen.
      }
    }
    return { users: [], sessionUserId: null, matches: [], rooms: [] };
  }

  function save(db: Db): void {
    store.set(STORAGE_KEY, JSON.stringify(db));
  }

  async function call<T>(work: (db: Db) => T | Promise<T>): Promise<T> {
    if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
    const db = load();
    const result = await work(db);
    save(db);
    return result;
  }

  function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
    const result = schema.safeParse(input);
    if (!result.success) {
      throw new ApiError(
        ERROR_CODES.VALIDATION_ERROR,
        'Some fields need fixing.',
        400,
        result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      );
    }
    return result.data;
  }

  function currentUser(db: Db): StoredUser {
    const user = db.users.find((u) => u.id === db.sessionUserId);
    if (!user) throw new ApiError(ERROR_CODES.UNAUTHORIZED, 'Log in to continue.', 401);
    return user;
  }

  function totalsFor(db: Db, id: string): Totals {
    const seed = BOTS.find((b) => b.id === id)?.seed;
    const totals: Totals = {
      matchesPlayed: seed?.matchesPlayed ?? 0,
      wins: seed?.wins ?? 0,
      eliminations: seed?.eliminations ?? 0,
      deaths: seed?.deaths ?? 0,
      totalScore: (seed?.eliminations ?? 0) * GAME.SCORE_PER_ELIMINATION,
    };
    for (const match of db.matches) {
      const line = match.players.find((p) => p.userId === id);
      if (!line) continue;
      totals.matchesPlayed += 1;
      totals.eliminations += line.eliminations;
      totals.deaths += line.deaths;
      totals.totalScore += line.score;
      if (line.placement === 1 && line.score > 0) totals.wins += 1;
    }
    return totals;
  }

  function leaderboard(db: Db): LeaderboardEntry[] {
    const entries = [
      ...db.users.map((u) => ({ userId: u.id, displayName: u.displayName, avatarColor: u.avatarColor })),
      ...BOTS.map((b, i) => ({ userId: b.id, displayName: b.name, avatarColor: botColor(i) })),
    ]
      .map((entry) => ({ ...entry, ...totalsFor(db, entry.userId) }))
      .filter((entry) => entry.matchesPlayed > 0)
      .sort((a, b) => b.totalScore - a.totalScore || b.wins - a.wins || a.displayName.localeCompare(b.displayName));
    return entries.map((entry, index) => ({
      rank: index + 1,
      userId: entry.userId,
      displayName: entry.displayName,
      avatarColor: entry.avatarColor,
      totalScore: entry.totalScore,
      wins: entry.wins,
      matchesPlayed: entry.matchesPlayed,
    }));
  }

  function summarise(match: StoredMatch) {
    const winner = match.players.find((p) => p.placement === 1 && p.score > 0) ?? null;
    return {
      id: match.id,
      game: match.game ?? 'battle',
      roomCode: match.roomCode,
      endedAt: match.endedAt,
      durationSeconds: match.durationSeconds,
      playerCount: match.players.length,
      winnerUserId: winner?.userId ?? null,
      winnerName: winner?.displayName ?? null,
      endedReason: match.endedReason,
    };
  }

  function session(user: StoredUser): AuthResult {
    return { user: toUser(user), accessToken: `mock.${user.id}.${newId()}` };
  }

  return {
    register: (input) =>
      call(async (db) => {
        const data = parse(registerSchema, input);
        if (db.users.some((u) => u.username.toLowerCase() === data.username.toLowerCase())) {
          throw new ApiError(ERROR_CODES.USERNAME_TAKEN, 'That username is taken. Try another.', 409, [
            { path: 'username', message: 'That username is taken' },
          ]);
        }
        if (db.users.some((u) => u.email === data.email)) {
          throw new ApiError(ERROR_CODES.EMAIL_TAKEN, 'An account with that email already exists. Log in instead.', 409, [
            { path: 'email', message: 'Already registered' },
          ]);
        }
        const salt = newId();
        const user: StoredUser = {
          id: newId(),
          username: data.username,
          email: data.email,
          displayName: data.username,
          avatarColor: DEFAULT_AVATAR_COLOR,
          createdAt: new Date().toISOString(),
          salt,
          passwordHash: await digest(salt + data.password),
        };
        db.users.push(user);
        db.sessionUserId = user.id;
        return session(user);
      }),

    login: (input) =>
      call(async (db) => {
        const data = parse(loginSchema, input);
        const identifier = data.identifier.toLowerCase();
        const user = db.users.find((u) => u.email === identifier || u.username.toLowerCase() === identifier);
        // Same message whether the account exists or not, so the form cannot be used to discover usernames.
        const failure = new ApiError(ERROR_CODES.INVALID_CREDENTIALS, 'Wrong email, username or password.', 401);
        if (!user) throw failure;
        if ((await digest(user.salt + data.password)) !== user.passwordHash) throw failure;
        db.sessionUserId = user.id;
        return session(user);
      }),

    restoreSession: () =>
      call((db) => {
        const user = db.users.find((u) => u.id === db.sessionUserId);
        return user ? session(user) : null;
      }),

    logout: () =>
      call((db) => {
        db.sessionUserId = null;
      }),

    getMe: () => call((db) => toUser(currentUser(db))),

    updateMe: (patch) =>
      call((db) => {
        const user = currentUser(db);
        const data = parse(updateProfileSchema, patch);
        if (data.displayName !== undefined) user.displayName = data.displayName;
        if (data.avatarColor !== undefined) user.avatarColor = data.avatarColor;
        return toUser(user);
      }),

    getUser: (id) =>
      call((db): PublicUser => {
        const user = db.users.find((u) => u.id === id);
        if (user) return toPublicUser(user);
        const botIndex = BOTS.findIndex((b) => b.id === id);
        const bot = BOTS[botIndex];
        if (bot) {
          return {
            id: bot.id,
            username: bot.name.toLowerCase(),
            displayName: bot.name,
            avatarColor: botColor(botIndex),
            createdAt: '2026-01-01T00:00:00.000Z',
          };
        }
        throw new ApiError(ERROR_CODES.NOT_FOUND, 'That player does not exist.', 404);
      }),

    getStats: (userId) =>
      call((db): PlayerStats => {
        if (!db.users.some((u) => u.id === userId) && !isBotId(userId)) {
          throw new ApiError(ERROR_CODES.NOT_FOUND, 'That player does not exist.', 404);
        }
        const totals = totalsFor(db, userId);
        return {
          userId,
          ...totals,
          winRate: totals.matchesPlayed ? totals.wins / totals.matchesPlayed : 0,
          kdRatio: totals.deaths ? totals.eliminations / totals.deaths : totals.eliminations,
          rank: leaderboard(db).find((entry) => entry.userId === userId)?.rank ?? null,
        };
      }),

    listMatches: (cursor) =>
      call((db) => {
        const me = currentUser(db);
        const mine = db.matches
          .filter((m) => m.players.some((p) => p.userId === me.id))
          .sort((a, b) => b.endedAt.localeCompare(a.endedAt));
        const start = cursor ? Number(cursor) || 0 : 0;
        const items: MatchSummary[] = mine.slice(start, start + PAGE_SIZE).map((match) => ({
          ...summarise(match),
          me: match.players.find((p) => p.userId === me.id)!,
        }));
        const next = start + PAGE_SIZE;
        return { items, nextCursor: next < mine.length ? String(next) : null };
      }),

    getMatch: (id) =>
      call((db): MatchDetail => {
        const me = currentUser(db);
        const match = db.matches.find((m) => m.id === id && m.players.some((p) => p.userId === me.id));
        if (!match) throw new ApiError(ERROR_CODES.NOT_FOUND, 'That match does not exist.', 404);
        return { ...summarise(match), players: [...match.players].sort((a, b) => a.placement - b.placement) };
      }),

    getLeaderboard: (limit = 50, offset = 0) =>
      call((db) => {
        const all = leaderboard(db);
        const size = Math.max(1, Math.min(100, limit));
        return { items: all.slice(offset, offset + size), total: all.length };
      }),

    createRoom: (maxPlayers, game = 'battle') =>
      call((db) => {
        const me = currentUser(db);
        const size = Math.max(GAME.ROOM_MIN_PLAYERS, Math.min(GAME.ROOM_MAX_PLAYERS, Math.round(maxPlayers)));
        let code = generateRoomCode();
        while (code === DEMO_ROOM_CODE || db.rooms.some((r) => r.code === code)) code = generateRoomCode();
        db.rooms.push({ code, game, hostId: me.id, maxPlayers: size, status: 'lobby' });
        db.rooms = db.rooms.slice(-50); // keep the mock store from growing without limit
        return { code, game, maxPlayers: size, roomTicket: `mock-ticket.${code}.${me.id}`, isHost: true };
      }),

    joinRoom: (rawCode) =>
      call((db) => {
        const me = currentUser(db);
        const code = normalizeRoomCode(rawCode);
        if (!isValidRoomCode(code)) {
          throw new ApiError(ERROR_CODES.VALIDATION_ERROR, 'Room codes are 6 letters and numbers.', 400);
        }
        const room = findRoom(db, code);
        if (!room) {
          throw new ApiError(ERROR_CODES.ROOM_NOT_FOUND, `No room with the code ${code}. Check it with the host.`, 404);
        }
        return {
          code,
          game: 'battle',
          maxPlayers: room.maxPlayers,
          roomTicket: `mock-ticket.${code}.${me.id}`,
          isHost: room.hostId === me.id,
        };
      }),

    getRoom: (rawCode) =>
      call((db) => {
        currentUser(db);
        const code = normalizeRoomCode(rawCode);
        const room = findRoom(db, code);
        if (!room) {
          throw new ApiError(ERROR_CODES.ROOM_NOT_FOUND, `No room with the code ${code}.`, 404);
        }
        return {
          code,
          game: 'battle',
          status: room.status,
          playerCount: 1,
          maxPlayers: room.maxPlayers,
          hostId: room.hostId,
        };
      }),

    recordLocalMatch: (report) =>
      call((db) => {
        currentUser(db);
        db.matches.push({
          id: newId(),
          game: report.game,
          roomCode: report.roomCode,
          endedAt: new Date().toISOString(),
          durationSeconds: report.durationSeconds,
          endedReason: 'timer',
          players: report.players.map((p) => ({
            userId: p.userId,
            displayName: p.displayName,
            avatarColor: p.avatarColor,
            eliminations: p.eliminations,
            deaths: p.deaths,
            score: p.score,
            placement: p.placement,
          })),
        });
        db.matches = db.matches.slice(-200);
      }),
  };
}

function findRoom(db: Db, code: string): StoredRoom | null {
  if (code === DEMO_ROOM_CODE) return { code, game: 'battle', hostId: BOTS[0]!.id, maxPlayers: 6, status: 'lobby' };
  return db.rooms.find((r) => r.code === code) ?? null;
}

function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarColor: user.avatarColor,
    createdAt: user.createdAt,
  };
}

function toUser(user: StoredUser): User {
  return { ...toPublicUser(user), email: user.email };
}

/** crypto.randomUUID only exists on https and localhost, so fall back when the page is opened another way. */
function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

async function digest(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Not a secure context (plain http on a LAN address): a weak hash is acceptable for a mock that never leaves this browser.
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}
