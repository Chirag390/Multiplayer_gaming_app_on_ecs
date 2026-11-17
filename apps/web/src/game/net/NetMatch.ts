import {
  addPlayer,
  ARENA_MAP,
  createWorld,
  IDLE_INPUT,
  movePlayer,
  SERVER_EVENTS,
  standings,
  TICK_MS,
  type BattleSnapshot,
  type InputFrame,
  type MatchEndMsg,
  type PickupKind,
  type PlayerState,
  type RoomPlayer,
  type SimEvent,
  type Snapshot,
  type Standing,
} from '@neon-arena/shared';
import type { BattleDriver } from '../drivers';
import { Announcer, meHud, type HudState, type MatchPhase } from '../hud';
import type { RoomConnection } from './connection';

/** Other players are drawn this far in the past, so there are always two snapshots to blend between. */
export const INTERPOLATION_MS = 100;
const HUD_INTERVAL_MS = 100;
const SNAPSHOT_HISTORY = 12;
const TICK_SECONDS = TICK_MS / 1000;

interface TimedSnapshot {
  snapshot: BattleSnapshot;
}

/**
 * A battle played on the game server.
 *
 * The server owns the truth. This class does three things to make that feel immediate:
 *
 * 1. Prediction. The local player's keys are applied here at once, with the same
 *    movePlayer() the server runs, instead of waiting for the round trip.
 * 2. Reconciliation. Every snapshot says which input the server has processed
 *    (lastSeq). The local position is reset to the server's and the inputs the
 *    server has not seen yet are replayed on top. If prediction was right, nothing
 *    visibly changes; if it was wrong (or tampered with), the server's version wins.
 * 3. Interpolation. Everyone else is drawn slightly in the past, blended between the
 *    two snapshots either side of that moment, so twenty updates a second look smooth.
 */
export class NetMatch implements BattleDriver {
  readonly world = createWorld(ARENA_MAP, 1);
  /** Empty on purpose: positions are written into `world` already blended, ready to draw. */
  readonly previous = new Map<string, { x: number; y: number }>();
  alpha = 1;

  private phase: MatchPhase = 'countdown';
  private countdown = 0;
  private results: Standing[] | null = null;
  private history: TimedSnapshot[] = [];
  /** Estimated (server simulation time - local clock). */
  private clockOffset: number | null = null;

  private input: Omit<InputFrame, 'seq'> = IDLE_INPUT;
  private seq = 0;
  private pending: InputFrame[] = [];
  private predicted: { x: number; y: number } | null = null;
  private predictedBefore: { x: number; y: number } | null = null;
  private accumulator = 0;

  private readonly announcer: Announcer;
  /** Projectiles drawn last frame, to spot new shots (muzzle flash) and spent ones (sparks). */
  private drawnShells = new Map<number, { x: number; y: number }>();
  private sinceHudMs = HUD_INTERVAL_MS;
  private hud: HudState;
  private readonly hudListeners = new Set<() => void>();
  private readonly eventListeners = new Set<(event: SimEvent) => void>();
  private readonly unsubscribe: (() => void)[] = [];

  constructor(
    private readonly connection: RoomConnection,
    readonly localId: string,
    players: RoomPlayer[],
  ) {
    this.announcer = new Announcer(localId);
    for (const p of players) addPlayer(this.world, { id: p.id, name: p.name, color: p.color });

    this.countdown = connection.countdown;
    this.hud = this.buildHud();
  }

