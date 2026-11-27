import { describe, expect, it } from 'vitest';
import { createTestWorld } from '../../testing/createTestWorld';
import { ARENA_MAP } from '../../data/maps/arena';
import { Motion } from '../components/core';
import type { PlayerId } from '../intents/types';

const P = 'p1' as PlayerId;

describe('movement', () => {
  it('moveTo reaches the target within 0.05 in expected ticks', () => {
    const t = createTestWorld();
    const e = t.spawn({ x: 0, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 10, y: 0 });
    t.step(44); // 10 units at 5 u/s = 40 ticks + arrive slowdown
    const p = t.pos(e);
    expect(Math.hypot(p.x - 10, p.y)).toBeLessThan(0.05);
  });

  it('unit stops at the arena edge when the goal is outside, and stays stable', () => {
    const t = createTestWorld();
    const e = t.spawn({ x: 0, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 40, y: 0 });
    t.step(100);
    const a = t.pos(e);
    expect(Math.hypot(a.x, a.y)).toBeLessThanOrEqual(17.5 + 1e-9);
    expect(a.x).toBeGreaterThan(17);
    t.step(20);
    expect(t.pos(e)).toEqual(a);
  });

  it('edge-to-outside clicks always arrive: never stuck against the boundary (seeded, 150 trials)', () => {
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    let stuck = 0;
    for (let trial = 0; trial < 150; trial++) {
      const t = createTestWorld();
      const a = rnd() * Math.PI * 2;
      const r0 = 16 + rnd() * 2; // radius 16..18 (clamped to 17.5 on spawn)
      const e = t.spawn({ x: Math.cos(a) * r0, y: Math.sin(a) * r0 }, { owner: P });
      const b = a + (rnd() - 0.5) * 1.2; // within ±0.6 rad
      const r1 = 18 + rnd() * 6; // outside the arena
      t.intent(P, { type: 'moveTo', x: Math.cos(b) * r1, y: Math.sin(b) * r1 });
      t.step(200);
      if (t.sim.world.getOrThrow(e, Motion).goal !== null) stuck++;
    }
    expect(stuck).toBe(0);
  });

  it('moveDir moves in the normalised direction at moveSpeed', () => {
    const t = createTestWorld();
    const e = t.spawn({ x: 0, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveDir', dx: 3, dy: 4 });
    t.step(20); // 1 s
    const p = t.pos(e);
    expect(p.x).toBeCloseTo(3, 6);
    expect(p.y).toBeCloseTo(4, 6);
  });

  it('stop clears goal and velocity', () => {
    const t = createTestWorld();
    const e = t.spawn({ x: 0, y: 0 }, { owner: P });
    t.intent(P, { type: 'moveTo', x: 10, y: 0 });
    t.step(10);
    t.intent(P, { type: 'stop' });
    t.step(1);
    const a = t.pos(e);
    t.step(10);
    expect(t.pos(e)).toEqual(a);
  });

  it('paths around a map pillar and arrives on the far side', () => {
    const t = createTestWorld({ map: ARENA_MAP });
    const pillar = ARENA_MAP.obstacles[0]!;
    const dir = { x: pillar.x / Math.hypot(pillar.x, pillar.y), y: pillar.y / Math.hypot(pillar.x, pillar.y) };
    const perp = { x: -dir.y, y: dir.x }; // walk tangentially across the pillar
    const from = { x: pillar.x - perp.x * 3, y: pillar.y - perp.y * 3 };
    const to = { x: pillar.x + perp.x * 3, y: pillar.y + perp.y * 3 };
    const e = t.spawn(from, { owner: P });
    t.intent(P, { type: 'moveTo', x: to.x, y: to.y });
    let minDist = Infinity;
    for (let k = 0; k < 80; k++) {
      t.step();
      const p = t.pos(e);
      minDist = Math.min(minDist, Math.hypot(p.x - pillar.x, p.y - pillar.y));
    }
    expect(minDist).toBeGreaterThanOrEqual(pillar.r + 0.5 - 1e-6);
    const end = t.pos(e);
    expect(Math.hypot(end.x - to.x, end.y - to.y)).toBeLessThan(0.1);
  });
});
