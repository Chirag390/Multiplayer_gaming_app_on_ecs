import { redisKeys, ROOM_TTL_SECONDS } from '@neon-arena/shared';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { migrate } from '../migrate';
import { createMemoryRepos } from '../repos/memory';
import { createPostgresRepos } from '../repos/postgres';
import { UniqueViolation, type NewMatch, type Repos } from '../repos/types';
import { MIGRATIONS, resetStores, TEST_DATABASE_URL, testStores, usingPostgres } from './helpers';

/*
  The repository contract: what every implementation must do, written once and run
  against each one. The memory store always runs; PostgreSQL + Redis runs under
  `npm run test:pg`. If the two ever disagree, a test here fails before a player notices.
*/

const logger = pino({ level: 'silent' });

const stores: [string, () => Promise<Repos>][] = [['memory', async () => createMemoryRepos()]];
if (usingPostgres) {
  stores.push([
    'postgres + redis',
    async () => {
      await resetStores();
      const { pool, redis } = await testStores();
      return createPostgresRepos(pool, redis, logger);
    },
  ]);
}

const newUser = (name: string) => ({
  username: name,
  email: `${name}@example.com`,
  passwordHash: '$argon2id$not-a-real-hash',
  displayName: name,
  avatarColor: '#3df0ff',
});

function battle(players: { userId: string; score: number; placement: number }[], endedAt = new Date()): NewMatch {
  return {
    game: 'battle',
    roomCode: 'ABC234',
    startedAt: new Date(endedAt.getTime() - 180_000),
    endedAt,
    durationSeconds: 180,
    endedReason: 'timer',
    players: players.map((p) => ({ ...p, displayName: p.userId.slice(0, 4), avatarColor: '#3df0ff', eliminations: 1, deaths: 1 })),
  };
}

describe.each(stores)('repositories: %s', (_name, make) => {
  it('treats usernames and emails as case-insensitive and unique, and says which one clashed', async () => {
    const repos = await make();
    const vex = await repos.users.create(newUser('Vex'));
    expect((await repos.users.findByUsername('vEX'))?.id).toBe(vex.id);
    expect((await repos.users.findByEmail('VEX@EXAMPLE.COM'))?.id).toBe(vex.id);

    await expect(repos.users.create({ ...newUser('vex'), email: 'other@example.com' })).rejects.toEqual(new UniqueViolation('username'));
    const clash = await repos.users.create({ ...newUser('other'), email: 'Vex@Example.com' }).catch((error: unknown) => error);
    expect(clash).toBeInstanceOf(UniqueViolation);
    expect((clash as UniqueViolation).field).toBe('email');
  });

  it('updates only the fields given, and answers null for an id that does not exist', async () => {
    const repos = await make();
    const vex = await repos.users.create(newUser('vex'));
    const updated = await repos.users.update(vex.id, { avatarColor: '#ff3d9a' });
    expect(updated).toMatchObject({ displayName: 'vex', avatarColor: '#ff3d9a' });
    expect(await repos.users.findById('00000000-0000-4000-8000-000000000000')).toBeNull();
    expect(await repos.users.update('not-a-uuid', { displayName: 'x' })).toBeNull();
  });

  it('revokes refresh tokens one at a time or all at once, keeping the first revocation time', async () => {
    const repos = await make();
    const vex = await repos.users.create(newUser('vex'));
    const expiresAt = new Date(Date.now() + 86_400_000);
    const a = await repos.refreshTokens.create({ userId: vex.id, tokenHash: 'hash-a', expiresAt, userAgent: 'test' });
    await repos.refreshTokens.create({ userId: vex.id, tokenHash: 'hash-b', expiresAt, userAgent: 'test' });

    await repos.refreshTokens.revoke(a.id);
    const first = (await repos.refreshTokens.findByHash('hash-a'))!.revokedAt!;
    expect(first).toBeInstanceOf(Date);
    await repos.refreshTokens.revokeAllForUser(vex.id);
    expect((await repos.refreshTokens.findByHash('hash-a'))!.revokedAt!.getTime()).toBe(first.getTime());
    expect((await repos.refreshTokens.findByHash('hash-b'))!.revokedAt).toBeInstanceOf(Date);
    expect(await repos.refreshTokens.findByHash('missing')).toBeNull();
  });

  it('keeps lifetime totals, the leaderboard and ranks in step with stored matches', async () => {
    const repos = await make();
    const a = await repos.users.create(newUser('alpha'));
    const b = await repos.users.create(newUser('bravo'));
    const c = await repos.users.create(newUser('charlie')); // never plays

    await repos.matches.record(battle([{ userId: a.id, score: 500, placement: 1 }, { userId: b.id, score: 200, placement: 2 }]));
    // A placement of 1 with no score is not a win: nobody won a game where nothing happened.
    await repos.matches.record(battle([{ userId: b.id, score: 0, placement: 1 }, { userId: a.id, score: 0, placement: 2 }]));

    expect(await repos.matches.totalsFor(a.id)).toEqual({ matchesPlayed: 2, wins: 1, eliminations: 2, deaths: 2, totalScore: 500 });
    expect(await repos.matches.totalsFor(b.id)).toMatchObject({ matchesPlayed: 2, wins: 0, totalScore: 200 });
    expect(await repos.matches.totalsFor(c.id)).toMatchObject({ matchesPlayed: 0 });

    const board = await repos.matches.leaderboard(10, 0);
    expect(board.total).toBe(2);
    expect(board.items.map((row) => row.userId)).toEqual([a.id, b.id]);
    expect(await repos.matches.rankOf(b.id)).toBe(2);
    expect(await repos.matches.rankOf(c.id)).toBeNull();
  });

  it('stores a match with a given id once, however many times it is sent', async () => {
    const repos = await make();
    const a = await repos.users.create(newUser('alpha'));
    const b = await repos.users.create(newUser('bravo'));
    const id = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    const game = { ...battle([{ userId: a.id, score: 300, placement: 1 }, { userId: b.id, score: 0, placement: 2 }]), id };
    await repos.matches.record(game);
    const again = await repos.matches.record(game); // a retry after a write that had in fact succeeded
    expect(again.id).toBe(id);
    expect(await repos.matches.totalsFor(a.id)).toMatchObject({ matchesPlayed: 1, totalScore: 300 });
    expect((await repos.matches.listForUser(a.id, 10, null)).items).toHaveLength(1);
  });

  it('pages a player history newest first with no gaps or repeats', async () => {
    const repos = await make();
    const a = await repos.users.create(newUser('alpha'));
    const b = await repos.users.create(newUser('bravo'));
    const base = Date.now() - 60_000;
    for (let i = 0; i < 5; i++) {
      await repos.matches.record(battle([{ userId: a.id, score: i * 100, placement: 1 }, { userId: b.id, score: 0, placement: 2 }], new Date(base + i * 1000)));
    }
    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<Repos['matches']['listForUser']>> = await repos.matches.listForUser(a.id, 2, cursor);
      seen.push(...page.items.map((m) => m.players.find((p) => p.userId === a.id)!.score));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual([400, 300, 200, 100, 0]);
  });

  it('creates rooms with unique codes, seats players once, and reports missing rooms as null', async () => {
    const repos = await make();
    const room = await repos.rooms.create({ game: 'battle', hostId: 'host-1', maxPlayers: 4 });
    expect(room).toMatchObject({ game: 'battle', hostId: 'host-1', status: 'lobby', maxPlayers: 4, playerIds: ['host-1'] });
    expect(room.code).toMatch(/^[A-Z2-9]{6}$/);

    await repos.rooms.addPlayer(room.code, 'guest-1');
    const again = await repos.rooms.addPlayer(room.code, 'guest-1');
    expect(again?.playerIds.sort()).toEqual(['guest-1', 'host-1']);
    expect(await repos.rooms.get('ZZZZZZ')).toBeNull();
    expect(await repos.rooms.addPlayer('ZZZZZZ', 'guest-1')).toBeNull();
  });

  it('reports its health', async () => {
    const repos = await make();
    const health = await repos.health();
    expect(health.length).toBeGreaterThan(0);
    expect(health.every((d) => d.ok)).toBe(true);
  });
});