  /**
   * Start listening to the game server. Returns the function that stops listening, which
   * is the shape a React effect wants: attach on mount, detach on unmount.
   */
  attach(): () => void {
    const connection = this.connection;
    // The game may already be running by the time this screen appears.
    if (connection.getState().status === 'playing' && this.phase === 'countdown') this.phase = 'playing';
    this.unsubscribe.push(
      connection.on<{ secondsLeft: number }>(SERVER_EVENTS.MATCH_COUNTDOWN, ({ secondsLeft }) => {
        this.phase = 'countdown';
        this.countdown = secondsLeft;
        this.publishHud();
      }),
      connection.on(SERVER_EVENTS.MATCH_STARTED, () => {
        this.phase = 'playing';
        this.publishHud();
      }),
      connection.on<Snapshot>(SERVER_EVENTS.STATE_SNAPSHOT, (snapshot) => {
        if (snapshot.game === 'battle') this.onSnapshot(snapshot);
      }),
      connection.on<{ targetId: string; byId: string; hp: number; shield: number; x: number; y: number }>(
        SERVER_EVENTS.PLAYER_HIT,
        (e) => this.emit({ type: 'hit', ...e }),
      ),
      connection.on<{ victimId: string; killerId: string; streak: number; x: number; y: number }>(
        SERVER_EVENTS.PLAYER_ELIMINATED,
        (e) => {
          const killer = this.world.players.get(e.killerId);
          const victim = this.world.players.get(e.victimId);
          if (killer && victim) this.announcer.eliminated(killer, victim, e.streak, performance.now());
          this.sinceHudMs = HUD_INTERVAL_MS;
          this.emit({ type: 'eliminated', ...e });
        },
      ),
      connection.on<{ id: string; kind: PickupKind; pad: number; x: number; y: number }>(SERVER_EVENTS.PLAYER_PICKUP, (e) => {
        this.announcer.pickup(e.id, e.kind, performance.now());
        this.sinceHudMs = HUD_INTERVAL_MS;
        this.emit({ type: 'pickup', ...e });
      }),
      connection.on<{ id: string; x: number; y: number }>(SERVER_EVENTS.PLAYER_RESPAWNED, (e) => {
        this.announcer.respawned(e.id);
        this.emit({ type: 'respawned', ...e });
      }),
      connection.on<MatchEndMsg>(SERVER_EVENTS.MATCH_END, (message) => {
        this.phase = 'ended';
        this.results = message.battle ?? standings(this.world);
        this.publishHud();
      }),
    );
    this.publishHud();
    return () => {
      for (const off of this.unsubscribe.splice(0)) off();
    };
  }

  get localPlayer(): PlayerState | null {
    return this.world.players.get(this.localId) ?? null;
  }

  setLocalInput(input: Omit<InputFrame, 'seq'>): void {
    this.input = input;
  }

  update(deltaMs: number): void {
    const delta = Math.min(deltaMs, 250);
    if (this.phase === 'playing') {
      this.accumulator += delta;
      while (this.accumulator >= TICK_MS) {
        this.accumulator -= TICK_MS;
        this.clientTick();
      }
      this.render();
    }
    this.sinceHudMs += delta;
    if (this.sinceHudMs >= HUD_INTERVAL_MS) this.publishHud();
  }

  /** Thirty times a second, in step with the server: send the keys and predict their effect. */
  private clientTick(): void {
    const frame: InputFrame = { ...this.input, seq: ++this.seq };
    this.connection.sendInput(frame);
    const me = this.localPlayer;
    if (!me?.alive || !this.predicted) {
      this.pending = [];
      return;
    }
    this.pending.push(frame);
    if (this.pending.length > 60) this.pending.shift();
    this.predictedBefore = { ...this.predicted };
    movePlayer(this.predicted, frame, TICK_SECONDS, ARENA_MAP);
  }

  private onSnapshot(snapshot: BattleSnapshot): void {
    this.history.push({ snapshot });
    if (this.history.length > SNAPSHOT_HISTORY) this.history.shift();

    // The largest (server time - local time) seen recently belongs to the packet that
    // travelled fastest, which makes it the best estimate of the true clock difference.
    const offset = snapshot.time - performance.now();
    this.clockOffset = this.clockOffset === null ? offset : Math.max(offset, this.clockOffset - 0.5);

    const present = new Set<string>();
    for (const remote of snapshot.players) {
      present.add(remote.id);
      const player = this.world.players.get(remote.id);
      if (!player) continue;
      player.hp = remote.hp;
      player.alive = remote.alive;
      player.respawnAt = remote.respawnAt;
      player.protectedUntil = remote.protectedUntil;
      player.eliminations = remote.eliminations;
      player.deaths = remote.deaths;
      player.score = remote.score;
      player.scoreReachedAt = remote.scoreReachedAt;
      player.shield = remote.shield;
      player.shieldUntil = remote.shieldUntil;
      player.rapidUntil = remote.rapidUntil;
      player.spreadUntil = remote.spreadUntil;
      player.streak = remote.streak;
    }
    this.world.pickupReadyAt = snapshot.pickups;
    for (const id of [...this.world.players.keys()]) if (!present.has(id)) this.world.players.delete(id);

    // Reconciliation: start again from the server's position and replay what it has not seen.
    const me = snapshot.players.find((p) => p.id === this.localId);
    if (me?.alive) {
      const corrected = { x: me.x, y: me.y };
      this.pending = this.pending.filter((frame) => frame.seq > me.lastSeq);
      for (const frame of this.pending) movePlayer(corrected, frame, TICK_SECONDS, ARENA_MAP);
      const jumped = !this.predicted || Math.hypot(corrected.x - this.predicted.x, corrected.y - this.predicted.y) > 60;
      this.predicted = corrected;
      if (jumped || !this.predictedBefore) this.predictedBefore = { ...corrected }; // spawn or respawn: do not slide
    } else {
      this.predicted = null;
      this.predictedBefore = null;
      this.pending = [];
    }
  }

