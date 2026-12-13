import { randomUUID } from 'node:crypto';
import { createServer, type Server as HttpServer } from 'node:http';
import {
  CLIENT_EVENTS,
  GAME,
  inputFrameSchema,
  PLAYER_COLORS,
  joinRoomSchema,
  SERVER_EVENTS,
  TICK_MS,
  type GameType,
  type JoinAck,
  type MatchEndReason,
  type MatchStartedMsg,
  type RoomPlayer,
  type RoomStateMsg,
  type RoomStatus,
  type SimpleAck,
} from '@neon-arena/shared';
import type { Logger } from 'pino';
import { Server, type ServerOptions, type Socket } from 'socket.io';
import type { Cluster, RoomCommand } from './cluster';
import type { GameConfig } from './config';
import type { GameMetrics } from './metrics';
import type { ResultsSink } from './results';
import { createSession, type GameSession } from './session';
import type { AccessClaims, TokenVerifier } from './tokens';

export interface DependencyHealth {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface GameServerDeps {
  config: GameConfig;
  logger: Logger;
  tokens: TokenVerifier;
  results: ResultsSink;
  /** Who owns which room, and the relay between processes (cluster.ts). */
  cluster: Cluster;
  /** The Socket.IO Redis adapter when running several processes; the default in-memory adapter otherwise. */
  adapter?: ServerOptions['adapter'];
  /** Dependency checks for /ready (Redis, PostgreSQL). */
  health?: () => Promise<DependencyHealth[]>;
  /** Prometheus metrics; omitted in tests that only need the socket behaviour. */
  metrics?: GameMetrics;
}

interface Member extends RoomPlayer {
  socketId: string;
}

interface Room {
  code: string;
  game: GameType;
  hostId: string;
  maxPlayers: number;
  status: RoomStatus;
  members: Map<string, Member>;
  session: GameSession | null;
  matchId: string | null;
  startedAt: Date | null;
  countdown: NodeJS.Timeout | null;
}

interface SocketData {
  user: AccessClaims;
  room?: string;
  /** The instance running `room`. Every event for the room is sent there. */
  owner?: string;
  /** Inputs received in the current one-second window, for rate limiting. */
  inputCount: number;
  inputWindowStart: number;
  dropped: number;
}

type GameSocket = Socket<Record<string, never>, Record<string, never>, Record<string, never>, SocketData>;

/** Up to two inputs per tick is generous for an honest client; anything beyond that is dropped. */
const MAX_INPUTS_PER_SECOND = GAME.TICK_RATE * 2;
const MAX_DROPPED_BEFORE_DISCONNECT = 600;

export interface GameServer {
  httpServer: HttpServer;
  io: Server;
  /** Live numbers, exported as metrics in Phase 11. */
  stats(): { rooms: number; playing: number; sockets: number; lastTickMs: number };
  /** Ends running games, stores their results, and closes every connection. */
  close(): Promise<void>;
}

export function createGameServer({ config, logger, tokens, results, cluster, adapter, health, metrics }: GameServerDeps): GameServer {
  /** Rooms this instance owns and simulates. Players of these rooms may be connected to any instance. */
  const rooms = new Map<string, Room>();
  let lastTickMs = 0;
  let draining = false;

  const httpServer = createServer((req, res) => {
    // Socket.IO handles its own path. Everything else this server answers is operational.
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'ok' }));
    } else if (req.url === '/ready') {
      // Not ready while draining or while a dependency is down, so new players are sent elsewhere.
      void (async () => {
        const dependencies = health ? await health().catch(() => [{ name: 'dependencies', ok: false }]) : [];
        const ready = !draining && dependencies.every((d) => d.ok);
        res
          .writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ status: draining ? 'draining' : ready ? 'ready' : 'not_ready', instance: cluster.instanceId, dependencies, ...stats() }));
      })();
    } else if (req.url === '/metrics') {
      // Scraped by Prometheus (Phase 11). Operational only, like /health: no auth, no game data.
      void (async () => {
        if (!metrics) {
          res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'metrics are not enabled' }));
          return;
        }
        const body = await metrics.registry.metrics();
        res.writeHead(200, { 'Content-Type': metrics.registry.contentType }).end(body);
      })();
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'not found' }));
    }
  });

  const io = new Server(httpServer, {
    path: '/socket.io',
    // WebSocket only: one long-lived connection stays on one task, so the load balancer
    // needs no sticky sessions (ADR 0005).
    transports: ['websocket'],
    // The largest legitimate message is a room ticket. Refuse anything bigger before parsing it.
    maxHttpBufferSize: 8 * 1024,
    pingInterval: 25_000,
    pingTimeout: 20_000,
    ...(adapter ? { adapter } : {}),
  });

  /*
    Authentication happens during the handshake, before the connection is accepted.
    A socket without a valid access token never reaches any event handler.
  */
  io.use(async (socket, next) => {
    const claims = await tokens.verifyAccess(socket.handshake.auth?.token);
    if (!claims) return next(new Error('UNAUTHORIZED'));
    const data = socket.data as SocketData;
    data.user = claims;
    data.inputCount = 0;
    data.inputWindowStart = Date.now();
    data.dropped = 0;
    next();
  });

  function stateOf(room: Room): RoomStateMsg {
    return {
      code: room.code,
      game: room.game,
      status: room.status,
      hostId: room.hostId,
      maxPlayers: room.maxPlayers,
      players: [...room.members.values()].map((m) => ({
        id: m.id,
        name: m.name,
        color: m.color,
        isHost: m.id === room.hostId,
      })),
    };
  }

  function broadcastState(room: Room): void {
    io.to(room.code).emit(SERVER_EVENTS.ROOM_STATE, stateOf(room));
  }

  /** Every status change also goes to Redis, where the API reads it to refuse joins to a game in progress. */
  function setStatus(room: Room, status: RoomStatus): void {
    room.status = status;
    cluster.roomStatus(room.code, status);
  }

  function fail(code: string, message: string): { ok: false; code: string; message: string } {
    return { ok: false, code, message };
  }

  function cancelCountdown(room: Room): void {
    if (room.countdown) clearInterval(room.countdown);
    room.countdown = null;
  }

  function startCountdown(room: Room): void {
    setStatus(room, 'countdown');
    let secondsLeft = config.countdownSeconds;
    broadcastState(room);
    if (secondsLeft <= 0) return startMatch(room);
    io.to(room.code).emit(SERVER_EVENTS.MATCH_COUNTDOWN, { secondsLeft });
    room.countdown = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft > 0) {
        io.to(room.code).emit(SERVER_EVENTS.MATCH_COUNTDOWN, { secondsLeft });
      } else {
        cancelCountdown(room);
        startMatch(room);
      }
    }, 1000);
  }

  function startMatch(room: Room): void {
    const players = stateOf(room).players;
    room.session = createSession(players, { durationSeconds: config.matchDurationSeconds });
    room.matchId = randomUUID();
    room.startedAt = new Date();
    setStatus(room, 'playing');
    const started: MatchStartedMsg = {
      matchId: room.matchId,
      game: room.game,
      players,
      durationSeconds: config.matchDurationSeconds,
    };
    io.to(room.code).emit(SERVER_EVENTS.MATCH_STARTED, started);
    broadcastState(room);
    logger.info({ room: room.code, game: room.game, matchId: room.matchId, players: players.length }, 'match started');
  }

  async function endMatch(room: Room, reason: MatchEndReason): Promise<void> {
    const session = room.session;
    if (!session || !room.matchId || !room.startedAt) return;
    const finished = session.finish(room.matchId, reason);
    const startedAt = room.startedAt;
    const matchId = room.matchId;
    room.session = null;
    setStatus(room, 'ended');
    io.to(room.code).emit(SERVER_EVENTS.MATCH_END, finished.message);
    broadcastState(room);
    logger.info({ room: room.code, game: room.game, matchId, reason }, 'match ended');

    // A game that fell apart because players left is not a result worth keeping.
    if (reason === 'abandoned') return;
    await results.record({
      id: matchId,
      game: room.game,
      roomCode: room.code,
      startedAt,
      endedAt: new Date(),
      durationSeconds: finished.durationSeconds,
      endedReason: reason,
      players: finished.players,
    });
    metrics?.matchRecorded();
  }

  /*
    ---- The owner side ----
    These functions run only on the instance that owns the room. They know players by
    user id and socket id, never by socket object, because the socket may be connected
    to a different instance (cluster.ts). Everything they send goes through io.to(...),
    which the Redis adapter delivers wherever the socket is.
  */

  function onJoin(command: Extract<RoomCommand, { kind: 'join' }>): JoinAck {
    if (draining) return fail('SERVER_SHUTDOWN', 'This server is restarting. Try again in a moment.');
    const { code, userId, socketId, seat } = command;
    let room = rooms.get(code);
    if (!room) {
      room = {
        code,
        game: seat.game,
        hostId: '',
        maxPlayers: seat.maxPlayers,
        status: 'lobby',
        members: new Map(),
        session: null,
        matchId: null,
        startedAt: null,
        countdown: null,
      };
      rooms.set(code, room);
    }

    const existing = room.members.get(userId);
    if (!existing) {
      if (room.status === 'playing' || room.status === 'countdown') {
        return fail('ROOM_IN_PROGRESS', 'That game has already started.');
      }
      if (room.members.size >= room.maxPlayers) return fail('ROOM_FULL', 'That room is full.');
    } else if (existing.socketId !== socketId) {
      // One seat per account: a second tab takes over and the first is told why it was closed.
      io.to(existing.socketId).emit(SERVER_EVENTS.ERROR_GAME as never, { code: 'REPLACED', message: 'You joined this room from another window.' } as never);
      io.in(existing.socketId).disconnectSockets(true);
    }

    // Two players who chose the same colour would look identical in the arena: the later one gets a free colour.
    const color = existing?.color ?? distinctColor(room, userId, seat.color);
    room.members.set(userId, { id: userId, name: seat.name, color, isHost: false, socketId });
    if (seat.host || !room.hostId) room.hostId = seat.host ? userId : room.hostId || userId;
    if (!existing) io.to(code).except(socketId).emit(SERVER_EVENTS.PLAYER_JOINED as never, { id: userId, name: seat.name } as never);
    broadcastState(room);
    return { ok: true, room: stateOf(room) };
  }

  function onLeave({ code, userId, socketId }: Extract<RoomCommand, { kind: 'leave' }>): void {
    const room = rooms.get(code);
    if (!room) return;
    // A player who reconnected has a newer socket in the room; the old one leaving changes nothing.
    if (room.members.get(userId)?.socketId !== socketId) return;
    room.members.delete(userId);
    room.session?.removePlayer(userId);
    cluster.playerLeft(code, userId);
    io.to(code).emit(SERVER_EVENTS.PLAYER_LEFT, { id: userId });

    if (room.members.size === 0) {
      cancelCountdown(room);
      rooms.delete(code);
      cluster.release(code);
      return;
    }
    // The room must always have a host who can start and restart games.
    if (room.hostId === userId) room.hostId = room.members.keys().next().value!;
    if (room.members.size < GAME.ROOM_MIN_PLAYERS) {
      if (room.status === 'countdown') {
        cancelCountdown(room);
        setStatus(room, 'lobby');
      } else if (room.status === 'playing') {
        void endMatch(room, 'abandoned');
        return;
      }
    }
    broadcastState(room);
  }

  function onHost({ code, userId, action }: Extract<RoomCommand, { kind: 'host' }>): SimpleAck {
    const room = rooms.get(code);
    if (!room || !room.members.has(userId)) return fail('NOT_IN_ROOM', 'Join a room first.');
    // The host is whoever the server says it is. A client claiming to be host changes nothing.
    if (room.hostId !== userId) return fail('NOT_HOST', 'Only the host can do that.');
    if (room.status !== (action === 'start' ? 'lobby' : 'ended')) return fail('WRONG_STATE', 'The room is not ready for that.');
    if (room.members.size < GAME.ROOM_MIN_PLAYERS) {
      return fail('NOT_ENOUGH_PLAYERS', `A game needs at least ${GAME.ROOM_MIN_PLAYERS} players.`);
    }
    startCountdown(room);
    return { ok: true };
  }

  cluster.handle((command) => {
    switch (command.kind) {
      case 'join':
        return onJoin(command);
      case 'leave':
        return onLeave(command);
      case 'host':
        return onHost(command);
      case 'input': {
        const room = rooms.get(command.code);
        if (room?.session && room.members.has(command.userId)) room.session.pushInput(command.userId, command.frame);
        return undefined;
      }
    }
  });

  /*
    ---- The socket side ----
    These run on whichever instance holds the player's connection. They authenticate,
    validate and rate-limit, which needs nothing but the socket, then hand the event to
    the room's owner: a direct call when that is this instance, a Redis message when not.
  */

  function leaveRoom(socket: GameSocket): void {
    const { room: code, owner } = socket.data;
    socket.data.room = undefined;
    socket.data.owner = undefined;
    if (!code || !owner) return;
    void socket.leave(code);
    cluster.send(owner, { kind: 'leave', code, userId: socket.data.user.userId, socketId: socket.id });
  }

  io.on('connection', (rawSocket) => {
    const socket = rawSocket as unknown as GameSocket;
    const user = socket.data.user;

    socket.on(CLIENT_EVENTS.ROOM_JOIN as never, async (payload: unknown, ack?: (answer: JoinAck) => void) => {
      const reply = typeof ack === 'function' ? ack : () => undefined;
      const parsed = joinRoomSchema.safeParse(payload);
      const ticket = parsed.success ? await tokens.verifyRoomTicket(parsed.data.ticket) : null;
      if (!ticket) return reply(fail('INVALID_TICKET', 'That room ticket is not valid. Join the room again.'));
      // The ticket must have been issued to the same account that opened this connection.
      if (ticket.userId !== user.userId) return reply(fail('FORBIDDEN', 'That ticket belongs to another player.'));
      if (draining) return reply(fail('SERVER_SHUTDOWN', 'This server is restarting. Try again in a moment.'));

      if (socket.data.room && socket.data.room !== ticket.room) leaveRoom(socket);

      let answer: JoinAck;
      let owner: string;
      try {
        owner = await cluster.ownerOf(ticket.room);
        answer = (await cluster.request(owner, {
          kind: 'join',
          code: ticket.room,
          userId: user.userId,
          socketId: socket.id,
          seat: { game: ticket.game, host: ticket.host, maxPlayers: ticket.maxPlayers, name: ticket.name, color: ticket.color },
        })) as JoinAck;
      } catch (error) {
        logger.warn({ err: (error as Error).message, room: ticket.room }, 'could not reach the room owner');
        return reply(fail('ROOM_UNAVAILABLE', 'That room is not reachable right now. Try again in a moment.'));
      }
      if (answer.ok) {
        socket.data.room = ticket.room;
        socket.data.owner = owner;
        await socket.join(ticket.room);
      }
      reply(answer);
    });

    socket.on(CLIENT_EVENTS.ROOM_LEAVE as never, (ack?: (answer: SimpleAck) => void) => {
      leaveRoom(socket);
      if (typeof ack === 'function') ack({ ok: true });
    });

    /** The two host-only actions. Whether this player may do it is decided by the owner. */
    async function hostAction(action: 'start' | 'rematch', ack: unknown): Promise<void> {
      const reply = typeof ack === 'function' ? (ack as (answer: SimpleAck) => void) : () => undefined;
      const { room: code, owner } = socket.data;
      if (!code || !owner) return reply(fail('NOT_IN_ROOM', 'Join a room first.'));
      try {
        reply((await cluster.request(owner, { kind: 'host', code, userId: user.userId, action })) as SimpleAck);
      } catch {
        reply(fail('ROOM_UNAVAILABLE', 'That room is not reachable right now. Try again in a moment.'));
      }
    }
    socket.on(CLIENT_EVENTS.MATCH_START as never, (ack: unknown) => void hostAction('start', ack));
    socket.on(CLIENT_EVENTS.MATCH_REMATCH as never, (ack: unknown) => void hostAction('rematch', ack));

    socket.on(CLIENT_EVENTS.PLAYER_INPUT as never, (payload: unknown) => {
      const data = socket.data;
      const now = Date.now();
      if (now - data.inputWindowStart >= 1000) {
        data.inputWindowStart = now;
        data.inputCount = 0;
      }
      data.inputCount += 1;
      const frame = data.inputCount <= MAX_INPUTS_PER_SECOND ? inputFrameSchema.safeParse(payload) : null;
      if (!frame?.success || !data.room || !data.owner) {
        // Too fast, malformed, or sent outside a room: ignored, and counted.
        data.dropped += 1;
        if (data.dropped > MAX_DROPPED_BEFORE_DISCONNECT) socket.disconnect(true);
        return;
      }
      // Validated here, so only clean frames cross the network to the owner.
      cluster.send(data.owner, { kind: 'input', code: data.room, userId: user.userId, frame: frame.data });
    });

    socket.on(CLIENT_EVENTS.NET_PING as never, (payload: unknown, ack?: (answer: unknown) => void) => {
      if (typeof ack === 'function') ack({ t: (payload as { t?: unknown })?.t ?? null, serverTime: Date.now() });
    });

    socket.on('disconnect', () => leaveRoom(socket));
  });

  /*
    The simulation clock. One timer drives every room. Real elapsed time is accumulated
    and spent in fixed TICK_MS steps, so a briefly busy event loop is followed by a
    catch-up step instead of the game slowing down, and every client's prediction (which
    uses the same step size) stays in agreement with the server.
  */
  let previous = performance.now();
  let accumulator = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    accumulator += now - previous;
    previous = now;
    // After a long stall, drop the backlog instead of simulating seconds of game in one burst.
    if (accumulator > TICK_MS * 6) accumulator = TICK_MS * 6;

    while (accumulator >= TICK_MS) {
      accumulator -= TICK_MS;
      const started = performance.now();
      // One pacing decision per tick, shared by every room playing on this instance.
      const sendSnapshot = snapshotDue();
      for (const room of rooms.values()) {
        const session = room.session;
        if (room.status !== 'playing' || !session) continue;
        for (const event of session.step()) io.to(room.code).emit(event.name, event.payload);
        // "volatile" lets a slow client skip a snapshot instead of receiving a growing
        // queue of stale ones.
        if (sendSnapshot) io.to(room.code).volatile.emit(SERVER_EVENTS.STATE_SNAPSHOT, session.snapshot());
        if (session.isOver()) void endMatch(room, 'timer');
      }
      lastTickMs = performance.now() - started;
      metrics?.observeTick(lastTickMs);
    }
  }, 8);

  /*
    Snapshot pacing. The simulation runs at 30 Hz; snapshots go out at the configured
    rate (20 Hz by default = two of every three ticks). A fractional accumulator spreads
    them evenly instead of in bursts, so a slow client sees a steady stream.
  */
  let snapshotAccumulator = 0;
  function snapshotDue(): boolean {
    snapshotAccumulator += config.snapshotRate;
    if (snapshotAccumulator < GAME.TICK_RATE) return false;
    snapshotAccumulator -= GAME.TICK_RATE;
    return true;
  }

  function stats() {
    let playing = 0;
    for (const room of rooms.values()) if (room.status === 'playing') playing += 1;
    return { rooms: rooms.size, playing, sockets: io.engine.clientsCount, lastTickMs: Math.round(lastTickMs * 100) / 100 };
  }

  return {
    httpServer,
    io,
    stats,
    async close() {
      if (draining) return;
      draining = true;
      await cluster.drain();
      const notice = { message: 'The game server is restarting.' };
      // Players connected here, and players anywhere in a room this instance runs. (A plain
      // io.emit would reach every player on every instance through the Redis adapter.)
      io.local.emit(SERVER_EVENTS.SERVER_SHUTDOWN, notice);
      for (const code of rooms.keys()) io.to(code).emit(SERVER_EVENTS.SERVER_SHUTDOWN, notice);
      clearInterval(loop);
      // Games in progress are ended and their results stored before the process may exit.
      const pending: Promise<void>[] = [];
      for (const room of rooms.values()) {
        cancelCountdown(room);
        if (room.status === 'playing') pending.push(endMatch(room, 'server_shutdown'));
      }
      await Promise.all(pending);
      // Give the final messages (results, the shutdown notice) a moment to leave before sockets close.
      await new Promise((resolve) => setTimeout(resolve, 300));
      // Players of these rooms connected to other instances lose their room with it (ADR 0004).
      for (const code of rooms.keys()) {
        io.in(code).disconnectSockets(true);
        cluster.release(code);
      }
      await io.close();
      // Sockets closing above tell the owners of other rooms that their players left; let that go out.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await cluster.close();
    },
  };
}

/** The player's own colour, unless someone else in the room already has it; then the first free one. */
function distinctColor(room: { members: Map<string, { id: string; color: string }> }, userId: string, wanted: string): string {
  const taken = new Set([...room.members.values()].filter((m) => m.id !== userId).map((m) => m.color.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  return PLAYER_COLORS.find((color) => !taken.has(color.toLowerCase())) ?? wanted;
}