describe.runIf(usingPostgres)('PostgreSQL specifics', () => {
  it('stores a match all or nothing: one bad player row leaves no match and no totals behind', async () => {
    await resetStores();
    const { pool, redis } = await testStores();
    const repos = createPostgresRepos(pool, redis, logger);
    const a = await repos.users.create(newUser('alpha'));
    // The second player does not exist, so its row violates the foreign key half-way through.
    const broken = battle([{ userId: a.id, score: 500, placement: 1 }, { userId: '00000000-0000-4000-8000-000000000000', score: 0, placement: 2 }]);
    await expect(repos.matches.record(broken)).rejects.toThrow();

    const counts = await pool.query('SELECT (SELECT count(*) FROM matches)::int AS matches, (SELECT count(*) FROM player_stats)::int AS stats');
    expect(counts.rows[0]).toEqual({ matches: 0, stats: 0 });
  });

  it('expires rooms in Redis and invalidates cached leaderboard pages when a match is stored', async () => {
    await resetStores();
    const { pool, redis } = await testStores();
    const repos = createPostgresRepos(pool, redis, logger);
    const room = await repos.rooms.create({ game: 'battle', hostId: 'host-1', maxPlayers: 8 });
    const ttl = await redis.ttl(redisKeys.room(room.code));
    expect(ttl).toBeGreaterThan(ROOM_TTL_SECONDS - 5);
    expect(await redis.ttl(redisKeys.roomPlayers(room.code))).toBeGreaterThan(ROOM_TTL_SECONDS - 5);

    const a = await repos.users.create(newUser('alpha'));
    const b = await repos.users.create(newUser('bravo'));
    expect((await repos.matches.leaderboard(10, 0)).total).toBe(0); // now cached
    await repos.matches.record(battle([{ userId: a.id, score: 100, placement: 1 }, { userId: b.id, score: 0, placement: 2 }]));
    expect((await repos.matches.leaderboard(10, 0)).total).toBe(2); // not the stale cached page
  });

  it('applies migrations once: running them again changes nothing', async () => {
    await testStores(); // already migrated once here
    const lines: string[] = [];
    const applied = await migrate(TEST_DATABASE_URL, MIGRATIONS, (line) => lines.push(line));
    expect(applied).toEqual([]);
    expect(lines[0]).toMatch(/up to date/);
  });
});
