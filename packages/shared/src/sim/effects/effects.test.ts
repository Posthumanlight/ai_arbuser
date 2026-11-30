import { describe, expect, it } from 'vitest';
import { CHASER_UNIT } from '../../data/units/chaser';
import { EFFECT_BUDGET_PER_TICK, EFFECT_DEPTH_LIMIT } from '../../data/combat';
import { createTestWorld } from '../../testing/createTestWorld';
import { Health } from '../components/core';
import { createEffectContext } from './context';
import type { EffectDef, SelectEffect } from './types';

describe('effect pipeline', () => {
  it('select circle → damage hits only enemies', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    const ally = t.spawn({ x: 1.5, y: 0 });
    const near = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: 0, y: 1.5 }, zone: 'arena', team: 'enemies' });
    const far = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: 0, y: -6 }, zone: 'arena', team: 'enemies' });
    t.step(); // settle the spatial index
    const nova: SelectEffect = {
      type: 'select',
      selector: { kind: 'circle', radius: { base: 3 }, center: 'source', filter: { team: 'enemy' } },
      effects: [{ type: 'damage', damageType: 'true', amount: { base: 25 } }],
    };
    t.sim.services.effects.enqueue(nova, createEffectContext(t.sim.world, t.sim.stats, hero, { kind: 'ability', id: 'test' }, 1));
    t.step();
    const hp = (e: number) => t.sim.world.getOrThrow(e as never, Health).hp;
    expect(hp(near)).toBeCloseTo(195, 9);
    expect(hp(far)).toBe(220);
    expect(hp(ally)).toBe(600);
    expect(hp(hero)).toBe(600);
  });

  it('depth guard: a self-re-selecting effect stops without throwing', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    const effects: EffectDef[] = [];
    const loop: SelectEffect = { type: 'select', selector: { kind: 'self' }, effects };
    effects.push(loop);
    t.sim.services.effects.enqueue(loop, createEffectContext(t.sim.world, t.sim.stats, hero, { kind: 'ability', id: 'test' }, 1));
    expect(() => t.step()).not.toThrow();
    expect(t.sim.services.effects.resolved).toBe(EFFECT_DEPTH_LIMIT + 1); // depths 0..4
    expect(t.sim.services.effects.depthSkipped).toBe(1);
    expect(t.sim.services.effects.pending).toBe(0);
  });

  it('budget overflow is counted', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    const ctx = createEffectContext(t.sim.world, t.sim.stats, hero, { kind: 'ability', id: 'test' }, 1, { target: hero });
    const noop: EffectDef = { type: 'damage', damageType: 'true', amount: { base: 0 } };
    for (let i = 0; i < EFFECT_BUDGET_PER_TICK + 100; i++) t.sim.services.effects.enqueue(noop, ctx);
    t.step();
    expect(t.sim.services.effects.resolved).toBe(EFFECT_BUDGET_PER_TICK);
    expect(t.sim.services.effects.dropped).toBe(100);
    expect(t.sim.services.effects.pending).toBe(0);
  });
});
