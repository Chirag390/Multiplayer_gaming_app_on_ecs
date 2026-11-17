import { describe, expect, it } from 'vitest';
import { GAME, TICK_MS } from './constants';
import { ARENA_MAP, type ArenaMap } from './map';
import {
  addPlayer,
  createWorld,
  IDLE_INPUT,
  movePlayer,
  segmentCircleHit,
  segmentRectHit,
  standings,
  stepWorld,
  type InputFrame,
  type World,
} from './sim';

const OPEN_MAP: ArenaMap = {
  id: 'test-open',
  width: 1000,
  height: 600,
  walls: [],
  spawns: [
    { x: 100, y: 300 },
    { x: 900, y: 300 },
  ],
  pads: [],
};

/** An open map with one pad of each kind in a row, 150 units apart. */
const PAD_MAP: ArenaMap = {
  ...OPEN_MAP,
  id: 'test-pads',
  pads: [
    { x: 200, y: 100, kind: 'repair' },
    { x: 350, y: 100, kind: 'rapid' },
    { x: 500, y: 100, kind: 'shield' },
    { x: 650, y: 100, kind: 'spread' },
  ],
};

function input(partial: Partial<InputFrame>): InputFrame {
  return { ...IDLE_INPUT, ...partial };
}

function run(world: World, inputs: Record<string, InputFrame>, ticks: number) {
  const events = [];
  for (let i = 0; i < ticks; i++) events.push(...stepWorld(world, inputs, TICK_MS));
  return events;
}

/** Two players facing each other on an empty map, spawn protection already expired. */
function duel() {
  const world = createWorld(OPEN_MAP, 1);
  const a = addPlayer(world, { id: 'a', name: 'A', color: '#fff' });
  const b = addPlayer(world, { id: 'b', name: 'B', color: '#000' });
  a.x = 100;
  a.y = 300;
  b.x = 400;
  b.y = 300;
  a.protectedUntil = 0;
  b.protectedUntil = 0;
  return { world, a, b };
}

describe('movement', () => {
  it('moves at PLAYER_SPEED in a straight line', () => {
    const p = { x: 500, y: 300 };
    movePlayer(p, { up: false, down: false, left: false, right: true }, 1, OPEN_MAP);
    expect(p.x).toBeCloseTo(500 + GAME.PLAYER_SPEED);
    expect(p.y).toBe(300);
  });

  it('is not faster on a diagonal', () => {
    const p = { x: 500, y: 300 };
    movePlayer(p, { up: false, down: true, left: false, right: true }, 0.5, OPEN_MAP);
    const travelled = Math.hypot(p.x - 500, p.y - 300);
    expect(travelled).toBeCloseTo(GAME.PLAYER_SPEED * 0.5);
  });

  it('stays inside the arena', () => {
    const p = { x: 30, y: 30 };
    movePlayer(p, { up: true, down: false, left: true, right: false }, 5, OPEN_MAP);
    expect(p.x).toBe(GAME.PLAYER_RADIUS);
    expect(p.y).toBe(GAME.PLAYER_RADIUS);
  });

  it('cannot walk through a wall', () => {
    const wall = ARENA_MAP.walls[0]!; // the top of the centre bunker
    const p = { x: wall.x - 60, y: wall.y + wall.h / 2 };
    for (let i = 0; i < 60; i++) {
      movePlayer(p, { up: false, down: false, left: false, right: true }, TICK_MS / 1000, ARENA_MAP);
    }
    expect(p.x).toBeCloseTo(wall.x - GAME.PLAYER_RADIUS);
  });

  it('keeps every spawn point clear of walls', () => {
    for (const spawn of ARENA_MAP.spawns) {
      const p = { ...spawn };
      movePlayer(p, IDLE_INPUT, 0, ARENA_MAP);
      expect(p).toEqual(spawn);
    }
  });

  it('keeps every pickup pad reachable', () => {
    for (const pad of ARENA_MAP.pads) {
      const p = { x: pad.x, y: pad.y };
      movePlayer(p, IDLE_INPUT, 0, ARENA_MAP);
      expect(p).toEqual({ x: pad.x, y: pad.y });
    }
  });
});