  /** Writes ready-to-draw positions into `world` for this frame. */
  private render(): void {
    if (this.history.length === 0 || this.clockOffset === null) return;
    const latest = this.history[this.history.length - 1]!.snapshot;
    const renderTime = Math.min(latest.time, performance.now() + this.clockOffset - INTERPOLATION_MS);

    let older = this.history[0]!.snapshot;
    let newer = older;
    for (let i = this.history.length - 1; i >= 0; i--) {
      const candidate = this.history[i]!.snapshot;
      if (candidate.time <= renderTime) {
        older = candidate;
        newer = this.history[i + 1]?.snapshot ?? candidate;
        break;
      }
    }
    const span = newer.time - older.time;
    const t = span > 0 ? Math.max(0, Math.min(1, (renderTime - older.time) / span)) : 1;
    this.world.time = renderTime;

    for (const b of newer.players) {
      const player = this.world.players.get(b.id);
      if (!player) continue;
      if (b.id === this.localId && this.predicted && this.predictedBefore) {
        const local = this.accumulator / TICK_MS;
        player.x = this.predictedBefore.x + (this.predicted.x - this.predictedBefore.x) * local;
        player.y = this.predictedBefore.y + (this.predicted.y - this.predictedBefore.y) * local;
        player.aim = this.input.aim;
        continue;
      }
      const a = older.players.find((p) => p.id === b.id);
      const blend = a && a.alive && b.alive && Math.hypot(b.x - a.x, b.y - a.y) < 150;
      player.x = blend ? a.x + (b.x - a.x) * t : b.x;
      player.y = blend ? a.y + (b.y - a.y) * t : b.y;
      player.aim = blend ? a.aim + shortestTurn(a.aim, b.aim) * t : b.aim;
    }

    // Projectiles fly in straight lines, so they are carried forward from the older snapshot.
    const stillFlying = new Set(newer.projectiles.map((p) => p.id));
    const elapsed = (renderTime - older.time) / 1000;
    this.world.projectiles = older.projectiles
      .filter((p) => older === newer || stillFlying.has(p.id))
      .map((p) => ({ ...p, x: p.x + p.vx * elapsed, y: p.y + p.vy * elapsed, damage: 0, expiresAt: Infinity }));

    // The server does not announce every shot; new and vanished shells say the same thing.
    const drawn = new Map<number, { x: number; y: number }>();
    for (const shell of this.world.projectiles) {
      drawn.set(shell.id, { x: shell.x, y: shell.y });
      if (!this.drawnShells.has(shell.id)) this.emit({ type: 'fired', ownerId: shell.ownerId, x: shell.x, y: shell.y });
    }
    for (const [id, at] of this.drawnShells) if (!drawn.has(id)) this.emit({ type: 'wall', x: at.x, y: at.y });
    this.drawnShells = drawn;
  }

  private buildHud(): HudState {
    const latest = this.history[this.history.length - 1]?.snapshot;
    const remote = latest?.players.find((p) => p.id === this.localId);
    const table = this.results ?? standings(this.world);
    const { feed, callouts } = this.announcer.current(performance.now());
    return {
      phase: this.phase,
      countdown: this.countdown,
      secondsLeft: latest?.secondsLeft ?? 0,
      standings: table,
      me: remote && latest ? meHud(remote, latest.time, table, this.announcer.killedBy) : null,
      feed,
      callouts,
    };
  }

  private publishHud(): void {
    this.sinceHudMs = 0;
    this.hud = this.buildHud();
    for (const listener of this.hudListeners) listener();
  }

  private emit(event: SimEvent): void {
    for (const listener of this.eventListeners) listener(event);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.hudListeners.add(listener);
    return () => this.hudListeners.delete(listener);
  };

  getHud = (): HudState => this.hud;

  onEvent(listener: (event: SimEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }
}

/** The signed angle from `from` to `to`, going the short way round. */
export function shortestTurn(from: number, to: number): number {
  const turn = to - from;
  return Math.atan2(Math.sin(turn), Math.cos(turn));
}
