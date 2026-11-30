import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ARENA_MAP } from '../../data/maps/arena';
import type { UnitDef } from '../../data/units/types';
import type { Vec2 } from '../../math/vec2';
import { createTestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { Motion } from '../components/core';
import { FlowField } from './flowField';
import { NavGrid } from './navGrid';
import { OccupancyGrid } from './occupancy';

const SEEKER: UnitDef = { id: 'unit.seeker', kind: 'creep', radius: 0.5, stats: { base: { moveSpeed: 5 } }, visual: 'placeholder.unit' };

const dirTo = (from: Vec2, to: Vec2): Vec2 => {
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: (to.x - from.x) / d, y: (to.y - from.y) / d };
};

describe('FlowField', () => {
  it('field points toward the nearest hero from 4 test points', () => {
    const grid = new NavGrid(OPEN_ARENA_MAP);
    const field = new FlowField(grid);
    const west = { x: -10, y: 0 };
    const east = { x: 10, y: 2 };
    field.rebuild([west, east], 'arena', new OccupancyGrid(grid));
    const cases: { at: Vec2; hero: Vec2 }[] = [
      { at: { x: -4, y: 5 }, hero: west },
      { at: { x: -6, y: -7 }, hero: west },
      { at: { x: 5, y: -4 }, hero: east },
      { at: { x: 6, y: 8 }, hero: east },
    ];
    const out = { x: 0, y: 0 };
    for (const c of cases) {
      expect(field.sample(c.at.x, c.at.y, out)).toBe(true);
      const want = dirTo(c.at, c.hero);
      expect(out.x * want.x + out.y * want.y).toBeGreaterThan(0.9);
      expect(Math.hypot(out.x, out.y)).toBeCloseTo(1, 5);
    }
  });

  it('returns false for unwalkable cells and with no sources', () => {
    const grid = new NavGrid(OPEN_ARENA_MAP);
    const field = new FlowField(grid);
    const out = { x: 0, y: 0 };
    field.rebuild([], 'arena', new OccupancyGrid(grid));
    expect(field.sample(5, 5, out)).toBe(false);
    field.rebuild([{ x: 0, y: 0 }], 'arena', new OccupancyGrid(grid));
    expect(field.sample(5, 5, out)).toBe(true);
    expect(field.sample(60, 60, out)).toBe(false);
  });

  it('field routes around a pillar', () => {
    const grid = new NavGrid(ARENA_MAP);
    const field = new FlowField(grid);
    const occ = new OccupancyGrid(grid);
    const out = { x: 0, y: 0 };
    let tried = 0;
    for (const pillar of ARENA_MAP.obstacles) {
      const len = Math.hypot(pillar.x, pillar.y);
      if (len < 6 || len > 12) continue;
      const ux = pillar.x / len;
      const uy = pillar.y / len;
      const hero = { x: pillar.x + ux * 3, y: pillar.y + uy * 3 };
      const start = { x: pillar.x - ux * 2.5, y: pillar.y - uy * 2.5 };
      const ok = (p: Vec2): boolean => grid.walkable(grid.cellX(p.x), grid.cellY(p.y));
      if (!ok(hero) || !ok(start)) continue;
      tried++;
      field.rebuild([hero], 'arena', occ);
      const p = { x: start.x, y: start.y };
      let steps = 0;
      while (Math.hypot(hero.x - p.x, hero.y - p.y) > 1 && steps < 600) {
        expect(field.sample(p.x, p.y, out)).toBe(true);
        p.x += out.x * 0.1;
        p.y += out.y * 0.1;
        // Never walk through the pillar body.
        expect(Math.hypot(p.x - pillar.x, p.y - pillar.y)).toBeGreaterThan(pillar.r - 0.01);
        steps++;
      }
      expect(Math.hypot(hero.x - p.x, hero.y - p.y)).toBeLessThanOrEqual(1);
      if (tried >= 3) break;
    }
    expect(tried).toBeGreaterThan(0);
  });

  it('30 seekers spread around a hero: >= 6 of 8 angular sectors occupied after 6 s', () => {
    const t = createTestWorld({ map: ARENA_MAP, units: [SEEKER] });
    const hero = t.spawn({ x: 0, y: 0 });
    const seekers: EntityId[] = [];
    for (let i = 0; i < 30; i++) {
      const s = t.spawn({ x: 9 + (i % 6) * 0.3, y: (Math.floor(i / 6) - 2) * 1.1 }, { defId: SEEKER.id });
      t.sim.world.getOrThrow(s, Motion).goal = { kind: 'flow' };
      seekers.push(s);
    }
    t.step(120);
    const h = t.pos(hero);
    const sectors = new Set<number>();
    for (const s of seekers) {
      const p = t.pos(s);
      if (Math.hypot(p.x - h.x, p.y - h.y) > 4) continue;
      const a = Math.atan2(p.y - h.y, p.x - h.x);
      sectors.add(Math.floor(((a + Math.PI) / (Math.PI * 2)) * 8) % 8);
    }
    expect(sectors.size).toBeGreaterThanOrEqual(6);
  });
});
