import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { CHASER_UNIT } from '../../data/units/chaser';
import type { UnitDef } from '../../data/units/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Dead, Health } from '../components/core';
import { createEffectContext } from '../effects/context';
import type { DamageEffect } from '../effects/types';
import type { SimEvent } from '../events';

/** A brainless, near-immortal enemy for counting hits. */
const TANK: UnitDef = { ...CHASER_UNIT, id: 'unit.tank', brain: undefined, attack: undefined, stats: { base: { maxHp: 1_000_000, armor: 5, moveSpeed: 4 } } };
const OWNER_FORMULA: DamageEffect = { type: 'damage', damageType: 'physical', amount: { perLevel: 5, ratios: { attackDamage: 1 } } };

function setup(seed = 1) {
  const t = createTestWorld({ seed, units: [TANK] });
  const hero = t.spawn({ x: 0, y: 0 });
  const enemy = (defId = CHASER_UNIT.id, x = 2): EntityId => t.sim.spawnUnit(defId, { at: { x, y: 0 }, zone: 'arena', team: 'enemies' });
  return { t, hero, enemy };
}

/** Enqueue `effect` from `source` onto `target` (attack origin) and resolve it with one step. */
function hit(t: TestWorld, source: EntityId, target: EntityId, effect: DamageEffect): readonly SimEvent[] {
  const ctx = createEffectContext(t.sim.world, t.sim.stats, source, { kind: 'attack', id: 'test' }, t.sim.progress.levelOf(source), { target });
  t.sim.services.effects.enqueue(effect, ctx);
  return t.sim.step([]).events;
}

const hp = (t: TestWorld, e: EntityId): number => t.sim.world.getOrThrow(e, Health).hp;

describe('DamageService through the effect pipeline', () => {
  it('owner formula 5 × level + AD, mitigated by armor', () => {
    const { t, hero, enemy } = setup();
    const c = enemy();
    hit(t, hero, c, OWNER_FORMULA);
    expect(hp(t, c)).toBeCloseTo(220 - (55 * 100) / 105, 5);
  });

  it('true damage ignores armor', () => {
    const { t, hero, enemy } = setup();
    const c = enemy();
    hit(t, hero, c, { type: 'damage', damageType: 'true', amount: { base: 40 } });
    expect(hp(t, c)).toBeCloseTo(180, 9);
  });

  it('damageAmp and damageReduction', () => {
    const { t, hero, enemy } = setup();
    const c = enemy();
    t.sim.stats.addModifier(hero, { stat: 'damageAmp', op: 'flat', value: 0.5, source: 'test' });
    t.sim.stats.addModifier(c, { stat: 'damageReduction', op: 'flat', value: 0.2, source: 'test' });
    t.step();
    const before = hp(t, c);
    hit(t, hero, c, { type: 'damage', damageType: 'true', amount: { base: 100 } });
    expect(before - hp(t, c)).toBeCloseTo(100 * 1.5 * 0.8, 4);
  });

  it('crit is deterministic per seed; non-attacks never crit', () => {
    const crits = (seed: number, isAttack: boolean): boolean[] => {
      const { t, hero, enemy } = setup(seed);
      const tank = enemy(TANK.id, 5); // out of the hero's auto-attack range: only our hits count
      t.sim.stats.addModifier(hero, { stat: 'critChance', op: 'flat', value: 0.5, source: 'test' });
      t.step();
      const out: boolean[] = [];
      for (let i = 0; i < 20; i++) {
        for (const ev of hit(t, hero, tank, { type: 'damage', damageType: 'physical', amount: { base: 10 }, isAttack })) {
          if (ev.type === 'damageDealt') out.push(ev.crit);
        }
      }
      return out;
    };
    const a = crits(7, true);
    expect(a).toHaveLength(20);
    expect(crits(7, true)).toEqual(a);
    expect(crits(8, true)).not.toEqual(a);
    expect(a.some((c) => c) && a.some((c) => !c)).toBe(true);
    expect(crits(7, false).every((c) => !c)).toBe(true);
  });

  it('damage to 0 marks Dying once, killer = first source', () => {
    const { t, hero, enemy } = setup();
    const c = enemy();
    const other = t.spawn({ x: -3, y: 0 });
    const lethal: DamageEffect = { type: 'damage', damageType: 'true', amount: { base: 1000 } };
    for (const src of [hero, other]) {
      t.sim.services.effects.enqueue(lethal, createEffectContext(t.sim.world, t.sim.stats, src, { kind: 'attack', id: 'test' }, 1, { target: c }));
    }
    const events = t.sim.step([]).events;
    expect(events.filter((e) => e.type === 'damageDealt')).toHaveLength(1);
    // DeathSystem consumes Dying in the same tick: the credit shows on unitDied.
    expect(events.filter((e) => e.type === 'unitDied')).toEqual([{ type: 'unitDied', unit: c, killer: hero, kind: 'creep', defId: 'unit.chaser', rank: 'normal' }]);
  });

  it('inactive target takes no damage', () => {
    const { t, hero, enemy } = setup();
    const c = enemy();
    t.sim.world.add(c, Dead, { respawnAt: 999 }); // inactive (Dying is consumed by DeathSystem within the tick)
    t.sim.world.flush();
    const events = hit(t, hero, c, OWNER_FORMULA);
    expect(hp(t, c)).toBe(220);
    expect(events.some((e) => e.type === 'damageDealt')).toBe(false);
  });
});
