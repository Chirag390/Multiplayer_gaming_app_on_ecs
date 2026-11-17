import { GAME } from './constants';
import type { ArenaMap, PickupKind, Point, Rect } from './map';

/**
 * The game simulation. Pure TypeScript: no DOM, no sockets, no timers.
 *
 * Phase 2: the browser runs it locally for practice matches against bots.
 * Phase 4: the game server runs the same code as the authority, and the
 *          browser keeps using movePlayer() for client-side prediction.
 *
 * Time is passed in, never read from a clock, so every run is repeatable
 * and the whole thing can be unit tested.
 */

export interface InputFrame {
  /** Increases by one per frame sent; lets the client reconcile predictions. */
  seq: number;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  /** Aim angle in radians, 0 = right, positive = clockwise on screen. */
  aim: number;
  fire: boolean;
}

export const IDLE_INPUT: InputFrame = {
  seq: 0,
  up: false,
  down: false,
  left: false,
  right: false,
  aim: 0,
  fire: false,
};

export interface PlayerState {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  aim: number;
  hp: number;
  alive: boolean;
  /** World time (ms) when a dead player comes back. */
  respawnAt: number;
  /** World time (ms) until which the player cannot be hit. */
  protectedUntil: number;
  lastFireAt: number;
  lastSeq: number;
  /** Shield points left; damage takes these first. */
  shield: number;
  shieldUntil: number;
  rapidUntil: number;
  spreadUntil: number;
  /** Eliminations since this player was last eliminated. */
  streak: number;
  eliminations: number;
  deaths: number;
  score: number;
  /** World time of the last score change; breaks ties in favour of whoever got there first. */
  scoreReachedAt: number;
}

export interface ProjectileState {
  id: number;
  ownerId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  expiresAt: number;
}

export interface World {
  /** Milliseconds of simulated time since the world was created. */
  time: number;
  tick: number;
  map: ArenaMap;
  players: Map<string, PlayerState>;
  projectiles: ProjectileState[];
  nextProjectileId: number;
  /** World time at which each of the map's pads offers its power-up again (0 = ready from the start). */
  pickupReadyAt: number[];
  rand: () => number;
}

export type SimEvent =
  | { type: 'fired'; ownerId: string; x: number; y: number }
  | { type: 'hit'; targetId: string; byId: string; hp: number; shield: number; x: number; y: number }
  | { type: 'eliminated'; victimId: string; killerId: string; streak: number; x: number; y: number }
  | { type: 'pickup'; id: string; kind: PickupKind; pad: number; x: number; y: number }
  | { type: 'respawned'; id: string; x: number; y: number }
  | { type: 'wall'; x: number; y: number };

export interface Standing {
  id: string;
  name: string;
  color: string;
  eliminations: number;
  deaths: number;
  score: number;
  placement: number;
}

/** Small seeded random generator so matches and tests are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createWorld(map: ArenaMap, seed: number = Date.now()): World {
  return {
    time: 0,
    tick: 0,
    map,
    players: new Map(),
    projectiles: [],
    nextProjectileId: 1,
    pickupReadyAt: map.pads.map(() => 0),
    rand: mulberry32(seed),
  };
}

export function addPlayer(world: World, info: { id: string; name: string; color: string }): PlayerState {
  const spawn = pickSpawn(world, info.id);
  const player: PlayerState = {
    id: info.id,
    name: info.name,
    color: info.color,
    x: spawn.x,
    y: spawn.y,
    aim: 0,
    hp: GAME.PLAYER_MAX_HP,
    alive: true,
    respawnAt: 0,
    protectedUntil: world.time + GAME.SPAWN_PROTECTION_MS,
    lastFireAt: -Infinity,
    lastSeq: 0,
    shield: 0,
    shieldUntil: 0,
    rapidUntil: 0,
    spreadUntil: 0,
    streak: 0,
    eliminations: 0,
    deaths: 0,
    score: 0,
    scoreReachedAt: 0,
  };
  world.players.set(player.id, player);
  return player;
}

export function removePlayer(world: World, id: string): void {
  world.players.delete(id);
  world.projectiles = world.projectiles.filter((p) => p.ownerId !== id);
}

/** The spawn point farthest from every living opponent. Taken spots are avoided when the arena is empty. */
export function pickSpawn(world: World, forId: string): Point {
  const others = [...world.players.values()].filter((p) => p.id !== forId && p.alive);
  let best: Point[] = [];
  let bestDistance = -1;
  for (const spawn of world.map.spawns) {
    let nearest = Infinity;
    for (const other of others) {
      nearest = Math.min(nearest, Math.hypot(other.x - spawn.x, other.y - spawn.y));
    }
    if (nearest > bestDistance + 1e-6) {
      bestDistance = nearest;
      best = [spawn];
    } else if (Math.abs(nearest - bestDistance) <= 1e-6) {
      best.push(spawn);
    }
  }
  return best[Math.floor(world.rand() * best.length)] ?? world.map.spawns[0]!;
}

