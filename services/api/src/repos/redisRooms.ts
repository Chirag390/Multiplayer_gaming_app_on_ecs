import { generateRoomCode, redisKeys, ROOM_TTL_SECONDS, type GameType, type RoomStatus } from '@neon-arena/shared';
import type { Redis } from 'ioredis';
import type { RoomRecord, RoomStore } from './types';

/*
  Rooms in Redis. A room is two keys:

    room:{code}           hash  game, hostId, status, maxPlayers, createdAt, owner
    room:{code}:players   set   user ids with a seat

  Both expire ROOM_TTL_SECONDS after the last join, so abandoned rooms clean themselves
  up and nothing ever has to sweep them. The API writes the first five fields; the game
  server that runs the room writes `owner` and keeps `status` and the player set current
  (services/game/src/cluster.ts).

  Creating and joining are Lua scripts. Redis runs a script as one step that nothing
  else can interleave with, which is what makes "create only if the code is free" and
  "join only if the room still exists" safe with several API tasks at once.
*/

const CREATE = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'game', ARGV[1], 'hostId', ARGV[2], 'status', 'lobby', 'maxPlayers', ARGV[3], 'createdAt', ARGV[4])
redis.call('SADD', KEYS[2], ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[5])
redis.call('EXPIRE', KEYS[2], ARGV[5])
return 1`;

const ADD_PLAYER = `
if redis.call('HEXISTS', KEYS[1], 'game') == 0 then return 0 end
redis.call('SADD', KEYS[2], ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[2])
redis.call('EXPIRE', KEYS[2], ARGV[2])
return 1`;

export function createRedisRoomStore(redis: Redis, now: () => Date = () => new Date()): RoomStore {
  async function get(code: string): Promise<RoomRecord | null> {
    const result = await redis.multi().hgetall(redisKeys.room(code)).smembers(redisKeys.roomPlayers(code)).exec();
    const hash = (result?.[0]?.[1] ?? {}) as Record<string, string>;
    const players = (result?.[1]?.[1] ?? []) as string[];
    // A hash without `game` is not a room the API created (or it has expired).
    if (!hash.game || !hash.hostId) return null;
    return {
      code,
      game: hash.game as GameType,
      hostId: hash.hostId,
      status: (hash.status ?? 'lobby') as RoomStatus,
      maxPlayers: Number(hash.maxPlayers),
      playerIds: players,
      createdAt: new Date(Number(hash.createdAt)),
    };
  }

  return {
    async create(input) {
      // 32^6 is about a billion codes; a collision is rare, and the script refuses one safely.
      for (let attempt = 0; attempt < 10; attempt++) {
        const code = generateRoomCode();
        const created = await redis.eval(
          CREATE,
          2,
          redisKeys.room(code),
          redisKeys.roomPlayers(code),
          input.game,
          input.hostId,
          String(input.maxPlayers),
          String(now().getTime()),
          String(ROOM_TTL_SECONDS),
        );
        if (created === 1) return (await get(code))!;
      }
      throw new Error('could not find a free room code');
    },
    get,
    async addPlayer(code, userId) {
      const added = await redis.eval(
        ADD_PLAYER,
        2,
        redisKeys.room(code),
        redisKeys.roomPlayers(code),
        userId,
        String(ROOM_TTL_SECONDS),
      );
      return added === 1 ? get(code) : null;
    },
  };
}
