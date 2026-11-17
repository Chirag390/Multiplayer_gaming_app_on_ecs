import { randomUUID } from 'node:crypto';
import { redisKeys, ROOM_TTL_SECONDS, type GameType, type InputFrame, type RoomStatus } from '@neon-arena/shared';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

/*
  How several game processes share rooms (ADR 0004).

  The load balancer sends each WebSocket to whichever game task it likes, so two
  players of one room can be connected to different tasks. A room's simulation must
  still run in exactly one place, or the two halves would disagree about where every
  car is. So:

  1. Ownership. The first task to see a room records itself as `owner` in the room's
     Redis hash. Every later join, from any task, finds that owner. A task is only
     respected as owner while its heartbeat key (game:instance:{id}) exists, so a room
     whose task crashed can be claimed again instead of being stuck forever.

  2. Inbound relay. A task holding a socket for a room it does not own forwards that
     player's events (join, input, start, leave) to the owner over Redis pub/sub, on
     the owner's private channel. Join and start need an answer, so they are requests
     with a reply; inputs and leaves are fire-and-forget.

  3. Outbound. The owner sends with io.to(room).emit(...) as before. The Socket.IO Redis
     adapter (wired in index.ts) delivers that to the room's sockets on every task.

  With one process, or DATA_STORE=memory, localCluster() is used: every room is owned
  by this process and "relaying" is a direct function call, so the code path is the
  same in tests, in development and in production.
*/

export interface TicketSeat {
  game: GameType;
  host: boolean;
  maxPlayers: number;
  name: string;
  color: string;
}

/** Everything a socket's task can ask of a room's owner. */
export type RoomCommand =
  | { kind: 'join'; code: string; userId: string; socketId: string; seat: TicketSeat }
  | { kind: 'leave'; code: string; userId: string; socketId: string }
  | { kind: 'input'; code: string; userId: string; frame: InputFrame }
  | { kind: 'host'; code: string; userId: string; action: 'start' | 'rematch' };

export type CommandHandler = (command: RoomCommand) => unknown;

export interface Cluster {
  readonly instanceId: string;
  /** The instance that runs this room, claiming it for this one if no live instance does. */
  ownerOf(code: string): Promise<string>;
  /** Sends a command to the owner and waits for its answer. Rejects after a timeout. */
  request(owner: string, command: RoomCommand): Promise<unknown>;
  /** Sends a command to the owner without waiting. */
  send(owner: string, command: RoomCommand): void;
  /** The function that executes commands for rooms this instance owns. */
  handle(handler: CommandHandler): void;
  /** Keeps the room's Redis record current, for the API's join checks. */
  roomStatus(code: string, status: RoomStatus): void;
  playerLeft(code: string, userId: string): void;
  /** The owner gives up a room that has emptied, so a later join can be placed anywhere. */
  release(code: string): void;
  start(): Promise<void>;
  /** Tells other instances to stop sending new rooms here. */
  drain(): Promise<void>;
  close(): Promise<void>;
}

/** One process, no Redis: this instance owns every room. */
export function localCluster(instanceId = 'local'): Cluster {
  let handler: CommandHandler = () => undefined;
  return {
    instanceId,
    ownerOf: async () => instanceId,
    request: async (_owner, command) => handler(command),
    send: (_owner, command) => void handler(command),
    handle: (next) => void (handler = next),
    roomStatus: () => undefined,
    playerLeft: () => undefined,
    release: () => undefined,
    start: async () => undefined,
    drain: async () => undefined,
    close: async () => undefined,
  };
}

const HEARTBEAT_MS = 5_000;
const HEARTBEAT_TTL_MS = 15_000; // three missed beats and the instance is considered gone
const REQUEST_TIMEOUT_MS = 3_000;

/*
  Lua scripts run inside Redis as one uninterruptible step. CLAIM reads another key
  (the owner's heartbeat) that is not passed in KEYS, which Redis Cluster mode does not
  allow; ElastiCache here runs with cluster mode disabled (docs/06), where it is fine.
*/
const CLAIM = `
local owner = redis.call('HGET', KEYS[1], 'owner')
if owner and owner ~= ARGV[1] and redis.call('GET', ARGV[3] .. owner) == 'up' then
  return owner
end
redis.call('HSET', KEYS[1], 'owner', ARGV[1])
if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return ARGV[1]`;

const RELEASE = `
if redis.call('HGET', KEYS[1], 'owner') == ARGV[1] then redis.call('HDEL', KEYS[1], 'owner') end
return 1`;

// Only update a room that still exists: HSET on a missing key would create one with no expiry.
const SET_STATUS = `
if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('HSET', KEYS[1], 'status', ARGV[1]) end
return 1`;