/**
 * Moves one player for one step. Exported on its own because the browser calls
 * it directly to predict the local player's movement between server updates.
 */
export function movePlayer(
  player: Pick<PlayerState, 'x' | 'y'>,
  input: Pick<InputFrame, 'up' | 'down' | 'left' | 'right'>,
  dtSeconds: number,
  map: ArenaMap,
): void {
  const dx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const dy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
  if (dx !== 0 || dy !== 0) {
    // Normalise so moving diagonally is not faster than moving straight.
    const length = Math.hypot(dx, dy);
    player.x += (dx / length) * GAME.PLAYER_SPEED * dtSeconds;
    player.y += (dy / length) * GAME.PLAYER_SPEED * dtSeconds;
  }

  const r = GAME.PLAYER_RADIUS;
  // Two passes so a player wedged in a corner between two walls settles correctly.
  for (let pass = 0; pass < 2; pass++) {
    for (const wall of map.walls) pushCircleOutOfRect(player, r, wall);
    player.x = clamp(player.x, r, map.width - r);
    player.y = clamp(player.y, r, map.height - r);
  }
}

function pushCircleOutOfRect(circle: { x: number; y: number }, radius: number, rect: Rect): void {
  const nearestX = clamp(circle.x, rect.x, rect.x + rect.w);
  const nearestY = clamp(circle.y, rect.y, rect.y + rect.h);
  const dx = circle.x - nearestX;
  const dy = circle.y - nearestY;
  const distanceSquared = dx * dx + dy * dy;
  if (distanceSquared >= radius * radius) return;

  if (distanceSquared > 1e-9) {
    const distance = Math.sqrt(distanceSquared);
    circle.x = nearestX + (dx / distance) * radius;
    circle.y = nearestY + (dy / distance) * radius;
    return;
  }

  // Centre is inside the rectangle: leave through the closest side.
  const toLeft = circle.x - rect.x;
  const toRight = rect.x + rect.w - circle.x;
  const toTop = circle.y - rect.y;
  const toBottom = rect.y + rect.h - circle.y;
  const smallest = Math.min(toLeft, toRight, toTop, toBottom);
  if (smallest === toLeft) circle.x = rect.x - radius;
  else if (smallest === toRight) circle.x = rect.x + rect.w + radius;
  else if (smallest === toTop) circle.y = rect.y - radius;
  else circle.y = rect.y + rect.h + radius;
}

/**
 * Where along the segment (0..1) it first touches the rectangle grown by `pad`,
 * or null if it misses. Testing the whole path, not just the end point, is what
 * stops a fast projectile from skipping through a thin wall between two ticks.
 */
export function segmentRectHit(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rect: Rect,
  pad = 0,
): number | null {
  let tMin = 0;
  let tMax = 1;
  const axes: [number, number, number, number][] = [
    [x0, x1 - x0, rect.x - pad, rect.x + rect.w + pad],
    [y0, y1 - y0, rect.y - pad, rect.y + rect.h + pad],
  ];
  for (const [origin, delta, min, max] of axes) {
    if (Math.abs(delta) < 1e-9) {
      if (origin < min || origin > max) return null;
    } else {
      let t1 = (min - origin) / delta;
      let t2 = (max - origin) / delta;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    }
  }
  return tMin;
}

