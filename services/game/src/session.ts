import {
  addPlayer,
  ARENA_MAP,
  createWorld,
  IDLE_INPUT,
  removePlayer,
  SERVER_EVENTS,
  standings,
  stepWorld,
  TICK_MS,
  type GameType,
  type InputFrame,
  type MatchEndMsg,
  type MatchEndReason,
  type MatchPlayerResult,
  type RoomPlayer,
  type Snapshot,
} from '@neon-arena/shared';

export interface OutEvent {
  name: string;
  payload: unknown;
}

/** One running game inside a room. */
export interface GameSession {
  readonly game: GameType;
  readonly tick: number;
  pushInput(userId: string, frame: InputFrame): void;
  removePlayer(userId: string): void;
  /** Advance the simulation by one tick and return what must be announced to the room. */
  step(): OutEvent[];
  snapshot(): Snapshot;
  isOver(): boolean;
  finish(matchId: string, reason: MatchEndReason): { message: MatchEndMsg; players: MatchPlayerResult[]; durationSeconds: number };
}

const MAX_QUEUED_INPUTS = 4;

/**
 * Inputs arrive from the network in bursts; the simulation consumes exactly one per
 * player per tick. Queuing them (instead of using only the newest) means every input
 * the client predicted with is applied once on the server, in order, so the client's
 * prediction and the server's result agree. The cap means a client that floods inputs
 * gains nothing: the excess is dropped, never executed.
 */
class InputQueues {
  private readonly queues = new Map<string, InputFrame[]>();
  private readonly last = new Map<string, InputFrame>();

  push(userId: string, frame: InputFrame): void {
    const queue = this.queues.get(userId) ?? [];
    queue.push(frame);
    while (queue.length > MAX_QUEUED_INPUTS) queue.shift();
    this.queues.set(userId, queue);
  }

  /** The next input for this tick; when none has arrived, the keys are assumed to still be held. */
  next(userId: string): InputFrame {
    const frame = this.queues.get(userId)?.shift();
    if (frame) this.last.set(userId, frame);
    return frame ?? this.last.get(userId) ?? IDLE_INPUT;
  }

  remove(userId: string): void {
    this.queues.delete(userId);
    this.last.delete(userId);
  }
}

export function createSession(players: RoomPlayer[], options: { durationSeconds: number }): GameSession {
  return new BattleSession(players, options.durationSeconds);
}

class BattleSession implements GameSession {
  readonly game: GameType = 'battle';
  private readonly world = createWorld(ARENA_MAP);
  private readonly inputs = new InputQueues();
  private remainingMs: number;

  constructor(players: RoomPlayer[], private readonly durationSeconds: number) {
    this.remainingMs = durationSeconds * 1000;
    for (const p of players) addPlayer(this.world, { id: p.id, name: p.name, color: p.color });
  }

  get tick(): number {
    return this.world.tick;
  }

  pushInput(userId: string, frame: InputFrame): void {
    if (this.world.players.has(userId)) this.inputs.push(userId, frame);
  }

  removePlayer(userId: string): void {
    removePlayer(this.world, userId);
    this.inputs.remove(userId);
  }

  step(): OutEvent[] {
    const frames: Record<string, InputFrame> = {};
    for (const id of this.world.players.keys()) frames[id] = this.inputs.next(id);

    // The one line that makes the server the authority: positions, hits and scores come
    // out of this call. Nothing a client sends is copied into the world; only its keys are read.
    const events = stepWorld(this.world, frames, TICK_MS);
    this.remainingMs -= TICK_MS;

    const out: OutEvent[] = [];
    for (const event of events) {
      if (event.type === 'hit') {
        const { targetId, byId, hp, shield, x, y } = event;
        out.push({ name: SERVER_EVENTS.PLAYER_HIT, payload: { targetId, byId, hp, shield, x, y } });
      } else if (event.type === 'eliminated') {
        const { victimId, killerId, streak, x, y } = event;
        out.push({ name: SERVER_EVENTS.PLAYER_ELIMINATED, payload: { victimId, killerId, streak, x, y } });
        out.push({ name: SERVER_EVENTS.SCORE_UPDATE, payload: { scores: standings(this.world) } });
      } else if (event.type === 'respawned') {
        out.push({ name: SERVER_EVENTS.PLAYER_RESPAWNED, payload: { id: event.id, x: event.x, y: event.y } });
      } else if (event.type === 'pickup') {
        const { id, kind, pad, x, y } = event;
        out.push({ name: SERVER_EVENTS.PLAYER_PICKUP, payload: { id, kind, pad, x, y } });
      }
    }
    return out;
  }

  snapshot(): Snapshot {
    return {
      game: 'battle',
      tick: this.world.tick,
      time: this.world.time,
      secondsLeft: Math.max(0, this.remainingMs / 1000),
      players: [...this.world.players.values()].map((p) => ({
        id: p.id,
        x: round(p.x),
        y: round(p.y),
        aim: round(p.aim, 1000),
        hp: p.hp,
        alive: p.alive,
        respawnAt: p.respawnAt,
        protectedUntil: p.protectedUntil,
        eliminations: p.eliminations,
        deaths: p.deaths,
        score: p.score,
        scoreReachedAt: p.scoreReachedAt,
        shield: p.shield,
        shieldUntil: p.shieldUntil,
        rapidUntil: p.rapidUntil,
        spreadUntil: p.spreadUntil,
        streak: p.streak,
        lastSeq: p.lastSeq,
      })),
      projectiles: this.world.projectiles.map((p) => ({ id: p.id, ownerId: p.ownerId, x: round(p.x), y: round(p.y), vx: round(p.vx), vy: round(p.vy) })),
      pickups: [...this.world.pickupReadyAt],
    };
  }

  isOver(): boolean {
    return this.remainingMs <= 0;
  }

  finish(matchId: string, reason: MatchEndReason) {
    const table = standings(this.world);
    return {
      message: { matchId, game: this.game, reason, battle: table } satisfies MatchEndMsg,
      players: table.map((row) => ({
        userId: row.id,
        displayName: row.name,
        avatarColor: row.color,
        eliminations: row.eliminations,
        deaths: row.deaths,
        score: row.score,
        placement: row.placement,
      })),
      durationSeconds: Math.round(this.durationSeconds - Math.max(0, this.remainingMs) / 1000),
    };
  }
}

/** Trim floats before they go on the wire: a tenth of a unit is invisible and saves a third of the bytes. */
function round(value: number, scale = 10): number {
  return Math.round(value * scale) / scale;
}
