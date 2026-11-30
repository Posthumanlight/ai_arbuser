import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { CHASER_UNIT } from '../../data/units/chaser';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Collider, Motion, Position } from '../components/core';
import { Brain } from './components';
import type { PlayerId } from '../intents/types';

const HERO_P = 'hero' as PlayerId;
/** Centre distance of the first slot ring for a hero (r 0.5) and a chaser (r 0.4), plus tolerance. */
const FIRST_RING_MAX = 1.1 + 0.3;

function spawnChaser(t: TestWorld, at: { x: number; y: number }): EntityId {
  return t.sim.spawnUnit(CHASER_UNIT.id, { at, zone: 'arena', team: 'enemies' });
}

function ringChasers(t: TestWorld, n: number, radius: number): EntityId[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + 0.3;
    return spawnChaser(t, { x: Math.cos(a) * radius, y: Math.sin(a) * radius });
  });
}

const dist = (t: TestWorld, a: EntityId, b: EntityId): number => {
  const pa = t.pos(a);
  const pb = t.pos(b);
  return Math.hypot(pa.x - pb.x, pa.y - pb.y);
};

describe('ChaserBrainSystem + engagement slots', () => {
  it('chaser seeks the nearest hero and stops in a slot within engage radius', () => {
    const t = createTestWorld({ combat: false }); // movement behaviour only
    const hero = t.spawn({ x: 0, y: 0 }, { owner: HERO_P });
    const chaser = spawnChaser(t, { x: 9, y: 0 });
    t.step(200);
    expect(dist(t, chaser, hero)).toBeLessThan(FIRST_RING_MAX);
    expect(dist(t, chaser, hero)).toBeGreaterThan(0.9);
    const m = t.sim.world.getOrThrow(chaser, Motion);
    expect(Math.hypot(m.vx, m.vy)).toBeLessThan(0.05);
  });

  it('8 chasers on one hero occupy 8 distinct slots (pairwise ≥ attacker diameter apart)', () => {
    const t = createTestWorld({ combat: false }); // movement behaviour only
    const hero = t.spawn({ x: 0, y: 0 }, { owner: HERO_P });
    const cs = ringChasers(t, 8, 6);
    t.step(300);
    const diameter = 2 * CHASER_UNIT.radius;
    for (const c of cs) expect(dist(t, c, hero)).toBeLessThan(FIRST_RING_MAX);
    for (let i = 0; i < cs.length; i++) {
      for (let j = i + 1; j < cs.length; j++) expect(dist(t, cs[i]!, cs[j]!)).toBeGreaterThanOrEqual(diameter - 0.02);
    }
  });

  it('overflow chasers wait outside the first ring', () => {
    const t = createTestWorld({ combat: false }); // movement behaviour only
    const hero = t.spawn({ x: 0, y: 0 }, { owner: HERO_P });
    const cs = ringChasers(t, 12, 7);
    t.step(400);
    const inner = cs.filter((c) => dist(t, c, hero) < FIRST_RING_MAX);
    const outer = cs.filter((c) => dist(t, c, hero) >= FIRST_RING_MAX);
    expect(inner.length).toBe(8);
    expect(outer.length).toBe(4);
    for (const c of outer) expect(dist(t, c, hero)).toBeLessThan(3.5);
  });

  it('slot released on despawn and reclaimed by a waiting chaser', () => {
    const t = createTestWorld({ combat: false }); // movement behaviour only
    const hero = t.spawn({ x: 0, y: 0 }, { owner: HERO_P });
    const cs = ringChasers(t, 9, 7);
    t.step(400);
    const inner = cs.filter((c) => dist(t, c, hero) < FIRST_RING_MAX);
    const waiting = cs.filter((c) => dist(t, c, hero) >= FIRST_RING_MAX);
    expect(inner.length).toBe(8);
    expect(waiting.length).toBe(1);
    t.sim.despawn(inner[0]!);
    t.step(200);
    expect(dist(t, waiting[0]!, hero)).toBeLessThan(FIRST_RING_MAX);
  });

  it('chaser follows a moving hero', () => {
    const t = createTestWorld({ combat: false }); // movement behaviour only
    const hero = t.spawn({ x: 0, y: 0 }, { owner: HERO_P });
    const chaser = spawnChaser(t, { x: 4, y: 0 });
    t.step(60);
    t.intent(HERO_P, { type: 'moveTo', x: -10, y: 8 });
    t.step(300);
    expect(t.pos(hero).x).toBeCloseTo(-10, 0);
    expect(dist(t, chaser, hero)).toBeLessThan(FIRST_RING_MAX);
  });

  it('surrounded hero is stable and moves after clear', () => {
    const t = createTestWorld({ combat: false }); // movement behaviour only
    const hero = t.spawn({ x: 0, y: 0 }, { owner: HERO_P });
    const cs = ringChasers(t, 8, 6);
    t.step(300);
    t.intent(HERO_P, { type: 'moveTo', x: 8, y: 0 });
    t.step(20); // the hero settles against the ring (it may use the small gap between hero and chasers)
    const start = t.pos(hero);
    let maxJitter = 0;
    for (let i = 0; i < 40; i++) {
      const before = t.pos(hero);
      t.step(1);
      const after = t.pos(hero);
      expect(Number.isFinite(after.x) && Number.isFinite(after.y)).toBe(true);
      maxJitter = Math.max(maxJitter, Math.hypot(after.x - before.x, after.y - before.y));
    }
    // A blocked hero creeps ~1 mm/tick along the ring and slides back ~1 cm when the stuck-replan fires
    // (every ~6 ticks); net drift stays near 0. Sub-pixel at the game camera; the exact amplitude depends
    // on the chasers' think stagger (entity ids). See the M3 ledger (deferred minor).
    expect(maxJitter).toBeLessThanOrEqual(0.02);
    expect(Math.hypot(t.pos(hero).x - start.x, t.pos(hero).y - start.y)).toBeLessThanOrEqual(0.05);
    for (const c of cs) t.sim.despawn(c);
    t.intent(HERO_P, { type: 'moveTo', x: 8, y: 0 });
    t.step(200);
    expect(t.pos(hero).x).toBeCloseTo(8, 0);
    expect(t.sim.world.getOrThrow(hero, Collider).radius).toBe(0.5);
    expect(t.sim.world.getOrThrow(hero, Position).x).not.toBeNaN();
  });

  it('brains think on ticks with tick % 4 === entity % 4, even when spawned after tick 3', () => {
    const t = createTestWorld({ combat: false }); // movement behaviour only
    t.spawn({ x: 0, y: 0 }, { owner: HERO_P });
    t.step(10);
    const cs = ringChasers(t, 8, 8);
    const last = new Map(cs.map((c) => [c, t.sim.world.getOrThrow(c, Brain).nextThinkAt]));
    const residues = new Set<number>();
    for (let i = 0; i < 16; i++) {
      t.step(1);
      for (const c of cs) {
        const next = t.sim.world.getOrThrow(c, Brain).nextThinkAt;
        if (next === last.get(c)) continue;
        last.set(c, next);
        expect(t.sim.tick % 4).toBe(c % 4);
        residues.add(t.sim.tick % 4);
      }
    }
    expect(residues.size).toBe(4);
  });

  it('a chaser far from its target seeks (flow) and only claims a slot within the engage radius', () => {
    const t = createTestWorld({ combat: false }); // movement behaviour only
    const hero = t.spawn({ x: 0, y: 0 }, { owner: HERO_P });
    const chaser = spawnChaser(t, { x: 8, y: 0 });
    let followedAt = Infinity;
    for (let i = 0; i < 150 && followedAt === Infinity; i++) {
      t.step(1);
      const kind = t.sim.world.getOrThrow(chaser, Motion).goal?.kind;
      const d = dist(t, chaser, hero);
      if (kind === 'follow') followedAt = d;
      else expect(d).toBeGreaterThan(2);
      if (i === 10) expect(kind).toBe('flow');
    }
    expect(followedAt).toBeLessThan(3);
    t.step(100);
    expect(dist(t, chaser, hero)).toBeLessThan(FIRST_RING_MAX);
  });
});
