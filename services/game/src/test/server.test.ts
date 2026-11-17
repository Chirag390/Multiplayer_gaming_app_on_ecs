import { ARENA_MAP, GAME, type BattleSnapshot, type MatchEndMsg, type RoomStateMsg } from '@neon-arena/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { accessToken, act, forgedToken, idle, join, next, roomTicket, sleep, startServer, type Harness } from './helpers';

let harness: Harness;
afterEach(async () => {
  await harness?.stop();
});

describe('connecting', () => {
  it('refuses a socket with no token, a forged token, or a room ticket in place of an access token', async () => {
    harness = await startServer();
    await expect(harness.connect('vex', '')).rejects.toThrow('UNAUTHORIZED');
    await expect(harness.connect('vex', await forgedToken('vex'))).rejects.toThrow('UNAUTHORIZED');
    await expect(harness.connect('vex', await roomTicket('vex', 'ABC234'))).rejects.toThrow('UNAUTHORIZED');
    const socket = await harness.connect('vex');
    expect(socket.connected).toBe(true);
  });

  it('answers health checks over plain HTTP on the same port', async () => {
    harness = await startServer();
    const health = await fetch(`${harness.url}/health`);
    expect(health.status).toBe(200);
    const ready = await fetch(`${harness.url}/ready`);
    expect(await ready.json()).toMatchObject({ status: 'ready', rooms: 0 });
  });
});

describe('rooms', () => {
  it('seats players with a valid ticket and tells everyone in the room', async () => {
    harness = await startServer();
    const host = await harness.connect('host');
    const first = await join(host, await roomTicket('host', 'ABC234', { host: true }));
    expect(first).toMatchObject({ ok: true, room: { code: 'ABC234', game: 'battle', hostId: 'host', status: 'lobby' } });

    const hostSees = next<RoomStateMsg>(host, 'room:state', (state) => state.players.length === 2);
    await harness.seat('guest', 'ABC234');
    expect((await hostSees).players.map((p) => [p.id, p.isHost])).toEqual([
      ['host', true],
      ['guest', false],
    ]);
  });

  it('rejects a ticket issued to someone else, an access token used as a ticket, and a full room', async () => {
    harness = await startServer();
    const mallory = await harness.connect('mallory');
    expect(await join(mallory, await roomTicket('alice', 'ABC234'))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await join(mallory, await accessToken('mallory'))).toMatchObject({ ok: false, code: 'INVALID_TICKET' });
    expect(await join(mallory, 'garbage')).toMatchObject({ ok: false, code: 'INVALID_TICKET' });

    await harness.seat('a', 'FULL22', { host: true, max: 2 });
    await harness.seat('b', 'FULL22', { max: 2 });
    const third = await harness.connect('c');
    expect(await join(third, await roomTicket('c', 'FULL22', { max: 2 }))).toMatchObject({ ok: false, code: 'ROOM_FULL' });
  });

  it('lets only the host start, and only with two players', async () => {
    harness = await startServer({ MATCH_COUNTDOWN_SECONDS: '5' });
    const host = await harness.seat('host', 'ABC234', { host: true });
    expect(await act(host, 'match:start')).toMatchObject({ ok: false, code: 'NOT_ENOUGH_PLAYERS' });
    const guest = await harness.seat('guest', 'ABC234');
    expect(await act(guest, 'match:start')).toMatchObject({ ok: false, code: 'NOT_HOST' });

    const countdown = next<{ secondsLeft: number }>(guest, 'match:countdown');
    expect(await act(host, 'match:start')).toEqual({ ok: true });
    expect((await countdown).secondsLeft).toBe(5);
    // A late arrival cannot enter once the game is under way.
    const late = await harness.connect('late');
    expect(await join(late, await roomTicket('late', 'ABC234'))).toMatchObject({ ok: false, code: 'ROOM_IN_PROGRESS' });
  });

  it('hands the room to another player when the host leaves, and forgets empty rooms', async () => {
    harness = await startServer();
    const host = await harness.seat('host', 'ABC234', { host: true });
    const guest = await harness.seat('guest', 'ABC234');
    const promoted = next<RoomStateMsg>(guest, 'room:state', (state) => state.hostId === 'guest');
    host.disconnect();
    expect((await promoted).players).toHaveLength(1);
    guest.disconnect();
    await sleep(100);
    expect(harness.server.stats().rooms).toBe(0);
  });
});

async function startBattle(env: Record<string, string> = {}) {
  harness = await startServer(env);
  const host = await harness.seat('host', 'ABC234', { host: true });
  const guest = await harness.seat('guest', 'ABC234');
  const started = next(guest, 'match:started');
  await act(host, 'match:start');
  await started;
  return { host, guest };
}

const me = (snapshot: BattleSnapshot, id: string) => snapshot.players.find((p) => p.id === id)!;

