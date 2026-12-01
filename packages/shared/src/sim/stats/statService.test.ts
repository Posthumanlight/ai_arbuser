import { describe, expect, it, vi } from 'vitest';
import { CHASER_UNIT } from '../../data/units/chaser';
import { createTestWorld } from '../../testing/createTestWorld';
import { UnitStats } from '../components/core';
import type { Modifier } from './modifiers';
import type { StatBreakdown } from './statService';

const haste = (n: number): Modifier => ({ stat: 'moveSpeed', op: 'pctAdd', value: 0.2, source: `haste:${n}` });
const surge = (n: number): Modifier => ({ stat: 'moveSpeed', op: 'pctMul', value: 0.2, source: `surge:${n}` });

describe('StatService', () => {
  it('spawned unit has valid finals immediately', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    expect(t.sim.stats.get(hero, 'moveSpeed')).toBe(5);
    expect(t.sim.stats.get(hero, 'maxHp')).toBe(600);
  });

  it('%add and %mul modifiers apply on next stats phase', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    t.sim.stats.addModifier(hero, haste(1));
    t.sim.stats.addModifier(hero, haste(2));
    t.step();
    expect(t.sim.stats.get(hero, 'moveSpeed')).toBeCloseTo(7, 5);
    t.sim.stats.addModifier(hero, surge(1));
    t.sim.stats.addModifier(hero, surge(2));
    t.step();
    expect(t.sim.stats.get(hero, 'moveSpeed')).toBe(9); // 5 × 1.4 × 1.44 = 10.08, clamped
  });

  it('removeBySource removes only that source', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    t.sim.stats.addModifier(hero, haste(1));
    t.sim.stats.addModifier(hero, surge(1));
    expect(t.sim.stats.removeBySource(hero, 'haste:1')).toBe(1);
    t.step();
    expect(t.sim.stats.get(hero, 'moveSpeed')).toBeCloseTo(6, 5);
    expect(t.sim.stats.modifiers(hero).map((m) => m.source)).toEqual(['surge:1']);
  });

  it('removeBySource of unknown source is a no-op', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    t.sim.stats.addModifier(hero, haste(1));
    t.step();
    expect(t.sim.stats.removeBySource(hero, 'nope')).toBe(0);
    expect(t.sim.stats.removeBySource(hero, 'nope')).toBe(0);
    t.step();
    const v = t.sim.stats.get(hero, 'moveSpeed');
    expect(Number.isNaN(v)).toBe(false);
    expect(v).toBeCloseTo(6, 5);
  });

  it('only dirty units recompute', () => {
    const t = createTestWorld();
    const a = t.spawn({ x: 0, y: 0 });
    t.spawn({ x: 5, y: 0 });
    t.step();
    const spy = vi.spyOn(t.sim.stats, 'recompute');
    t.step();
    expect(spy).toHaveBeenCalledTimes(0);
    t.sim.stats.addModifier(a, haste(1));
    t.step();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('breakdown reports base, Σflat, Σ%add, Π%mul, final', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    for (const m of [haste(1), haste(2), surge(1), surge(2)]) t.sim.stats.addModifier(hero, m);
    t.step();
    const out: StatBreakdown = { base: 0, flat: 0, addSum: 0, mulProd: 0, final: 0 };
    t.sim.stats.breakdown(hero, 'moveSpeed', out);
    expect(out.base).toBeCloseTo(5);
    expect(out.flat).toBeCloseTo(0);
    expect(out.addSum).toBeCloseTo(0.4);
    expect(out.mulProd).toBeCloseTo(1.44);
    expect(out.final).toBeCloseTo(9);
  });

  it('maxMoveSpeed follows haste and despawn', () => {
    const t = createTestWorld();
    t.spawn({ x: 0, y: 0 });
    const chaser = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: 6, y: 0 }, zone: 'arena', team: 'enemies' });
    expect(t.sim.stats.maxMoveSpeed()).toBe(5);
    t.sim.stats.addModifier(chaser, { stat: 'moveSpeed', op: 'pctAdd', value: 0.5, source: 'haste:1' });
    t.step();
    expect(t.sim.stats.maxMoveSpeed()).toBeCloseTo(6, 5);
    t.sim.despawn(chaser);
    expect(t.sim.stats.maxMoveSpeed()).toBe(5);
  });

  it('UnitStats mirrors finals', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    expect(t.sim.world.get(hero, UnitStats)).toEqual({ maxHp: 600, moveSpeed: 5, attackRange: 1.5 });
  });

  it('same inputs give the same hash; a modifier changes it', () => {
    const run = (extra: boolean): string => {
      const t = createTestWorld();
      const hero = t.spawn({ x: 0, y: 0 });
      t.sim.stats.addModifier(hero, haste(1));
      if (extra) t.sim.stats.addModifier(hero, surge(1));
      t.step(5);
      return t.sim.stateHash();
    };
    expect(run(false)).toBe(run(false));
    expect(run(true)).not.toBe(run(false));
  });
});

describe('StatService.replaceModifier', () => {
  it('replaces the value of the (source, stat, op) modifier in place, or adds it', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    t.sim.stats.addModifier(hero, haste(1));
    t.sim.stats.replaceModifier(hero, { stat: 'abilityVamp', op: 'flat', value: 0.1, source: 'status:1:x' });
    t.step();
    expect(t.sim.stats.get(hero, 'abilityVamp')).toBeCloseTo(0.1, 6);
    t.sim.stats.replaceModifier(hero, { stat: 'abilityVamp', op: 'flat', value: 0.3, source: 'status:1:x' });
    t.step();
    expect(t.sim.stats.get(hero, 'abilityVamp')).toBeCloseTo(0.3, 6);
    expect(t.sim.stats.modifiers(hero).map((m) => m.source).sort()).toEqual(['haste:1', 'status:1:x']);
    expect(t.sim.stats.removeBySource(hero, 'status:1:x')).toBe(1);
  });
});
