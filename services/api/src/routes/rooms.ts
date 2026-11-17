import {
  createRoomSchema,
  ERROR_CODES,
  roomCodeSchema,
  type RoomInfo,
  type RoomTicket,
} from '@neon-arena/shared';
import { Router } from 'express';
import { AppError, errors } from '../errors';
import { authOf, parse, requireAuth } from '../http/middleware';
import type { RoomRecord } from '../repos/types';
import type { Deps } from './deps';

export function roomRoutes({ repos, tokens }: Deps): Router {
  const unknownAccount = () => errors.unauthorized('This account no longer exists.');
  const router = Router();
  router.use(requireAuth);

  /**
   * The ticket is how the API tells the game server "I checked: this user may enter
   * this room". The two services never call each other; the browser carries the signed
   * ticket across, and it expires in a minute.
   */
  async function ticketFor(room: RoomRecord, userId: string): Promise<RoomTicket> {
    const isHost = room.hostId === userId;
    const user = await repos.users.findById(userId);
    if (!user) throw unknownAccount();
    return {
      code: room.code,
      game: room.game,
      maxPlayers: room.maxPlayers,
      isHost,
      roomTicket: await tokens.signRoomTicket({
        userId,
        room: room.code,
        game: room.game,
        host: isHost,
        maxPlayers: room.maxPlayers,
        name: user.displayName,
        color: user.avatarColor,
      }),
    };
  }

  router.post('/', async (req, res) => {
    const input = parse(createRoomSchema, req.body ?? {});
    const room = await repos.rooms.create({
      game: input.game,
      hostId: authOf(res).userId,
      maxPlayers: input.maxPlayers,
    });
    res.status(201).json(await ticketFor(room, room.hostId));
  });

  router.post('/:code/join', async (req, res) => {
    const code = parse(roomCodeSchema, req.params.code);
    const { userId } = authOf(res);
    const room = await repos.rooms.get(code);
    if (!room) throw roomNotFound(code);

    const alreadyIn = room.playerIds.includes(userId);
    // The game server keeps `status` current in Redis. A finished game's results screen
    // ('ended') still accepts players, for the rematch; a game in progress does not.
    if (!alreadyIn && (room.status === 'countdown' || room.status === 'playing')) {
      throw errors.conflict(ERROR_CODES.ROOM_IN_PROGRESS, 'That game has already started. Ask the host for a rematch.');
    }
    if (!alreadyIn && room.playerIds.length >= room.maxPlayers) {
      throw errors.conflict(ERROR_CODES.ROOM_FULL, `This room already has ${room.maxPlayers} players.`);
    }

    const joined = await repos.rooms.addPlayer(code, userId);
    if (!joined) throw roomNotFound(code); // it expired between the two calls
    res.json(await ticketFor(joined, userId));
  });

  router.get('/:code', async (req, res) => {
    const code = parse(roomCodeSchema, req.params.code);
    const room = await repos.rooms.get(code);
    if (!room) throw roomNotFound(code);
    const info: RoomInfo = {
      code: room.code,
      game: room.game,
      status: room.status,
      playerCount: room.playerIds.length,
      maxPlayers: room.maxPlayers,
      hostId: room.hostId,
    };
    res.json(info);
  });

  return router;
}

function roomNotFound(code: string): AppError {
  return new AppError(404, ERROR_CODES.ROOM_NOT_FOUND, `No room with the code ${code}. Check it with the host.`);
}
