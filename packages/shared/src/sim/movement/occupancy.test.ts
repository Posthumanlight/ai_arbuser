import { describe, expect, it } from 'vitest';
import { createTestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import type { EntityId } from '../../ecs';
import { PathState } from '../components/core';
import type { PlayerId } from '../intents/types';
import { PATH_REPLAN_COOLDOWN } from './systems/pathSystem';
import { NavGrid } from './navGrid';
import { OCC_CONGESTION_THRESHOLD, OccupancyGrid } from './occupancy';

const P = 'p1' as PlayerId;

describe('occupancy', () => {
  it('occupancy marks stationary units costlier than moving units', () => {
    const t = createTestWorld();
    const still = t.spawn({ x: -5, y: 0 });
    const mover = t.spawn({ x: 5, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 5, y: 10 });
    t.step(3);
    const nav = new NavGrid(OPEN_ARENA_MAP);
    const occ = new OccupancyGrid(nav);
    occ.stamp(t.sim.world);
    const at = (e: EntityId) => {
      const p = t.pos(e);
      const c = nav.worldToCell(p.x, p.y);
      return occ.cost(c.cx, c.cy, -1);
    };
    expect(at(still)).toBeGreaterThanOrEqual(OCC_CONGESTION_THRESHOLD);
    expect(at(mover)).toBeGreaterThan(0);
    expect(at(mover)).toBeLessThan(at(still));
  });

  it('a unit does not see its own footprint', () => {
    const t = createTestWorld();
    const e = t.spawn({ x: 0, y: 0 });
    const nav = new NavGrid(OPEN_ARENA_MAP);
    const occ = new OccupancyGrid(nav);
    occ.stamp(t.sim.world);
    const c = nav.worldToCell(0, 0);
    expect(occ.cost(c.cx, c.cy, e)).toBe(0);
    expect(occ.cost(c.cx, c.cy, e + 100)).toBeGreaterThan(0);
  });

  it('stamp resets cells a unit has left', () => {
    const t = createTestWorld();
    const nav = new NavGrid(OPEN_ARENA_MAP);
    const occ = new OccupancyGrid(nav);
    const e = t.spawn({ x: 0, y: 0 });
    occ.stamp(t.sim.world);
    t.sim.despawn(e);
    occ.stamp(t.sim.world);
    const c = nav.worldToCell(0, 0);
    expect(occ.cost(c.cx, c.cy, -1)).toBe(0);
  });
});

describe('occupancy-aware pathing', () => {
  it('hero routes around a wall of 6 stationary units instead of stopping at it', () => {
    const t = createTestWorld();
    for (let i = 0; i < 6; i++) t.spawn({ x: 0, y: (i - 2.5) * 1.05 });
    const hero = t.spawn({ x: -6, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 6, y: 0 });
    let len = 0;
    let prev = t.pos(hero);
    for (let k = 0; k < 160; k++) {
      t.step();
      const p = t.pos(hero);
      len += Math.hypot(p.x - prev.x, p.y - prev.y);
      prev = p;
    }
    expect(Math.hypot(prev.x - 6, prev.y)).toBeLessThan(0.1);
    expect(len).toBeGreaterThan(12.2);
  });

  it('replans when a crowd forms on the next segment', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: -10, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 10, y: 0 });
    t.step(10);
    const before = t.sim.world.getOrThrow(hero, PathState).points;
    expect(before).toHaveLength(1);
    for (let i = 0; i < 6; i++) t.spawn({ x: 0, y: (i - 2.5) * 1.05 });
    let replanned = false;
    for (let k = 0; k < 200; k++) {
      t.step();
      if (t.sim.world.getOrThrow(hero, PathState).points.length > 1) replanned = true;
    }
    expect(replanned).toBe(true);
    const p = t.pos(hero);
    expect(Math.hypot(p.x - 10, p.y)).toBeLessThan(0.1);
  });

  it('idle units standing next to each other never trigger congestion replans', () => {
    const t = createTestWorld();
    t.spawn({ x: 0, y: 0 });
    t.spawn({ x: -1, y: 0 });
    const walker = t.spawn({ x: 0.71, y: 0.71 }, { owner: P }); // touching the idle pair at spawn
    t.intent(P, { type: 'moveTo', x: 3, y: 12 });
    t.step(1);
    const path = t.sim.world.getOrThrow(walker, PathState);
    const first = path.requestedAt;
    let requeues = 0;
    let last = first;
    for (let k = 0; k < 100; k++) {
      t.step();
      if (path.requestedAt !== last) requeues++;
      last = path.requestedAt;
    }
    expect(requeues).toBe(0);
    expect(path.points.length).toBeLessThanOrEqual(2);
  });

  it('replans at most once per backoff window when crowds keep forming on the route', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: -12, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 12, y: 0 });
    const path = t.sim.world.getOrThrow(hero, PathState);
    const wall = (x: number): void => {
      for (let i = 0; i < 6; i++) t.spawn({ x, y: (i - 2.5) * 1.05 });
    };
    const requeueTicks: number[] = [];
    let last = -1;
    for (let k = 1; k <= 100; k++) {
      if (k === 8) wall(-4);
      if (k === 14) wall(-6.5); // lands on the detour segment planned around the first wall
      t.step();
      if (k > 1 && path.requestedAt !== last) requeueTicks.push(path.requestedAt);
      last = path.requestedAt;
    }
    expect(requeueTicks.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < requeueTicks.length; i++) {
      expect(requeueTicks[i]! - requeueTicks[i - 1]!).toBeGreaterThanOrEqual(PATH_REPLAN_COOLDOWN);
    }
  });
});
