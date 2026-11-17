import {
  addPlayer,
  ARENA_MAP,
  createWorld,
  IDLE_INPUT,
  standings,
  stepWorld,
  TICK_MS,
  type InputFrame,
  type PlayerState,
  type RoomPlayer,
  type SimEvent,
  type World,
} from '@neon-arena/shared';
import { BotBrain, type BotSkill } from './bots';
import type { BattleDriver } from './drivers';
import { Announcer, meHud, type HudState, type MatchPhase } from './hud';

export interface LocalMatchOptions {
  players: RoomPlayer[];
  /** The human player's id, or null to watch bots play (the landing page). */
  localId: string | null;
  durationSeconds: number;
  countdownSeconds: number;
  skill?: BotSkill;
  seed?: number;
}

const HUD_INTERVAL_MS = 100;

/**
 * Runs one match entirely in the browser: the shared simulation, the bots, the
 * countdown and the match clock. Practice mode and the landing page use it; an
 * online match uses NetMatch instead, which has the same surface.
 */
export class LocalMatch implements BattleDriver {
  readonly world: World;
  readonly localId: string | null;
  /** Player positions one tick ago, so the renderer can draw smoothly between ticks. */
  readonly previous = new Map<string, { x: number; y: number }>();
  /** How far the renderer is between the previous tick (0) and the current one (1). */
  alpha = 1;

  private phase: MatchPhase;
  private countdownLeftMs: number;
  private matchLeftMs: number;
  private accumulator = 0;
  private sinceHudMs = HUD_INTERVAL_MS;
  private seq = 0;
  private localInput: InputFrame = IDLE_INPUT;
  private readonly announcer: Announcer;
  private readonly bots = new Map<string, BotBrain>();
  private readonly hudListeners = new Set<() => void>();
  private readonly eventListeners = new Set<(event: SimEvent) => void>();
  private hud: HudState;

  constructor(options: LocalMatchOptions) {
    this.world = createWorld(ARENA_MAP, options.seed);
    this.localId = options.localId;
    this.announcer = new Announcer(options.localId);
    this.countdownLeftMs = options.countdownSeconds * 1000;
    this.matchLeftMs = options.durationSeconds * 1000;
    this.phase = this.countdownLeftMs > 0 ? 'countdown' : 'playing';

    for (const player of options.players) {
      addPlayer(this.world, { id: player.id, name: player.name, color: player.color });
      if (player.id !== options.localId) {
        this.bots.set(player.id, new BotBrain(player.id, this.world.rand, options.skill ?? 'normal'));
      }
    }
    this.hud = this.buildHud();
  }

  get localPlayer(): PlayerState | null {
    return this.localId ? (this.world.players.get(this.localId) ?? null) : null;
  }

  /** Called by the renderer every frame with the current keys and aim. */
  setLocalInput(input: Omit<InputFrame, 'seq'>): void {
    this.localInput = { ...input, seq: ++this.seq };
  }

  /** Called by the renderer every frame with the real time elapsed since the last frame. */
  update(deltaMs: number): void {
    if (this.phase === 'ended') return;
    // A background tab can report a huge gap. Cap it so the match does not fast-forward on return.
    const delta = Math.min(deltaMs, 250);

    if (this.phase === 'countdown') {
      this.countdownLeftMs -= delta;
      if (this.countdownLeftMs <= 0) {
        this.phase = 'playing';
        this.sinceHudMs = HUD_INTERVAL_MS;
      }
    } else {
      // Fixed timestep: the simulation always advances in equal TICK_MS steps,
      // however fast or slow the screen is drawing. Same results on every machine.
      this.accumulator += delta;
      while (this.accumulator >= TICK_MS && this.phase === 'playing') {
        this.tick();
        this.accumulator -= TICK_MS;
      }
      this.alpha = this.phase === 'playing' ? this.accumulator / TICK_MS : 1;
    }

    this.sinceHudMs += delta;
    if (this.sinceHudMs >= HUD_INTERVAL_MS) this.publishHud();
  }

  private tick(): void {
    for (const player of this.world.players.values()) {
      const last = this.previous.get(player.id);
      if (last) {
        last.x = player.x;
        last.y = player.y;
      } else {
        this.previous.set(player.id, { x: player.x, y: player.y });
      }
    }

    const inputs: Record<string, InputFrame> = {};
    if (this.localId) inputs[this.localId] = this.localInput;
    for (const [id, bot] of this.bots) inputs[id] = bot.think(this.world);

    const events = stepWorld(this.world, inputs, TICK_MS);
    for (const event of events) {
      this.announce(event);
      for (const listener of this.eventListeners) listener(event);
    }

    this.matchLeftMs -= TICK_MS;
    if (this.matchLeftMs <= 0) {
      this.matchLeftMs = 0;
      this.phase = 'ended';
      this.publishHud();
    }
  }

  private announce(event: SimEvent): void {
    const now = this.world.time;
    if (event.type === 'eliminated') {
      const killer = this.world.players.get(event.killerId);
      const victim = this.world.players.get(event.victimId);
      if (killer && victim) this.announcer.eliminated(killer, victim, event.streak, now);
      this.sinceHudMs = HUD_INTERVAL_MS; // show it on the next frame
    } else if (event.type === 'pickup') {
      this.announcer.pickup(event.id, event.kind, now);
      this.sinceHudMs = HUD_INTERVAL_MS;
    } else if (event.type === 'respawned') {
      this.announcer.respawned(event.id);
    }
  }

  private buildHud(): HudState {
    const me = this.localPlayer;
    const table = standings(this.world);
    const { feed, callouts } = this.announcer.current(this.world.time);
    return {
      phase: this.phase,
      countdown: Math.max(0, Math.ceil(this.countdownLeftMs / 1000)),
      secondsLeft: this.matchLeftMs / 1000,
      standings: table,
      me: me ? meHud(me, this.world.time, table, this.announcer.killedBy) : null,
      feed,
      callouts,
    };
  }

  private publishHud(): void {
    this.sinceHudMs = 0;
    this.hud = this.buildHud();
    for (const listener of this.hudListeners) listener();
  }

  /** Shaped for React's useSyncExternalStore: subscribe + a snapshot that is stable between changes. */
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
