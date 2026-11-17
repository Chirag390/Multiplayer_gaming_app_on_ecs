import { randomUUID } from 'node:crypto';
import { generateRoomCode } from '@neon-arena/shared';
import {
  UniqueViolation,
  type LeaderboardRow,
  type MatchRecord,
  type RefreshTokenRecord,
  type Repos,
  type RoomRecord,
  type StatTotals,
  type UserRecord,
} from './types';

const ROOM_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * In-memory implementations of every repository. Everything is lost when the
 * process stops, and two API processes would not see each other's data, so this
 * is for development and tests only. It behaves like the real stores where it
 * matters to callers: unique usernames and emails, case-insensitive lookups,
 * rooms that expire, newest-first paging.
 */
export function createMemoryRepos(now: () => Date = () => new Date()): Repos {
  const users = new Map<string, UserRecord>();
  const refreshTokens = new Map<string, RefreshTokenRecord>();
  const matches: MatchRecord[] = [];
  const rooms = new Map<string, RoomRecord & { expiresAt: number }>();

  function totalsFor(userId: string): StatTotals {
    const totals: StatTotals = { matchesPlayed: 0, wins: 0, eliminations: 0, deaths: 0, totalScore: 0 };
    for (const match of matches) {
      const line = match.players.find((p) => p.userId === userId);
      if (!line) continue;
      totals.matchesPlayed += 1;
      totals.eliminations += line.eliminations;
      totals.deaths += line.deaths;
      totals.totalScore += line.score;
      if (line.placement === 1 && line.score > 0) totals.wins += 1;
    }
    return totals;
  }

  function ranking(): LeaderboardRow[] {
    return [...users.values()]
      .map((user) => ({
        userId: user.id,
        displayName: user.displayName,
        avatarColor: user.avatarColor,
        ...totalsFor(user.id),
      }))
      .filter((row) => row.matchesPlayed > 0)
      .sort((a, b) => b.totalScore - a.totalScore || b.wins - a.wins || a.displayName.localeCompare(b.displayName))
      .map(({ userId, displayName, avatarColor, matchesPlayed, wins, totalScore }) => ({
        userId,
        displayName,
        avatarColor,
        matchesPlayed,
        wins,
        totalScore,
      }));
  }

  return {
    users: {
      async create(input) {
        for (const existing of users.values()) {
          if (existing.username.toLowerCase() === input.username.toLowerCase()) throw new UniqueViolation('username');
          if (existing.email.toLowerCase() === input.email.toLowerCase()) throw new UniqueViolation('email');
        }
        const user: UserRecord = { ...input, id: randomUUID(), createdAt: now() };
        users.set(user.id, user);
        return { ...user };
      },
      async findById(id) {
        const user = users.get(id);
        return user ? { ...user } : null;
      },
      async findByEmail(email) {
        const wanted = email.toLowerCase();
        for (const user of users.values()) if (user.email.toLowerCase() === wanted) return { ...user };
        return null;
      },
      async findByUsername(username) {
        const wanted = username.toLowerCase();
        for (const user of users.values()) if (user.username.toLowerCase() === wanted) return { ...user };
        return null;
      },
      async update(id, patch) {
        const user = users.get(id);
        if (!user) return null;
        if (patch.displayName !== undefined) user.displayName = patch.displayName;
        if (patch.avatarColor !== undefined) user.avatarColor = patch.avatarColor;
        return { ...user };
      },
    },

    refreshTokens: {
      async create(input) {
        const record: RefreshTokenRecord = { ...input, id: randomUUID(), createdAt: now(), revokedAt: null };
        refreshTokens.set(record.id, record);
        return { ...record };
      },
      async findByHash(tokenHash) {
        for (const record of refreshTokens.values()) if (record.tokenHash === tokenHash) return { ...record };
        return null;
      },
      async revoke(id) {
        const record = refreshTokens.get(id);
        if (record && !record.revokedAt) record.revokedAt = now();
      },
      async revokeAllForUser(userId) {
        for (const record of refreshTokens.values()) {
          if (record.userId === userId && !record.revokedAt) record.revokedAt = now();
        }
      },
    },

    matches: {
      async record(input) {
        const existing = input.id ? matches.find((m) => m.id === input.id) : undefined;
        if (existing) return existing; // the same match again: stored once, like the PostgreSQL store
        const match: MatchRecord = { ...input, id: input.id ?? randomUUID() };
        matches.push(match);
        return match;
      },
      async findById(id) {
        return matches.find((m) => m.id === id) ?? null;
      },
      async listForUser(userId, limit, cursor) {
        const mine = matches
          .filter((m) => m.players.some((p) => p.userId === userId))
          .sort((a, b) => b.endedAt.getTime() - a.endedAt.getTime() || b.id.localeCompare(a.id));
        // The cursor is the id of the last match on the previous page.
        const start = cursor ? mine.findIndex((m) => m.id === cursor) + 1 : 0;
        const items = mine.slice(start, start + limit);
        const more = start + limit < mine.length;
        return { items, nextCursor: more && items.length > 0 ? items[items.length - 1]!.id : null };
      },
      async totalsFor(userId) {
        return totalsFor(userId);
      },
      async leaderboard(limit, offset) {
        const all = ranking();
        return { items: all.slice(offset, offset + limit), total: all.length };
      },
      async rankOf(userId) {
        const index = ranking().findIndex((row) => row.userId === userId);
        return index === -1 ? null : index + 1;
      },
    },

    rooms: {
      async create(input) {
        let code = generateRoomCode();
        while (rooms.has(code)) code = generateRoomCode();
        const room = {
          code,
          game: input.game,
          hostId: input.hostId,
          status: 'lobby' as const,
          maxPlayers: input.maxPlayers,
          playerIds: [input.hostId],
          createdAt: now(),
          expiresAt: now().getTime() + ROOM_TTL_MS,
        };
        rooms.set(code, room);
        return toRoom(room);
      },
      async get(code) {
        const room = rooms.get(code);
        if (!room) return null;
        if (room.expiresAt <= now().getTime()) {
          rooms.delete(code);
          return null;
        }
        return toRoom(room);
      },
      async addPlayer(code, userId) {
        const room = rooms.get(code);
        if (!room || room.expiresAt <= now().getTime()) return null;
        if (!room.playerIds.includes(userId)) room.playerIds.push(userId);
        room.expiresAt = now().getTime() + ROOM_TTL_MS;
        return toRoom(room);
      },
    },

    async health() {
      return [{ name: 'memory-store', ok: true, detail: 'in-memory repositories; data is lost on restart' }];
    },
  };
}

function toRoom(room: RoomRecord & { expiresAt: number }): RoomRecord {
  return {
    code: room.code,
    game: room.game,
    hostId: room.hostId,
    status: room.status,
    maxPlayers: room.maxPlayers,
    playerIds: [...room.playerIds],
    createdAt: room.createdAt,
  };
}
