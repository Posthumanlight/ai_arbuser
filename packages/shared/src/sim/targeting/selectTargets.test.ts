import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { CHASER_UNIT } from '../../data/units/chaser';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Dead, Dying, Health } from '../components/core';
import { countTargets, selectTargets, type TargetQuery } from './selectTargets';
import { createWorldTargetEnv } from './worldTargetEnv';

function setup() {
  const t = createTestWorld();
  const hero = t.spawn({ x: 0, y: 0 });
  const chaser = (x: number, y: number): EntityId => t.sim.spawnUnit(CHASER_UNIT.id, { at: { x, y }, zone: 'arena', team: 'enemies' });
  const env = () => {
    t.sim.services.spatial.rebuild(t.sim.world);
    return createWorldTargetEnv(t.sim.world, t.sim.services);
  };
  return { t, hero, chaser, env };
}

const seeker = (t: TestWorld, self: EntityId) => ({ self, team: 'heroes' as const, zone: 'arena' as const, t });
const q = (t: TestWorld, self: EntityId, shape: TargetQuery['shape'], extra: Partial<TargetQuery> = {}): TargetQuery => ({
  seeker: { self, team: seeker(t, self).team, zone: 'arena' },
  filter: { team: 'enemy' },
  shape,
  ...extra,
});

describe('selectTargets', () => {
  it('circle selects enemies only, same zone, active', () => {
    const { t, hero, chaser, env } = setup();
    const near = chaser(2, 0);
    chaser(5, 0);
    const ally = t.spawn({ x: -2, y: 0 });
    const out: EntityId[] = [];
    const circle = { kind: 'circle' as const, x: 0, y: 0, r: 3 };
    expect(selectTargets(env(), q(t, hero, circle), out)).toBe(1);
    expect(out).toEqual([near]);
    expect(out).not.toContain(ally);
    t.sim.world.add(near, Dying, { killer: null });
    t.sim.world.flush();
    expect(selectTargets(env(), q(t, hero, circle), out)).toBe(0);
    t.sim.world.remove(near, Dying);
    t.sim.world.add(near, Dead, { respawnAt: 999 });
    t.sim.world.flush();
    expect(selectTargets(env(), q(t, hero, circle), out)).toBe(0);
  });

  it('circle counts units by overlap, not centre', () => {
    const { t, hero, chaser, env } = setup();
    const c = chaser(3.3, 0); // radius 0.4 reaches 2.9
    const out: EntityId[] = [];
    selectTargets(env(), q(t, hero, { kind: 'circle', x: 0, y: 0, r: 3 }), out);
    expect(out).toEqual([c]);
  });

  it('cone boundaries', () => {
    const { t, hero, chaser, env } = setup();
    const deg = (d: number, r: number): [number, number] => [Math.cos((d * Math.PI) / 180) * r, Math.sin((d * Math.PI) / 180) * r];
    const inside = chaser(...deg(20, 3));
    const outside = chaser(...deg(60, 3));
    const farEdge = chaser(5.3, 0); // centre beyond range 5, body overlaps
    const out: EntityId[] = [];
    selectTargets(env(), q(t, hero, { kind: 'cone', x: 0, y: 0, dirX: 1, dirY: 0, halfAngle: Math.PI / 6, range: 5 }), out);
    expect(out).toContain(inside);
    expect(out).toContain(farEdge);
    expect(out).not.toContain(outside);
  });

  it('line boundaries', () => {
    const { t, hero, chaser, env } = setup();
    const near = chaser(3, 0.8); // half width 0.5 + radius 0.4 = 0.9 reach
    const far = chaser(3, -1.2);
    const behind = chaser(-2, 0);
    const out: EntityId[] = [];
    selectTargets(env(), q(t, hero, { kind: 'line', x: 0, y: 0, dirX: 1, dirY: 0, length: 6, width: 1 }), out);
    expect(out).toContain(near);
    expect(out).not.toContain(far);
    expect(out).not.toContain(behind);
  });

  it('sort and max', () => {
    const { t, hero, chaser, env } = setup();
    const a = chaser(2, 0);
    const b = chaser(0, 2);
    const c = chaser(-2, 0);
    t.sim.world.getOrThrow(a, Health).hp = 50;
    t.sim.world.getOrThrow(b, Health).hp = 10;
    t.sim.world.getOrThrow(c, Health).hp = 10;
    const out: EntityId[] = [];
    selectTargets(env(), q(t, hero, { kind: 'circle', x: 0, y: 0, r: 4 }, { sort: 'lowestHp', max: 2 }), out);
    expect(out).toEqual([Math.min(b, c), Math.max(b, c)]); // equal hp: lower id first
    selectTargets(env(), q(t, hero, { kind: 'circle', x: 3, y: 0, r: 6 }, { sort: 'nearest', max: 1 }), out);
    expect(out).toEqual([a]);
  });

  it('count equals select length', () => {
    const { t, hero, chaser, env } = setup();
    for (let i = 0; i < 6; i++) chaser(Math.cos(i) * 3, Math.sin(i) * 3);
    const query = q(t, hero, { kind: 'circle', x: 0, y: 0, r: 3.5 });
    const out: EntityId[] = [];
    const e = env();
    expect(countTargets(e, query)).toBe(selectTargets(e, query, out));
    expect(countTargets(e, query)).toBe(6);
  });
});
