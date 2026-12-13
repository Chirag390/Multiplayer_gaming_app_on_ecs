import type { AddressInfo } from 'node:net';
import { TOKEN_AUDIENCE, TOKEN_ISSUER, type GameType, type JoinAck, type SimpleAck } from '@neon-arena/shared';
import { SignJWT } from 'jose';
import { pino } from 'pino';
import { io, type Socket } from 'socket.io-client';
import { localCluster, type Cluster } from '../cluster';
import { loadConfig } from '../config';
import { createGameMetrics, type GameMetrics } from '../metrics';
import type { MatchResult } from '../results';
import { createGameServer, type GameServer, type GameServerDeps } from '../server';
import { createTokenVerifier } from '../tokens';

export const SECRET = 'test-secret-that-is-comfortably-longer-than-32-characters';
const key = new TextEncoder().encode(SECRET);

function sign(claims: Record<string, unknown>, subject: string, secret = key): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(subject)
    .setIssuer(TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(secret);
}

/** Tokens exactly as the API would issue them. */
export const accessToken = (userId: string) => sign({ typ: 'access', username: userId }, userId);
export const roomTicket = (userId: string, room: string, options: { game?: GameType; host?: boolean; max?: number } = {}) =>
  sign(
    { typ: 'room', room, game: options.game ?? 'battle', host: options.host ?? false, max: options.max ?? 8, name: userId, color: '#3df0ff' },
    userId,
  );
export const forgedToken = (userId: string) =>
  sign({ typ: 'access', username: userId }, userId, new TextEncoder().encode('a-completely-different-secret-of-enough-length'));

export interface Harness {
  server: GameServer;
  url: string;
  recorded: MatchResult[];
  connect(userId: string, token?: string): Promise<Socket>;
  /** Connects and joins a room in one step. */
  seat(userId: string, room: string, options?: { game?: GameType; host?: boolean; max?: number }): Promise<Socket>;
  stop(): Promise<void>;
}

export interface ClusterOptions {
  cluster?: Cluster;
  adapter?: GameServerDeps['adapter'];
  metrics?: GameMetrics;
}

export async function startServer(env: Record<string, string> = {}, options: ClusterOptions = {}): Promise<Harness> {
  const recorded: MatchResult[] = [];
  const config = loadConfig({
    NODE_ENV: 'test',
    GAME_PORT: '0',
    JWT_ACCESS_SECRET: SECRET,
    DATA_STORE: 'memory',
    MATCH_COUNTDOWN_SECONDS: '0',
    ...env,
  });
  const metrics = options.metrics ?? createGameMetrics();
  const server = createGameServer({
    config,
    logger: pino({ level: 'silent' }),
    tokens: createTokenVerifier(config.jwtAccessSecret),
    results: { record: async (result) => void recorded.push(result) },
    cluster: options.cluster ?? localCluster(),
    adapter: options.adapter,
    metrics,
  });
  metrics.bind(server.stats);
  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const url = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;
  const sockets: Socket[] = [];

  async function connect(userId: string, token?: string): Promise<Socket> {
    const socket = io(url, { transports: ['websocket'], auth: { token: token ?? (await accessToken(userId)) }, reconnection: false });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    return socket;
  }

  return {
    server,
    url,
    recorded,
    connect,
    async seat(userId, room, options) {
      const socket = await connect(userId);
      const ack = await join(socket, await roomTicket(userId, room, options));
      if (!ack.ok) throw new Error(`join failed: ${ack.code}`);
      return socket;
    },
    async stop() {
      for (const socket of sockets) socket.disconnect();
      await server.close();
    },
  };
}

export function join(socket: Socket, ticket: string): Promise<JoinAck> {
  return socket.emitWithAck('room:join', { ticket });
}

export function act(socket: Socket, event: 'match:start' | 'match:rematch'): Promise<SimpleAck> {
  return socket.emitWithAck(event);
}

/** Resolves with the first payload of `event` that satisfies `accept`. */
export function next<T>(socket: Socket, event: string, accept: (payload: T) => boolean = () => true, timeoutMs = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timed out waiting for ${event}`));
    }, timeoutMs);
    function handler(payload: T) {
      if (!accept(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

export const idle = { up: false, down: false, left: false, right: false, aim: 0, fire: false };
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