describe('geometry', () => {
  it('finds where a segment enters a rectangle', () => {
    const t = segmentRectHit(0, 5, 20, 5, { x: 10, y: 0, w: 4, h: 10 });
    expect(t).toBeCloseTo(0.5);
  });

  it('reports a miss', () => {
    expect(segmentRectHit(0, 50, 20, 50, { x: 10, y: 0, w: 4, h: 10 })).toBeNull();
    expect(segmentCircleHit(0, 0, 10, 0, 5, 20, 3)).toBeNull();
  });

  it('finds where a segment enters a circle', () => {
    const t = segmentCircleHit(0, 0, 20, 0, 10, 0, 2);
    expect(t).toBeCloseTo(0.4);
  });
});

describe('shooting', () => {
  it('enforces the fire cooldown no matter how often fire is sent', () => {
    const { world } = duel();
    const events = run(world, { a: input({ fire: true, aim: Math.PI / 2 }) }, GAME.TICK_RATE); // 1 second
    const shots = events.filter((e) => e.type === 'fired').length;
    expect(shots).toBe(1000 / GAME.FIRE_COOLDOWN_MS);
  });

  it('damages the target and removes the projectile', () => {
    const { world, b } = duel();
    stepWorld(world, { a: input({ fire: true, aim: 0 }) }, TICK_MS);
    const events = run(world, {}, GAME.TICK_RATE);
    expect(events.some((e) => e.type === 'hit' && e.targetId === 'b')).toBe(true);
    expect(b.hp).toBe(GAME.PLAYER_MAX_HP - GAME.PROJECTILE_DAMAGE);
    expect(world.projectiles).toHaveLength(0);
  });

  it('eliminates at zero HP, scores the kill and respawns the victim', () => {
    const { world, a, b } = duel();
    const shotsToKill = GAME.PLAYER_MAX_HP / GAME.PROJECTILE_DAMAGE;
    const events = run(world, { a: input({ fire: true, aim: 0 }) }, GAME.TICK_RATE * 2);
    expect(events.filter((e) => e.type === 'hit').length).toBeGreaterThanOrEqual(shotsToKill);
    expect(events.some((e) => e.type === 'eliminated' && e.victimId === 'b' && e.killerId === 'a')).toBe(true);
    expect(a.eliminations).toBe(1);
    expect(a.score).toBe(GAME.SCORE_PER_ELIMINATION);
    expect(b.deaths).toBe(1);

    const later = run(world, {}, Math.ceil((GAME.RESPAWN_DELAY_MS / 1000) * GAME.TICK_RATE) + 1);
    expect(later.some((e) => e.type === 'respawned' && e.id === 'b')).toBe(true);
    expect(b.alive).toBe(true);
    expect(b.hp).toBe(GAME.PLAYER_MAX_HP);
  });

  it('does not hit a spawn-protected player', () => {
    const { world, b } = duel();
    b.protectedUntil = Infinity;
    run(world, { a: input({ fire: true, aim: 0 }) }, GAME.TICK_RATE);
    expect(b.hp).toBe(GAME.PLAYER_MAX_HP);
  });

  it('stops projectiles at walls', () => {
    const world = createWorld(ARENA_MAP, 1);
    const core = ARENA_MAP.walls[0]!;
    const a = addPlayer(world, { id: 'a', name: 'A', color: '#fff' });
    const b = addPlayer(world, { id: 'b', name: 'B', color: '#000' });
    a.x = core.x - 100;
    a.y = core.y + core.h / 2;
    b.x = core.x + core.w + 100;
    b.y = a.y;
    a.protectedUntil = 0;
    b.protectedUntil = 0;
    const events = run(world, { a: input({ fire: true, aim: 0 }) }, GAME.TICK_RATE);
    expect(events.some((e) => e.type === 'wall')).toBe(true);
    expect(b.hp).toBe(GAME.PLAYER_MAX_HP);
  });

  it('does not let a fast projectile tunnel through a player', () => {
    const { world, b } = duel();
    b.x = 100 + GAME.PLAYER_RADIUS * 2 + 30;
    stepWorld(world, { a: input({ fire: true, aim: 0 }) }, TICK_MS);
    // One oversized step: the projectile's end point lands far beyond the target.
    stepWorld(world, {}, 200);
    expect(b.hp).toBe(GAME.PLAYER_MAX_HP - GAME.PROJECTILE_DAMAGE);
  });
});

