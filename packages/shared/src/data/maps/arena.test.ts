import { describe, expect, it } from 'vitest';
import { ARENA_MAP, PILLAR_LAYOUT } from './arena';
import { scatterPillars } from './scatter';

const arena = ARENA_MAP.zones.find((z) => z.id === 'arena')!;

describe('ARENA_MAP pillars', () => {
  it('has 30 pillars', () => {
    expect(ARENA_MAP.obstacles).toHaveLength(30);
  });

  it('keeps every pillar inside the arena, clear of the edge walkway and the central spawn area', () => {
    if (arena.shape.kind !== 'circle') throw new Error('arena must be a circle');
    for (const o of ARENA_MAP.obstacles) {
      const d = Math.hypot(o.x - arena.shape.cx, o.y - arena.shape.cy);
      expect(d - o.r).toBeGreaterThanOrEqual(PILLAR_LAYOUT.clearRadius);
      expect(d + o.r).toBeLessThanOrEqual(arena.shape.r - PILLAR_LAYOUT.edgeWalkway);
    }
  });

  it('leaves room for a unit to pass between any two pillars', () => {
    const obs = ARENA_MAP.obstacles;
    for (let i = 0; i < obs.length; i++) {
      for (let j = i + 1; j < obs.length; j++) {
        const a = obs[i]!;
        const b = obs[j]!;
        const gap = Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r;
        expect(gap).toBeGreaterThanOrEqual(PILLAR_LAYOUT.minGap);
      }
    }
  });

  it('is deterministic (seeded): regenerating gives the identical layout', () => {
    expect(scatterPillars(PILLAR_LAYOUT)).toEqual(ARENA_MAP.obstacles);
  });
});
