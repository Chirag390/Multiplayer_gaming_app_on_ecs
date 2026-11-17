import { GAME } from './constants';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Power-ups. Each pad always offers the same kind, so players learn the map:
 *   repair  restores health (only taken when damaged)
 *   rapid   fires about twice as fast for a few seconds
 *   shield  absorbs the next hits until it is used up or runs out
 *   spread  every shot fires three shells in a fan
 */
export type PickupKind = 'repair' | 'rapid' | 'shield' | 'spread';

export const PICKUP_KINDS: readonly PickupKind[] = ['repair', 'rapid', 'shield', 'spread'];

export interface PickupPad extends Point {
  kind: PickupKind;
}

export interface ArenaMap {
  id: string;
  width: number;
  height: number;
  walls: Rect[];
  spawns: Point[];
  pads: PickupPad[];
}

/**
 * "Foundry": mirrored left-right and top-bottom so no spawn has an edge.
 * Walls are axis-aligned rectangles (x, y = top-left corner).
 *
 * The centre bunker guards the spread-shot pad, the most valuable one, with
 * four openings so it can be rushed from any side. Repair pads sit in the
 * side lanes, shield and rapid fire on the long axis.
 */
export const ARENA_MAP: ArenaMap = {
  id: 'foundry-01',
  width: GAME.ARENA_WIDTH,
  height: GAME.ARENA_HEIGHT,
  walls: [
    // centre bunker
    { x: 750, y: 350, w: 100, h: 24 },
    { x: 750, y: 526, w: 100, h: 24 },
    { x: 670, y: 410, w: 24, h: 80 },
    { x: 906, y: 410, w: 24, h: 80 },
    // long lane walls with a gap on the centre line
    { x: 540, y: 200, w: 190, h: 26 },
    { x: 870, y: 200, w: 190, h: 26 },
    { x: 540, y: 674, w: 190, h: 26 },
    { x: 870, y: 674, w: 190, h: 26 },
    // side pillars
    { x: 470, y: 380, w: 28, h: 140 },
    { x: 1102, y: 380, w: 28, h: 140 },
    // corner blocks
    { x: 230, y: 200, w: 70, h: 70 },
    { x: 1300, y: 200, w: 70, h: 70 },
    { x: 230, y: 630, w: 70, h: 70 },
    { x: 1300, y: 630, w: 70, h: 70 },
  ],
  spawns: [
    { x: 110, y: 110 },
    { x: 1490, y: 790 },
    { x: 1490, y: 110 },
    { x: 110, y: 790 },
    { x: 800, y: 80 },
    { x: 800, y: 820 },
    { x: 90, y: 450 },
    { x: 1510, y: 450 },
  ],
  pads: [
    { x: 800, y: 450, kind: 'spread' },
    { x: 590, y: 450, kind: 'repair' },
    { x: 1010, y: 450, kind: 'repair' },
    { x: 800, y: 290, kind: 'shield' },
    { x: 800, y: 610, kind: 'rapid' },
  ],
};