describe('power-ups', () => {
  function onPads() {
    const world = createWorld(PAD_MAP, 1);
    const p = addPlayer(world, { id: 'p', name: 'P', color: '#fff' });
    p.protectedUntil = 0;
    return { world, p };
  }
  const park = (p: { x: number; y: number }, pad: { x: number; y: number }) => {
    p.x = pad.x;
    p.y = pad.y;
  };

  it('leaves repair for a damaged player, then heals and empties the pad', () => {
    const { world, p } = onPads();
    park(p, PAD_MAP.pads[0]!);
    expect(stepWorld(world, {}, TICK_MS).some((e) => e.type === 'pickup')).toBe(false);

    p.hp = 30;
    const events = stepWorld(world, {}, TICK_MS);
    expect(events).toContainEqual(expect.objectContaining({ type: 'pickup', id: 'p', kind: 'repair', pad: 0 }));
    expect(p.hp).toBe(30 + GAME.REPAIR_AMOUNT);
    expect(world.pickupReadyAt[0]).toBeGreaterThan(world.time);

    p.hp = 30;
    stepWorld(world, {}, TICK_MS);
    expect(p.hp).toBe(30); // the pad is empty until it respawns
    run(world, {}, Math.ceil((GAME.PICKUP_RESPAWN_MS.repair / 1000) * GAME.TICK_RATE) + 1);
    expect(p.hp).toBe(30 + GAME.REPAIR_AMOUNT);
  });

  it('rapid fire shortens the cooldown for a while', () => {
    const { world, p } = onPads();
    park(p, PAD_MAP.pads[1]!);
    stepWorld(world, {}, TICK_MS);
    p.y = 500; // off the pad
    const shots = run(world, { p: input({ fire: true, aim: Math.PI / 2 }) }, GAME.TICK_RATE).filter((e) => e.type === 'fired');
    expect(shots.length).toBeGreaterThan(1000 / GAME.FIRE_COOLDOWN_MS + 2);

    run(world, {}, Math.ceil((GAME.POWERUP_DURATION_MS / 1000) * GAME.TICK_RATE));
    const after = run(world, { p: input({ fire: true, aim: Math.PI / 2 }) }, GAME.TICK_RATE).filter((e) => e.type === 'fired');
    expect(after.length).toBe(1000 / GAME.FIRE_COOLDOWN_MS);
  });

  it('a shield takes damage before health', () => {
    const { world, a, b } = duel();
    b.shield = GAME.SHIELD_POINTS;
    b.shieldUntil = Infinity;
    stepWorld(world, { a: input({ fire: true, aim: 0 }) }, TICK_MS);
    const hits = run(world, {}, GAME.TICK_RATE).filter((e) => e.type === 'hit');
    expect(hits).toHaveLength(1);
    expect(b.hp).toBe(GAME.PLAYER_MAX_HP);
    expect(b.shield).toBe(GAME.SHIELD_POINTS - GAME.PROJECTILE_DAMAGE);
    expect(a.hp).toBe(GAME.PLAYER_MAX_HP);
  });

  it('a shield runs out after its duration', () => {
    const { world, p } = onPads();
    park(p, PAD_MAP.pads[2]!);
    stepWorld(world, {}, TICK_MS);
    expect(p.shield).toBe(GAME.SHIELD_POINTS);
    p.y = 500;
    run(world, {}, Math.ceil((GAME.SHIELD_DURATION_MS / 1000) * GAME.TICK_RATE) + 1);
    expect(p.shield).toBe(0);
  });

  it('spread fires three shells per shot', () => {
    const { world, p } = onPads();
    park(p, PAD_MAP.pads[3]!);
    stepWorld(world, {}, TICK_MS);
    p.y = 500;
    stepWorld(world, { p: input({ fire: true, aim: 0 }) }, TICK_MS);
    expect(world.projectiles).toHaveLength(3);
  });

  it('loses every power-up when eliminated, and counts the killer\'s streak', () => {
    const { world, a, b } = duel();
    b.rapidUntil = Infinity;
    b.spreadUntil = Infinity;
    const events = run(world, { a: input({ fire: true, aim: 0 }) }, GAME.TICK_RATE * 2);
    const kill = events.find((e) => e.type === 'eliminated');
    expect(kill).toMatchObject({ victimId: 'b', killerId: 'a', streak: 1 });
    expect(a.streak).toBe(1);
    expect(b.streak).toBe(0);
    expect(b.rapidUntil).toBe(0);
    expect(b.spreadUntil).toBe(0);
  });
});

describe('standings', () => {
  it('ranks by score, then fewer deaths', () => {
    const { world, a, b } = duel();
    const c = addPlayer(world, { id: 'c', name: 'C', color: '#888' });
    a.score = 200;
    b.score = 200;
    b.deaths = 1;
    c.score = 300;
    expect(standings(world).map((s) => s.id)).toEqual(['c', 'a', 'b']);
    expect(standings(world)[0]!.placement).toBe(1);
  });
});
