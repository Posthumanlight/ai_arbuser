import { describe, expect, it } from 'vitest';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import type { ArenaMapDef } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';
import { findPath } from './astar';
import { hasLineOfSight } from './lineOfSight';
import { NavGrid } from './navGrid';

const length = (from: Vec2, pts: readonly Vec2[]): number => {
  let d = 0;
  let prev = from;
  for (const p of pts) {
    d += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  return d;
};

// 20×20 room with a wall at x∈[9.5,10.5] from y=0 to y=15; gap above.
const WALL_ROOM: ArenaMapDef = {
  cellSize: 0.5,
  navClearance: 0,
  zones: [{ id: 'arena', shape: { kind: 'rect', x: 0, y: 0, w: 20, h: 20 }, spawnPoints: [{ x: 2, y: 2 }] }],
  blocked: [{ x: 9.5, y: 0, w: 1, h: 15 }],
  obstacles: [],
};

describe('findPath', () => {
  const arena = new NavGrid(OPEN_ARENA_MAP);

  it('open-field path is a single waypoint at the goal', () => {
    const path = findPath(arena, { x: -5, y: -5 }, { x: 6, y: 4 });
    expect(path).toEqual([{ x: 6, y: 4 }]);
  });

  it('path around a wall is near the any-angle optimum and every segment has line of sight', () => {
    const grid = new NavGrid(WALL_ROOM);
    const from = { x: 2, y: 2 };
    const to = { x: 18, y: 2 };
    const path = findPath(grid, from, to);
    expect(path).not.toBeNull();
    const optimal = 2 * Math.hypot(7.5, 13) + 1; // over the wall's top corners
    const len = length(from, path!);
    expect(len).toBeGreaterThanOrEqual(optimal - 1e-6);
    expect(len).toBeLessThanOrEqual(optimal * 1.05);
    let prev = from;
    for (const p of path!) {
      expect(hasLineOfSight(grid, prev, p, 0)).toBe(true);
      prev = p;
    }
    expect(path!.at(-1)).toEqual(to);
  });

  it('no corner cutting between two diagonal blocked cells', () => {
    const grid = new NavGrid({
      cellSize: 1,
      navClearance: 0,
      obstacles: [],
      zones: [{ id: 'arena', shape: { kind: 'rect', x: 0, y: 0, w: 3, h: 3 }, spawnPoints: [] }],
      blocked: [
        { x: 1, y: 0, w: 1, h: 1 },
        { x: 0, y: 1, w: 1, h: 1 },
      ],
    });
    expect(findPath(grid, { x: 0.5, y: 0.5 }, { x: 1.5, y: 1.5 })).toBeNull();
  });

  it('goal outside the arena returns a path ending at the nearest walkable point inside', () => {
    const path = findPath(arena, { x: 0, y: 0 }, { x: 25, y: 0.1 });
    expect(path).not.toBeNull();
    const end = path!.at(-1)!;
    expect(Math.hypot(end.x, end.y)).toBeLessThan(18);
    expect(end.x).toBeGreaterThan(17);
  });

  it('path between arena and duel zones is null', () => {
    expect(findPath(arena, { x: 0, y: 0 }, { x: 38, y: 0 })).toBeNull();
  });

  it('repeated queries on one grid give the same results as on a fresh grid (scratch reuse is clean)', () => {
    const shared = new NavGrid(WALL_ROOM);
    const queries: [Vec2, Vec2][] = [
      [{ x: 2, y: 2 }, { x: 18, y: 2 }],
      [{ x: 18, y: 18 }, { x: 2, y: 3 }],
      [{ x: 9, y: 1 }, { x: 11, y: 1 }],
      [{ x: 2, y: 2 }, { x: 18, y: 2 }],
    ];
    for (const [a, b] of queries) {
      expect(findPath(shared, a, b)).toEqual(findPath(new NavGrid(WALL_ROOM), a, b));
    }
  });

  it('findPath with NaN goal returns null', () => {
    expect(findPath(arena, { x: 0, y: 0 }, { x: Number.NaN, y: 1 })).toBeNull();
    expect(findPath(arena, { x: 0, y: 0 }, { x: Number.POSITIVE_INFINITY, y: 1 })).toBeNull();
  });
});