describe('battle: the server is the authority', () => {
  it('moves a player from their inputs at exactly the game speed', async () => {
    const { host } = await startBattle();
    const before = await next<BattleSnapshot>(host, 'state:snapshot');
    let seq = 0;
    const timer = setInterval(() => host.emit('player:input', { ...idle, right: true, seq: ++seq }), 1000 / GAME.TICK_RATE);
    await sleep(700);
    clearInterval(timer);
    const after = await next<BattleSnapshot>(host, 'state:snapshot');

    const distance = me(after, 'host').x - me(before, 'host').x;
    const seconds = (after.time - before.time) / 1000;
    expect(distance).toBeGreaterThan(60);
    expect(distance / seconds).toBeLessThanOrEqual(GAME.PLAYER_SPEED * 1.02);
    expect(me(after, 'host').lastSeq).toBeGreaterThan(0);
  });

  it('gives no extra speed to a client that floods inputs', async () => {
    const { host } = await startBattle();
    const before = await next<BattleSnapshot>(host, 'state:snapshot');
    let seq = 0;
    // Twenty times the honest rate.
    const timer = setInterval(() => {
      for (let i = 0; i < 20; i++) host.emit('player:input', { ...idle, right: true, seq: ++seq });
    }, 1000 / GAME.TICK_RATE);
    await sleep(600);
    clearInterval(timer);
    const after = await next<BattleSnapshot>(host, 'state:snapshot');
    const speed = (me(after, 'host').x - me(before, 'host').x) / ((after.time - before.time) / 1000);
    expect(speed).toBeLessThanOrEqual(GAME.PLAYER_SPEED * 1.02);
  });

  it('ignores anything in an input that is not a key, an aim or a trigger', async () => {
    const { host } = await startBattle();
    const before = await next<BattleSnapshot>(host, 'state:snapshot');
    // A tampered client claims a position, a score and full health.
    host.emit('player:input', { ...idle, seq: 1, x: 800, y: 450, score: 9999, hp: 1000 });
    host.emit('player:input', { seq: 2, x: 800, y: 450 }); // not even a valid frame
    host.emit('player:input', 'teleport me');
    await sleep(200);
    const after = await next<BattleSnapshot>(host, 'state:snapshot');
    expect(me(after, 'host')).toMatchObject({ x: me(before, 'host').x, y: me(before, 'host').y, score: 0, hp: GAME.PLAYER_MAX_HP });
  });

  it('enforces the fire rate however often the trigger is sent', async () => {
    const { host } = await startBattle();
    let seq = 0;
    let most = 0;
    host.on('state:snapshot', (snapshot: BattleSnapshot) => {
      most = Math.max(most, snapshot.projectiles.filter((p) => p.ownerId === 'host').length);
    });
    const timer = setInterval(() => host.emit('player:input', { ...idle, fire: true, aim: Math.PI / 2, seq: ++seq }), 10);
    await sleep(1000);
    clearInterval(timer);
    // One shot per 250 ms, each alive for at most 1.2 s: never more than five in the air.
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(Math.ceil(GAME.PROJECTILE_LIFETIME_MS / GAME.FIRE_COOLDOWN_MS));
  });
});

describe('battle: a full match', () => {
  it('ends on the clock, announces the result, stores it, and allows a rematch', async () => {
    const { host, guest } = await startBattle({ MATCH_DURATION_SECONDS: '1' });
    const end = await next<MatchEndMsg>(guest, 'match:end');
    expect(end).toMatchObject({ game: 'battle', reason: 'timer' });
    expect(end.battle!.map((row) => row.id).sort()).toEqual(['guest', 'host']);

    await sleep(50);
    expect(harness.recorded).toHaveLength(1);
    expect(harness.recorded[0]).toMatchObject({ game: 'battle', roomCode: 'ABC234', endedReason: 'timer', durationSeconds: 1 });
    expect(harness.recorded[0]!.players).toHaveLength(2);

    expect(await act(guest, 'match:rematch')).toMatchObject({ ok: false, code: 'NOT_HOST' });
    const again = next(guest, 'match:started');
    expect(await act(host, 'match:rematch')).toEqual({ ok: true });
    await again;
  });

  it('ends without a stored result when a player leaves and one is left', async () => {
    const { host, guest } = await startBattle();
    const end = next<MatchEndMsg>(host, 'match:end');
    guest.disconnect();
    expect((await end).reason).toBe('abandoned');
    await sleep(50);
    expect(harness.recorded).toHaveLength(0);
  });

  it('on shutdown ends running games, stores their results, and reports itself as draining', async () => {
    const { host } = await startBattle();
    const end = next<MatchEndMsg>(host, 'match:end');
    const notice = next(host, 'server:shutdown');
    const closing = harness.server.close();
    await notice;
    expect((await end).reason).toBe('server_shutdown');
    await closing;
    expect(harness.recorded[0]).toMatchObject({ endedReason: 'server_shutdown' });
  });
});

describe('colours', () => {
  it('gives a player whose colour is taken in the room a free one', async () => {
    harness = await startServer();
    const host = await harness.seat('host', 'ABC234', { host: true });
    const state = next<RoomStateMsg>(host, 'room:state');
    await harness.seat('guest', 'ABC234'); // the test tickets all ask for the same colour
    const players = (await state).players;
    expect(players).toHaveLength(2);
    expect(new Set(players.map((p) => p.color)).size).toBe(2);
    expect(players.find((p) => p.id === 'host')!.color).toBe('#3df0ff');
  });
});

describe('power-ups', () => {
  it('reports every pad in the snapshot and ignores power-ups a client claims for itself', async () => {
    const { host } = await startBattle();
    let seq = 0;
    // A tampered client claims a full shield, rapid fire and a long streak.
    const timer = setInterval(
      () => host.emit('player:input', { ...idle, fire: true, seq: ++seq, shield: 999, rapidUntil: 1e12, streak: 50 }),
      1000 / GAME.TICK_RATE,
    );
    await sleep(500);
    clearInterval(timer);
    const snapshot = await next<BattleSnapshot>(host, 'state:snapshot');
    expect(snapshot.pickups).toHaveLength(ARENA_MAP.pads.length);
    expect(snapshot.pickups.every((readyAt) => readyAt <= snapshot.time)).toBe(true);
    expect(me(snapshot, 'host')).toMatchObject({ shield: 0, rapidUntil: 0, spreadUntil: 0, streak: 0 });
  });
});