/** Where along the segment (0..1) it first touches the circle, or null if it misses. */
export function segmentCircleHit(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  radius: number,
): number | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const fx = x0 - cx;
  const fy = y0 - cy;
  const c = fx * fx + fy * fy - radius * radius;
  if (c <= 0) return 0; // already inside
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return null;
  const b = 2 * (fx * dx + fy * dy);
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;
  const t = (-b - Math.sqrt(discriminant)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

/** True when nothing solid lies between the two points. Used by bots to decide whether to shoot. */
export function hasLineOfSight(map: ArenaMap, x0: number, y0: number, x1: number, y1: number): boolean {
  for (const wall of map.walls) {
    if (segmentRectHit(x0, y0, x1, y1, wall, GAME.PROJECTILE_RADIUS) !== null) return false;
  }
  return true;
}

/**
 * Advances the world by one step and returns what happened during it.
 * `inputs` holds the latest input per player id; a missing entry means "no keys down".
 */
export function stepWorld(world: World, inputs: Record<string, InputFrame | undefined>, dtMs: number): SimEvent[] {
  const events: SimEvent[] = [];
  const dt = dtMs / 1000;
  world.time += dtMs;
  world.tick += 1;

  for (const player of world.players.values()) {
    if (!player.alive) {
      if (world.time >= player.respawnAt) {
        const spawn = pickSpawn(world, player.id);
        player.x = spawn.x;
        player.y = spawn.y;
        player.hp = GAME.PLAYER_MAX_HP;
        player.alive = true;
        player.protectedUntil = world.time + GAME.SPAWN_PROTECTION_MS;
        events.push({ type: 'respawned', id: player.id, x: player.x, y: player.y });
      }
      continue;
    }

    const input = inputs[player.id] ?? IDLE_INPUT;
    if (Number.isFinite(input.aim)) player.aim = input.aim;
    player.lastSeq = input.seq;
    movePlayer(player, input, dt, world.map);

    collectPickups(world, player, events);
    if (player.shield > 0 && world.time >= player.shieldUntil) player.shield = 0;

    // Fire rate is enforced here, against simulated time. What the client's clock says is irrelevant.
    const cooldown = player.rapidUntil > world.time ? GAME.RAPID_FIRE_COOLDOWN_MS : GAME.FIRE_COOLDOWN_MS;
    if (input.fire && world.time - player.lastFireAt >= cooldown) {
      player.lastFireAt = world.time;
      player.protectedUntil = 0; // shooting ends spawn protection
      const angles =
        player.spreadUntil > world.time
          ? [player.aim - GAME.SPREAD_ANGLE, player.aim, player.aim + GAME.SPREAD_ANGLE]
          : [player.aim];
      const muzzle = GAME.PLAYER_RADIUS + GAME.PROJECTILE_RADIUS + 1;
      for (const angle of angles) {
        world.projectiles.push({
          id: world.nextProjectileId++,
          ownerId: player.id,
          x: player.x + Math.cos(angle) * muzzle,
          y: player.y + Math.sin(angle) * muzzle,
          vx: Math.cos(angle) * GAME.PROJECTILE_SPEED,
          vy: Math.sin(angle) * GAME.PROJECTILE_SPEED,
          damage: GAME.PROJECTILE_DAMAGE,
          expiresAt: world.time + GAME.PROJECTILE_LIFETIME_MS,
        });
      }
      events.push({
        type: 'fired',
        ownerId: player.id,
        x: player.x + Math.cos(player.aim) * muzzle,
        y: player.y + Math.sin(player.aim) * muzzle,
      });
    }
  }

  const survivors: ProjectileState[] = [];
  for (const projectile of world.projectiles) {
    const nextX = projectile.x + projectile.vx * dt;
    const nextY = projectile.y + projectile.vy * dt;

    let wallT: number | null = null;
    for (const wall of world.map.walls) {
      const t = segmentRectHit(projectile.x, projectile.y, nextX, nextY, wall, GAME.PROJECTILE_RADIUS);
      if (t !== null && (wallT === null || t < wallT)) wallT = t;
    }

    let target: PlayerState | null = null;
    let targetT = Infinity;
    for (const player of world.players.values()) {
      if (!player.alive || player.id === projectile.ownerId || player.protectedUntil > world.time) continue;
      const t = segmentCircleHit(
        projectile.x,
        projectile.y,
        nextX,
        nextY,
        player.x,
        player.y,
        GAME.PLAYER_RADIUS + GAME.PROJECTILE_RADIUS,
      );
      if (t !== null && t < targetT) {
        targetT = t;
        target = player;
      }
    }

    if (target && (wallT === null || targetT <= wallT)) {
      applyHit(world, target, projectile, events);
      continue;
    }
    if (wallT !== null) {
      events.push({
        type: 'wall',
        x: projectile.x + (nextX - projectile.x) * wallT,
        y: projectile.y + (nextY - projectile.y) * wallT,
      });
      continue;
    }

    const outOfBounds = nextX < 0 || nextY < 0 || nextX > world.map.width || nextY > world.map.height;
    if (outOfBounds || world.time >= projectile.expiresAt) continue;

    projectile.x = nextX;
    projectile.y = nextY;
    survivors.push(projectile);
  }
  world.projectiles = survivors;

  return events;
}

function applyHit(world: World, target: PlayerState, projectile: ProjectileState, events: SimEvent[]): void {
  let damage = projectile.damage;
  if (target.shield > 0) {
    const absorbed = Math.min(target.shield, damage);
    target.shield -= absorbed;
    damage -= absorbed;
  }
  target.hp = Math.max(0, target.hp - damage);
  events.push({
    type: 'hit',
    targetId: target.id,
    byId: projectile.ownerId,
    hp: target.hp,
    shield: target.shield,
    x: target.x,
    y: target.y,
  });
  if (target.hp > 0) return;

  target.alive = false;
  target.deaths += 1;
  target.respawnAt = world.time + GAME.RESPAWN_DELAY_MS;
  target.streak = 0;
  target.shield = 0;
  target.shieldUntil = 0;
  target.rapidUntil = 0;
  target.spreadUntil = 0;

  // The shooter may have left the room while the projectile was in flight.
  const killer = world.players.get(projectile.ownerId);
  if (killer) {
    killer.eliminations += 1;
    killer.streak += 1;
    killer.score += GAME.SCORE_PER_ELIMINATION;
    killer.scoreReachedAt = world.time;
  }
  events.push({
    type: 'eliminated',
    victimId: target.id,
    killerId: projectile.ownerId,
    streak: killer?.streak ?? 0,
    x: target.x,
    y: target.y,
  });
}

/** A living player who drives over a ready pad takes its power-up. Repair is left for someone who needs it. */
function collectPickups(world: World, player: PlayerState, events: SimEvent[]): void {
  const reach = GAME.PLAYER_RADIUS + GAME.PICKUP_RADIUS;
  world.map.pads.forEach((pad, index) => {
    if (world.pickupReadyAt[index]! > world.time) return;
    if (Math.hypot(pad.x - player.x, pad.y - player.y) > reach) return;
    if (pad.kind === 'repair' && player.hp >= GAME.PLAYER_MAX_HP) return;

    if (pad.kind === 'repair') player.hp = Math.min(GAME.PLAYER_MAX_HP, player.hp + GAME.REPAIR_AMOUNT);
    else if (pad.kind === 'rapid') player.rapidUntil = world.time + GAME.POWERUP_DURATION_MS;
    else if (pad.kind === 'spread') player.spreadUntil = world.time + GAME.POWERUP_DURATION_MS;
    else {
      player.shield = GAME.SHIELD_POINTS;
      player.shieldUntil = world.time + GAME.SHIELD_DURATION_MS;
    }
    world.pickupReadyAt[index] = world.time + GAME.PICKUP_RESPAWN_MS[pad.kind];
    events.push({ type: 'pickup', id: player.id, kind: pad.kind, pad: index, x: pad.x, y: pad.y });
  });
}

/** Ranking: highest score, then fewest deaths, then whoever reached their score first. */
export function standings(world: World): Standing[] {
  const sorted = [...world.players.values()].sort(
    (a, b) => b.score - a.score || a.deaths - b.deaths || a.scoreReachedAt - b.scoreReachedAt,
  );
  return sorted.map((p, index) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    eliminations: p.eliminations,
    deaths: p.deaths,
    score: p.score,
    placement: index + 1,
  }));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
