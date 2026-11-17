import { GAME, hasLineOfSight, IDLE_INPUT, type InputFrame, type PlayerState, type Point, type World } from '@neon-arena/shared';

/**
 * A practice opponent. It plays through exactly the same InputFrame a human
 * sends (keys, aim, fire), so it is bound by the same speed and fire-rate rules
 * and cannot do anything a player could not.
 *
 * Deliberately beatable: it reacts late, aims with error and only shoots at
 * what it can see. The skill level changes how late and how wide.
 */
export type BotSkill = 'easy' | 'normal' | 'hard';

const SKILLS: Record<BotSkill, { reactionMs: number; aimSpread: number; leads: boolean }> = {
  easy: { reactionMs: 650, aimSpread: 0.3, leads: false },
  normal: { reactionMs: 380, aimSpread: 0.17, leads: false },
  hard: { reactionMs: 220, aimSpread: 0.08, leads: true },
};

const ENGAGE_RANGE = 640;
const TOO_FAR = 380;
const TOO_CLOSE = 190;

export class BotBrain {
  private waypoint: Point | null = null;
  private nextWaypointAt = 0;
  private strafe = 1;
  private nextStrafeAt = 0;
  private aimError = 0;
  private nextAimErrorAt = 0;
  private seenSince: number | null = null;
  private checkpoint: Point = { x: 0, y: 0 };
  private nextStuckCheckAt = 0;
  private lastTarget: { id: string; x: number; y: number } | null = null;
  private readonly skill: (typeof SKILLS)[BotSkill];

  constructor(
    private readonly id: string,
    private readonly rand: () => number,
    skill: BotSkill = 'normal',
  ) {
    this.skill = SKILLS[skill];
  }

  think(world: World): InputFrame {
    const me = world.players.get(this.id);
    if (!me || !me.alive) {
      this.seenSince = null;
      return IDLE_INPUT;
    }
    const now = world.time;

    const target = nearestOpponent(world, me);
    const distance = target ? Math.hypot(target.x - me.x, target.y - me.y) : Infinity;
    const visible = target !== null && hasLineOfSight(world.map, me.x, me.y, target.x, target.y);

    let moveX = 0;
    let moveY = 0;
    let aim: number;
    let fire = false;

    // Badly hurt and a repair pad is ready: break off and go and get it.
    const repair = me.hp <= 50 ? nearestReadyPad(world, me, 'repair') : null;

    if (target && visible && !(repair && distance > TOO_CLOSE)) {
      this.seenSince ??= now;
      if (now >= this.nextAimErrorAt) {
        this.aimError = (this.rand() - 0.5) * 2 * this.skill.aimSpread;
        this.nextAimErrorAt = now + 350;
      }
      if (now >= this.nextStrafeAt) {
        this.strafe = this.rand() < 0.5 ? -1 : 1;
        this.nextStrafeAt = now + 700 + this.rand() * 900;
      }

      const ux = (target.x - me.x) / (distance || 1);
      const uy = (target.y - me.y) / (distance || 1);
      // A good shot aims where the target will be when the shell gets there.
      let aimX = target.x;
      let aimY = target.y;
      if (this.skill.leads && this.lastTarget?.id === target.id) {
        const flight = distance / GAME.PROJECTILE_SPEED;
        aimX += (target.x - this.lastTarget.x) * GAME.TICK_RATE * flight;
        aimY += (target.y - this.lastTarget.y) * GAME.TICK_RATE * flight;
      }
      this.lastTarget = { id: target.id, x: target.x, y: target.y };
      aim = Math.atan2(aimY - me.y, aimX - me.x) + this.aimError;
      fire = now - this.seenSince >= this.skill.reactionMs && distance < ENGAGE_RANGE && target.protectedUntil <= now;

      // Keep a middle distance and circle the target instead of standing still.
      if (distance > TOO_FAR) {
        moveX += ux;
        moveY += uy;
      } else if (distance < TOO_CLOSE) {
        moveX -= ux;
        moveY -= uy;
      }
      moveX += -uy * this.strafe * 0.9;
      moveY += ux * this.strafe * 0.9;
    } else if (repair) {
      this.seenSince = null;
      this.waypoint = { x: repair.x, y: repair.y };
      const length = Math.hypot(repair.x - me.x, repair.y - me.y) || 1;
      moveX = (repair.x - me.x) / length;
      moveY = (repair.y - me.y) / length;
      aim = target && visible ? Math.atan2(target.y - me.y, target.x - me.x) : Math.atan2(moveY, moveX);
      fire = !!target && visible && distance < ENGAGE_RANGE;
    } else {
      this.seenSince = null;
      const reached = this.waypoint && Math.hypot(this.waypoint.x - me.x, this.waypoint.y - me.y) < 40;
      if (!this.waypoint || reached || now >= this.nextWaypointAt) this.pickWaypoint(world, target);
      const wx = this.waypoint!.x - me.x;
      const wy = this.waypoint!.y - me.y;
      const length = Math.hypot(wx, wy) || 1;
      moveX = wx / length;
      moveY = wy / length;
      aim = Math.atan2(moveY, moveX);
    }

    // Walking into a wall: give up on this route and try somewhere else.
    if (now >= this.nextStuckCheckAt) {
      const moved = Math.hypot(me.x - this.checkpoint.x, me.y - this.checkpoint.y);
      if (moved < 14 && (moveX !== 0 || moveY !== 0)) {
        this.pickWaypoint(world, null);
        this.strafe = -this.strafe;
      }
      this.checkpoint = { x: me.x, y: me.y };
      this.nextStuckCheckAt = now + 500;
    }

    return {
      seq: 0,
      up: moveY < -0.35,
      down: moveY > 0.35,
      left: moveX < -0.35,
      right: moveX > 0.35,
      aim,
      fire,
    };
  }

  private pickWaypoint(world: World, hunt: PlayerState | null): void {
    // Sometimes head for the last known opponent, sometimes for a power-up, otherwise roam.
    const roll = this.rand();
    const me = world.players.get(this.id);
    const pad = me ? nearestReadyPad(world, me) : null;
    if (hunt && roll < 0.4) {
      this.waypoint = { x: hunt.x, y: hunt.y };
    } else if (pad && roll < 0.75) {
      this.waypoint = { x: pad.x, y: pad.y };
    } else {
      const spawns = world.map.spawns;
      const spot = spawns[Math.floor(this.rand() * spawns.length)]!;
      this.waypoint = { x: spot.x + (this.rand() - 0.5) * 120, y: spot.y + (this.rand() - 0.5) * 120 };
    }
    this.nextWaypointAt = world.time + 2500 + this.rand() * 2000;
  }
}

function nearestReadyPad(world: World, me: PlayerState, kind?: string): Point | null {
  let best: Point | null = null;
  let bestDistance = Infinity;
  world.map.pads.forEach((pad, index) => {
    if (kind && pad.kind !== kind) return;
    if (pad.kind === 'repair' && me.hp >= GAME.PLAYER_MAX_HP) return;
    if (world.pickupReadyAt[index]! > world.time) return;
    const distance = Math.hypot(pad.x - me.x, pad.y - me.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = pad;
    }
  });
  return best;
}

function nearestOpponent(world: World, me: PlayerState): PlayerState | null {
  let nearest: PlayerState | null = null;
  let best = Infinity;
  for (const other of world.players.values()) {
    if (other.id === me.id || !other.alive) continue;
    const distance = Math.hypot(other.x - me.x, other.y - me.y);
    if (distance < best) {
      best = distance;
      nearest = other;
    }
  }
  return nearest;
}