interface Envelope {
  from: string;
  id?: string;
  command?: RoomCommand;
  reply?: boolean;
  answer?: unknown;
  error?: string;
}

/**
 * The multi-process cluster. `redis` runs commands; `subscriber` must be a separate
 * connection, because a Redis connection in subscribe mode can do nothing else.
 */
export function redisCluster(redis: Redis, subscriber: Redis, instanceId: string, logger: Logger): Cluster {
  let handler: CommandHandler = () => undefined;
  let heartbeat: NodeJS.Timeout | null = null;
  const pending = new Map<string, { resolve: (answer: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  const myChannel = redisKeys.instanceChannel(instanceId);
  const instanceKeyPrefix = redisKeys.instance('');

  function publish(owner: string, envelope: Envelope): void {
    redis.publish(redisKeys.instanceChannel(owner), JSON.stringify(envelope)).catch((error: Error) => {
      logger.warn({ err: error.message, owner }, 'relay publish failed');
    });
  }

  async function onMessage(channel: string, raw: string): Promise<void> {
    if (channel !== myChannel) return;
    let envelope: Envelope;
    try {
      envelope = JSON.parse(raw) as Envelope;
    } catch {
      return;
    }
    if (envelope.reply && envelope.id) {
      const waiting = pending.get(envelope.id);
      if (!waiting) return; // it already timed out
      pending.delete(envelope.id);
      clearTimeout(waiting.timer);
      if (envelope.error) waiting.reject(new Error(envelope.error));
      else waiting.resolve(envelope.answer);
      return;
    }
    if (!envelope.command) return;
    try {
      const answer = await handler(envelope.command);
      if (envelope.id) publish(envelope.from, { from: instanceId, id: envelope.id, reply: true, answer });
    } catch (error) {
      logger.error({ err: error, command: envelope.command.kind }, 'relayed command failed');
      if (envelope.id) publish(envelope.from, { from: instanceId, id: envelope.id, reply: true, error: 'command failed' });
    }
  }

  async function beat(value: 'up' | 'draining'): Promise<void> {
    await redis.set(redisKeys.instance(instanceId), value, 'PX', HEARTBEAT_TTL_MS);
  }

  function quietly(promise: Promise<unknown>, what: string): void {
    promise.catch((error: Error) => logger.warn({ err: error.message }, `redis: ${what} failed`));
  }

  return {
    instanceId,
    async ownerOf(code) {
      return String(await redis.eval(CLAIM, 1, redisKeys.room(code), instanceId, String(ROOM_TTL_SECONDS), instanceKeyPrefix));
    },
    request(owner, command) {
      // A room this instance owns needs no network hop.
      if (owner === instanceId) return Promise.resolve(handler(command));
      return new Promise((resolve, reject) => {
        const id = randomUUID();
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`no answer from ${owner} within ${REQUEST_TIMEOUT_MS} ms`));
        }, REQUEST_TIMEOUT_MS);
        pending.set(id, { resolve, reject, timer });
        publish(owner, { from: instanceId, id, command });
      });
    },
    send(owner, command) {
      if (owner === instanceId) void handler(command);
      else publish(owner, { from: instanceId, command });
    },
    handle(next) {
      handler = next;
    },
    roomStatus(code, status) {
      quietly(redis.eval(SET_STATUS, 1, redisKeys.room(code), status), 'room status update');
    },
    playerLeft(code, userId) {
      quietly(redis.srem(redisKeys.roomPlayers(code), userId), 'player removal');
    },
    release(code) {
      quietly(redis.eval(RELEASE, 1, redisKeys.room(code), instanceId), 'room release');
    },
    async start() {
      subscriber.on('message', (channel: string, raw: string) => void onMessage(channel, raw));
      await subscriber.subscribe(myChannel);
      await beat('up');
      heartbeat = setInterval(() => quietly(beat('up'), 'heartbeat'), HEARTBEAT_MS);
      heartbeat.unref();
      logger.info({ instanceId }, 'joined the game cluster');
    },
    async drain() {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
      // Not "up" any more: other instances may claim this instance's rooms once it has ended them.
      await beat('draining').catch(() => undefined);
    },
    async close() {
      if (heartbeat) clearInterval(heartbeat);
      for (const waiting of pending.values()) {
        clearTimeout(waiting.timer);
        waiting.reject(new Error('shutting down'));
      }
      pending.clear();
      await redis.del(redisKeys.instance(instanceId)).catch(() => undefined);
      await subscriber.unsubscribe(myChannel).catch(() => undefined);
    },
  };
}
