import { describe, expect, it } from 'vitest';
import { memoryStore } from '../storage';
import { createMockApi, DEMO_ROOM_CODE } from './mock';

const ACCOUNT = { username: 'vex', email: 'vex@example.com', password: 'correct-horse-battery' };

function setup() {
  const store = memoryStore();
  return { store, api: createMockApi({ store, latencyMs: 0 }) };
}

describe('mock backend', () => {
  it('registers, restores the session after a reload, and logs out', async () => {
    const { store, api } = setup();
    const { user } = await api.register(ACCOUNT);
    expect(user.username).toBe('vex');

    const afterReload = createMockApi({ store, latencyMs: 0 });
    expect((await afterReload.restoreSession())?.user.id).toBe(user.id);

    await afterReload.logout();
    expect(await afterReload.restoreSession()).toBeNull();
    await expect(afterReload.getMe()).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
  });

  it('never stores the password itself', async () => {
    const { store, api } = setup();
    await api.register(ACCOUNT);
    expect(store.get('neon-arena.mock.v1')).not.toContain(ACCOUNT.password);
  });

  it('rejects duplicates and bad credentials with the contract error codes', async () => {
    const { api } = setup();
    await api.register(ACCOUNT);
    await expect(api.register({ ...ACCOUNT, email: 'other@example.com' })).rejects.toMatchObject({
      code: 'USERNAME_TAKEN',
      status: 409,
    });
    await expect(api.register({ ...ACCOUNT, username: 'other' })).rejects.toMatchObject({ code: 'EMAIL_TAKEN' });
    await expect(api.login({ identifier: 'vex', password: 'wrong-password' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      status: 401,
    });
    await expect(api.login({ identifier: 'nobody', password: 'whatever-it-is' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await expect(api.login({ identifier: 'VEX@example.com', password: ACCOUNT.password })).resolves.toBeTruthy();
  });

  it('returns field details for invalid input', async () => {
    const { api } = setup();
    const error = await api.register({ username: 'x', email: 'bad', password: 'short' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect((error as { details: { path: string }[] }).details.map((d) => d.path).sort()).toEqual([
      'email',
      'password',
      'username',
    ]);
  });

  it('creates and joins rooms by code', async () => {
    const { api } = setup();
    await api.register(ACCOUNT);
    const room = await api.createRoom(4, 'battle');
    expect(room.isHost).toBe(true);
    expect(room.maxPlayers).toBe(4);
    expect(room.game).toBe('battle');

    const joined = await api.joinRoom(room.code.toLowerCase());
    expect(joined.code).toBe(room.code);

    await expect(api.joinRoom('ZZZZZZ')).rejects.toMatchObject({ code: 'ROOM_NOT_FOUND', status: 404 });
    await expect(api.joinRoom('nope')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await api.joinRoom(DEMO_ROOM_CODE)).toMatchObject({ isHost: false, game: 'battle' });
  });

  it('turns a recorded match into history, stats and a leaderboard place', async () => {
    const { api } = setup();
    const { user } = await api.register(ACCOUNT);
    expect((await api.getStats(user.id)).rank).toBeNull();

    await api.recordLocalMatch!({
      game: 'battle',
      roomCode: 'ABC234',
      durationSeconds: 180,
      players: [
        {
          userId: user.id,
          displayName: 'vex',
          avatarColor: '#3df0ff',
          eliminations: 7,
          deaths: 2,
          score: 700,
          placement: 1,
          isBot: false,
        },
        {
          userId: 'bot-pixel',
          displayName: 'Pixel',
          avatarColor: '#ff3d9a',
          eliminations: 2,
          deaths: 7,
          score: 200,
          placement: 2,
          isBot: true,
        },
      ],
    });

    const history = await api.listMatches();
    expect(history.items).toHaveLength(1);
    expect(history.items[0]).toMatchObject({ winnerUserId: user.id, playerCount: 2, me: { score: 700 } });

    const detail = await api.getMatch(history.items[0]!.id);
    expect(detail.players.map((p) => p.placement)).toEqual([1, 2]);

    const stats = await api.getStats(user.id);
    expect(stats).toMatchObject({ matchesPlayed: 1, wins: 1, eliminations: 7, deaths: 2, totalScore: 700, winRate: 1 });
    expect(stats.kdRatio).toBeCloseTo(3.5);
    expect(stats.rank).not.toBeNull();

    const board = await api.getLeaderboard(100);
    expect(board.items.some((entry) => entry.userId === user.id)).toBe(true);
    expect(board.items.map((e) => e.rank)).toEqual(board.items.map((_, i) => i + 1));
  });

  it('updates the profile and validates the patch', async () => {
    const { api } = setup();
    await api.register(ACCOUNT);
    const updated = await api.updateMe({ displayName: 'Vex Prime', avatarColor: '#f7ff3c' });
    expect(updated).toMatchObject({ displayName: 'Vex Prime', avatarColor: '#f7ff3c' });
    await expect(api.updateMe({ avatarColor: 'red' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('the whole first session, end to end', () => {
  it('registers, creates a room, joins it, plays a match and lands on the leaderboard', async () => {
    const { api } = setup();

    // Register and land on the dashboard with a session.
    const { user } = await api.register(ACCOUNT);
    expect((await api.getMe()).username).toBe('vex');

    // Create a room, then join it the way a second player would.
    const room = await api.createRoom(2, 'battle');
    // The alphabet has no 0/O or 1/I, so a code can be read aloud without confusion.
    expect(room.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    const info = await api.getRoom(room.code);
    expect(info).toMatchObject({ code: room.code, game: 'battle', maxPlayers: 2, status: 'lobby' });

    // The practice match plays out in the browser and its result is stored.
    await api.recordLocalMatch!({
      game: 'battle',
      roomCode: room.code,
      durationSeconds: 180,
      players: [
        { userId: user.id, displayName: user.displayName, avatarColor: user.avatarColor, eliminations: 5, deaths: 1, score: 500, placement: 1, isBot: false },
        { userId: 'bot-pixel', displayName: 'Pixel', avatarColor: '#ff3d9a', eliminations: 1, deaths: 5, score: 100, placement: 2, isBot: true },
      ],
    });

    // History, stats and the leaderboard all reflect the match.
    const history = await api.listMatches();
    expect(history.items).toHaveLength(1);
    expect(history.items[0]).toMatchObject({ roomCode: room.code, me: { score: 500, placement: 1 } });

    const stats = await api.getStats(user.id);
    expect(stats).toMatchObject({ matchesPlayed: 1, wins: 1, totalScore: 500 });

    const board = await api.getLeaderboard();
    const entry = board.items.find((entry) => entry.userId === user.id);
    // Bots seed the board with lifetime stats, so a first match does not reach rank 1.
    // What the flow guarantees: the player is on the board with the score they earned,
    // ranked by total score.
    expect(entry).toMatchObject({ totalScore: 500, matchesPlayed: 1 });
    expect(entry!.rank).toBe(board.items.findIndex((e) => e.userId === user.id) + 1);
    expect(board.items.map((e) => e.totalScore)).toEqual([...board.items.map((e) => e.totalScore)].sort((a, b) => b - a));
  });
});
