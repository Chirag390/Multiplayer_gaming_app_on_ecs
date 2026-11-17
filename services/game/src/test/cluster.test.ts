import { redisKeys, type BattleSnapshot, type MatchEndMsg, type RoomStateMsg } from '@neon-arena/shared';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { redisCluster } from '../cluster';
import { act, idle, next, sleep, startServer, type Harness } from './helpers';

/*
  Two game servers in one test, sharing one Redis, exactly as two ECS tasks would.
  A room's players are deliberately split across them: the host on A, the guest on B.
  Runs under `npm run test:pg` (or with TEST_REDIS_URL set), since it needs Redis.
*/

const REDIS_URL = process.env.TEST_REDIS_URL ?? '';
const ROOM = 'SPLT23';

let connections: Redis[] = [];
let servers: Harness[] = [];

async function connection(): Promise<Redis> {
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 2 });
  connections.push(redis);
  return redis;
}

/** A game server wired for a cluster: its own instance id, relay subscription and Socket.IO adapter. */
async function startClusterServer(instanceId: string, env: Record<string, string> = {}): Promise<Harness> {
  const [commands, relay, pub, sub] = await Promise.all([connection(), connection(), connection(), connection()]);
  const cluster = redisCluster(commands, relay, instanceId, pino({ level: 'silent' }));
  await cluster.start();
  const harness = await startServer(env, { cluster, adapter: createAdapter(pub, sub, { key: 'neon-arena-test' }) });
  servers.push(harness);
  return harness;
}

let redis: Redis;
beforeEach(async () => {
  redis = await connection();
  await redis.flushdb();
  // The room as the API would have created it.
  await redis.hset(redisKeys.room(ROOM), { game: 'battle', hostId: 'host', status: 'lobby', maxPlayers: '8', createdAt: String(Date.now()) });
  await redis.sadd(redisKeys.roomPlayers(ROOM), 'host', 'guest');
  await redis.expire(redisKeys.room(ROOM), 600);
});

afterEach(async () => {
  for (const harness of servers) await harness.stop();
  for (const each of connections) each.disconnect();
  servers = [];
  connections = [];
});

const me = (snapshot: BattleSnapshot, id: string) => snapshot.players.find((p) => p.id === id)!;

describe.runIf(REDIS_URL)('a room split across two game processes', () => {
  it('runs in one owner, relays the other process players to it, and stores the result once', async () => {
    const a = await startClusterServer('game-a', { MATCH_DURATION_SECONDS: '2' });
    const b = await startClusterServer('game-b', { MATCH_DURATION_SECONDS: '2' });

    const host = await a.seat('host', ROOM, { host: true });
    expect(await redis.hget(redisKeys.room(ROOM), 'owner')).toBe('game-a');

    // The guest's socket is on B. B finds that A owns the room and relays the join.
    const seated = next<RoomStateMsg>(host, 'room:state', (state) => state.players.length === 2);
    const guest = await b.seat('guest', ROOM);
    expect((await seated).players.map((p) => p.id).sort()).toEqual(['guest', 'host']);

    // A host-only action from B's player is relayed, refused by the owner, and the refusal relayed back.
    expect(await act(guest, 'match:rematch')).toMatchObject({ ok: false });
    expect(await act(guest, 'match:start')).toMatchObject({ ok: false, code: 'NOT_HOST' });

    const started = next(guest, 'match:started');
    expect(await act(host, 'match:start')).toEqual({ ok: true });
    await started;
    await sleep(50);
    expect(await redis.hget(redisKeys.room(ROOM), 'status')).toBe('playing');

    // Inbound relay: the guest's inputs travel B -> A. Outbound: A's snapshots reach the guest on B.
    const before = await next<BattleSnapshot>(guest, 'state:snapshot');
    let seq = 0;
    const timer = setInterval(() => guest.emit('player:input', { ...idle, left: true, seq: ++seq }), 33);
    await sleep(500);
    clearInterval(timer);
    const after = await next<BattleSnapshot>(guest, 'state:snapshot');
    expect(me(before, 'guest').x - me(after, 'guest').x).toBeGreaterThan(40);
    expect(me(after, 'guest').lastSeq).toBeGreaterThan(0);

    const end = await next<MatchEndMsg>(guest, 'match:end', () => true, 6000);
    expect(end.reason).toBe('timer');
    await sleep(100);
    // Only the owner stores it: one result, not one per process.
    expect(a.recorded).toHaveLength(1);
    expect(b.recorded).toHaveLength(0);
    expect(await redis.hget(redisKeys.room(ROOM), 'status')).toBe('ended');

    // A player leaving through B frees their seat in Redis, so the API can let someone else in.
    const left = next<{ id: string }>(host, 'player:left');
    await guest.emitWithAck('room:leave');
    expect((await left).id).toBe('guest');
    await sleep(50);
    expect(await redis.smembers(redisKeys.roomPlayers(ROOM))).toEqual(['host']);
  });

  it('lets a live process take over a room whose owner is gone, and hands back an emptied room', async () => {
    // A previous owner that crashed: its name is on the room, but it has no heartbeat.
    await redis.hset(redisKeys.room(ROOM), 'owner', 'game-crashed');
    const b = await startClusterServer('game-b');

    const host = await b.seat('host', ROOM, { host: true });
    expect(await redis.hget(redisKeys.room(ROOM), 'owner')).toBe('game-b');

    host.disconnect();
    await sleep(100);
    // The room emptied, so its owner released it; the next join can start it anywhere.
    expect(await redis.hget(redisKeys.room(ROOM), 'owner')).toBeNull();
  });

  it('respects a live owner and marks itself draining on shutdown', async () => {
    const a = await startClusterServer('game-a');
    const b = await startClusterServer('game-b');
    await a.seat('host', ROOM, { host: true });
    await b.seat('guest', ROOM);
    expect(await redis.hget(redisKeys.room(ROOM), 'owner')).toBe('game-a');
    expect(await redis.get(redisKeys.instance('game-a'))).toBe('up');

    await a.server.close();
    expect(await redis.get(redisKeys.instance('game-a'))).toBeNull();
    expect(await redis.hget(redisKeys.room(ROOM), 'owner')).toBeNull();
  });
});
