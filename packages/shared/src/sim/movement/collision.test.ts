import { describe, expect, it } from 'vitest';
import { ARENA_MAP } from '../../data/maps/arena';
import { createTestWorld } from '../../testing/createTestWorld';
import { Collider, Motion, Position, Zone } from '../components/core';
import type { PlayerId } from '../intents/types';

function maxOverlapRatio(t: ReturnType<typeof createTestWorld>): number {
  const w = t.sim.world;
  const es = w.query(Position, Collider, Zone).entities;
  let worst = 0;
  for (let i = 0; i < es.length; i++) {
    for (let j = i + 1; j < es.length; j++) {
      const a = es[i]!;
      const b = es[j]!;
      if (w.getOrThrow(a, Zone).zone !== w.getOrThrow(b, Zone).zone) continue;
      const pa = w.getOrThrow(a, Position);
      const pb = w.getOrThrow(b, Position);
      const rs = w.getOrThrow(a, Collider).radius + w.getOrThrow(b, Collider).radius;
      const overlap = rs - Math.hypot(pa.x - pb.x, pa.y - pb.y);
      worst = Math.max(worst, overlap / rs);
    }
  }
  return worst;
}

describe('collision (MOBA-style: no pushing, no overlap)', () => {
  it('spawning on an occupied point places the new unit at the nearest free spot, deterministically', () => {
    const run = () => {
      const t = createTestWorld();
      const a = t.spawn({ x: 1, y: 1 });
      const b = t.spawn({ x: 1, y: 1 });
      return [t.pos(a), t.pos(b)] as const;
    };
    const [a, b] = run();
    expect(a).toEqual({ x: 1, y: 1 }); // the first unit is never moved
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(1 - 1e-9);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1.5);
    expect(run()).toEqual([a, b]);
  });

  it('a moving unit never displaces a stationary one', () => {
    const t = createTestWorld();
    const P = 'p' as PlayerId;
    const idle = t.spawn({ x: 3, y: 0 });
    t.spawn({ x: 0, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 3, y: 0 }); // walk straight into the idle unit
    t.step(60);
    expect(t.pos(idle)).toEqual({ x: 3, y: 0 });
  });

  it('a unit walking straight at a stationary unit goes around it and arrives', () => {
    const t = createTestWorld();
    const P = 'p' as PlayerId;
    t.spawn({ x: 0, y: 0 });
    const walker = t.spawn({ x: -5, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 5, y: 0 });
    t.step(80);
    const p = t.pos(walker);
    expect(Math.hypot(p.x - 5, p.y)).toBeLessThan(0.05);
    expect(t.sim.world.getOrThrow(walker, Motion).goal).toBeNull();
  });

  it('after any tick no two same-zone units overlap (20 units crossing head-on)', () => {
    const t = createTestWorld();
    for (let i = 0; i < 10; i++) {
      const left = `l${i}` as PlayerId;
      const right = `r${i}` as PlayerId;
      t.spawn({ x: -8, y: i * 1.2 - 6 }, { owner: left });
      t.spawn({ x: 8, y: i * 1.2 - 6 }, { owner: right });
      t.intent(left, { type: 'moveTo', x: 8, y: i * 1.2 - 6 });
      t.intent(right, { type: 'moveTo', x: -8, y: i * 1.2 - 6 });
    }
    for (let k = 0; k < 160; k++) {
      t.step();
      expect(maxOverlapRatio(t)).toBeLessThanOrEqual(1e-6);
    }
  });

  it('a unit whose destination is occupied stops next to it instead of pushing forever', () => {
    const t = createTestWorld();
    const P = 'p' as PlayerId;
    t.spawn({ x: 4, y: 0 });
    const walker = t.spawn({ x: 0, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 4, y: 0 });
    t.step(80);
    expect(t.sim.world.getOrThrow(walker, Motion).goal).toBeNull();
    expect(Math.hypot(t.pos(walker).x - 4, t.pos(walker).y)).toBeLessThan(1.6);
  });

  it('units in different zones never collide', () => {
    const t = createTestWorld();
    const a = t.spawn({ x: 35, y: 0 }, { zone: 'duel' });
    const c = t.spawn({ x: 0, y: 0 });
    const b = t.spawn({ x: 35, y: 0 }, { zone: 'duel' });
    expect(t.pos(c)).toEqual({ x: 0, y: 0 });
    expect(Math.hypot(t.pos(a).x - t.pos(b).x, t.pos(a).y - t.pos(b).y)).toBeGreaterThanOrEqual(1 - 1e-9);
  });

  it('units never end up inside a pillar', () => {
    const t = createTestWorld({ map: ARENA_MAP });
    const P = 'p' as PlayerId;
    const pillar = ARENA_MAP.obstacles[0]!;
    const e = t.spawn({ x: pillar.x, y: pillar.y }, { owner: P }); // asked to spawn inside → relocated
    for (let k = 0; k < 40; k++) {
      if (k % 10 === 0) t.intent(P, { type: 'moveDir', dx: pillar.x - t.pos(e).x || 1, dy: pillar.y - t.pos(e).y });
      t.step();
      const p = t.pos(e);
      expect(Math.hypot(p.x - pillar.x, p.y - pillar.y)).toBeGreaterThanOrEqual(pillar.r + 0.5 - 1e-6);
    }
  });
});
