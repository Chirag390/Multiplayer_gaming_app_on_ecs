import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  type InputFrame,
  type JoinAck,
  type MatchStartedMsg,
  type RoomStateMsg,
  type SimpleAck,
} from '@neon-arena/shared';
import { io, type Socket } from 'socket.io-client';
import { api } from '../../lib/api';
import { config } from '../../lib/config';

export type ConnectionStatus = 'connected' | 'closed';

export class RoomConnectionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RoomConnectionError';
  }
}

/**
 * One player's live link to one room on the game server. Created in the lobby and kept
 * through the game, so the socket that showed the roster is the one that carries inputs.
 *
 * The connection goes to this page's own origin and path (/socket.io). In development
 * Vite forwards that to the game service on port 3001; in AWS CloudFront and the load
 * balancer do. The browser never needs to know where the game server really is.
 */
export class RoomConnection {
  private state: RoomStateMsg;
  private status: ConnectionStatus = 'connected';
  private closeReason: string | null = null;
  private serial = 0;
  /** Seconds left in the current pre-game countdown, as last announced. */
  countdown = 0;
  /** The most recent game start, for a screen that mounts after it was announced. */
  lastStarted: MatchStartedMsg | null = null;
  private readonly listeners = new Set<() => void>();

  private constructor(
    readonly code: string,
    private readonly socket: Socket,
    initial: RoomStateMsg,
  ) {
    this.state = initial;
    socket.on(SERVER_EVENTS.ROOM_STATE, (next: RoomStateMsg) => {
      // Each new game (the first, and every rematch) gets a number, so the screen can start fresh for it.
      const begins = next.status === 'countdown' || (next.status === 'playing' && this.state.status !== 'countdown');
      if (begins && this.state.status !== next.status) this.serial += 1;
      this.state = next;
      this.notify();
    });
    socket.on(SERVER_EVENTS.MATCH_COUNTDOWN, ({ secondsLeft }: { secondsLeft: number }) => {
      this.countdown = secondsLeft;
    });
    socket.on(SERVER_EVENTS.MATCH_STARTED, (started: MatchStartedMsg) => {
      this.lastStarted = started;
    });
    socket.on(SERVER_EVENTS.ERROR_GAME, (error: { message?: string }) => {
      this.closeReason = error.message ?? null;
    });
    socket.on(SERVER_EVENTS.SERVER_SHUTDOWN, () => {
      this.closeReason = 'The game server is restarting. Create or join a room again in a moment.';
    });
    socket.on('disconnect', () => {
      this.status = 'closed';
      this.closeReason ??= 'The connection to the game server was lost.';
      if (connections.get(code) === this) connections.delete(code);
      this.notify();
    });
  }

  /** Gets a room ticket from the API, connects to the game server with the access token, and takes a seat. */
  static open(code: string): Promise<RoomConnection> {
    const existing = connections.get(code);
    if (existing) return Promise.resolve(existing);
    // Two callers asking at once (React mounts effects twice in development) share one attempt,
    // so one player never opens two sockets for the same seat.
    let attempt = opening.get(code);
    if (!attempt) {
      attempt = RoomConnection.connect(code).finally(() => opening.delete(code));
      opening.set(code, attempt);
    }
    return attempt;
  }

  private static async connect(code: string): Promise<RoomConnection> {

    const ticket = await api.joinRoom(code);
    const token = (await api.getAccessToken?.()) ?? null;
    if (!token) throw new RoomConnectionError('UNAUTHORIZED', 'Your session has ended. Log in again.');

    const socket = io({
      path: config.socketPath,
      // WebSocket only, matching the server: no long-polling, so no sticky sessions are needed.
      transports: ['websocket'],
      auth: { token },
      // If the link drops mid-game the seat is gone; reconnecting silently would only hide that.
      reconnection: false,
    });

    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', (error) =>
          reject(
            new RoomConnectionError(
              error.message === 'UNAUTHORIZED' ? 'UNAUTHORIZED' : 'UNREACHABLE',
              error.message === 'UNAUTHORIZED'
                ? 'Your session has ended. Log in again.'
                : 'Cannot reach the game server. Check that it is running and try again.',
            ),
          ),
        );
      });
      const answer: JoinAck = await socket.timeout(5000).emitWithAck(CLIENT_EVENTS.ROOM_JOIN, { ticket: ticket.roomTicket });
      if (!answer.ok) throw new RoomConnectionError(answer.code, answer.message);
      const connection = new RoomConnection(code, socket, answer.room);
      connections.set(code, connection);
      return connection;
    } catch (error) {
      socket.disconnect();
      throw error instanceof RoomConnectionError
        ? error
        : new RoomConnectionError('UNREACHABLE', 'The game server did not answer. Try again.');
    }
  }

  static get(code: string): RoomConnection | null {
    return connections.get(code) ?? null;
  }

  // Shaped for React's useSyncExternalStore.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = (): RoomStateMsg => this.state;
  getStatus = (): ConnectionStatus => this.status;
  getSerial = (): number => this.serial;

  get lostReason(): string | null {
    return this.status === 'closed' ? this.closeReason : null;
  }

  /** Subscribe to one server event. Returns the function that unsubscribes. */
  on<T>(event: string, handler: (payload: T) => void): () => void {
    this.socket.on(event, handler);
    return () => this.socket.off(event, handler);
  }

  start(): Promise<SimpleAck> {
    return this.request(CLIENT_EVENTS.MATCH_START);
  }

  rematch(): Promise<SimpleAck> {
    return this.request(CLIENT_EVENTS.MATCH_REMATCH);
  }

  /** Inputs are fire-and-forget: there are thirty a second and a late one is worthless. */
  sendInput(frame: InputFrame): void {
    if (this.status === 'connected') this.socket.volatile.emit(CLIENT_EVENTS.PLAYER_INPUT, frame);
  }

  leave(): void {
    this.closeReason = 'You left the room.';
    if (connections.get(this.code) === this) connections.delete(this.code);
    this.socket.disconnect();
  }

  private async request(event: string): Promise<SimpleAck> {
    try {
      return await this.socket.timeout(5000).emitWithAck(event);
    } catch {
      return { ok: false, code: 'TIMEOUT', message: 'The game server did not answer. Try again.' };
    }
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

const connections = new Map<string, RoomConnection>();
const opening = new Map<string, Promise<RoomConnection>>();
