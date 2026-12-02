import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { CHASER_UNIT } from '../../data/units/chaser';
import type { UnitDef } from '../../data/units/types';
import type { StatusDef } from '../../data/statuses/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Dead, Health } from '../components/core';
import { createEffectContext, deriveContext, type TraceStep } from '../effects/context';
import type { EffectDef } from '../effects/types';
import type { SimEvent } from '../events';

const TANK: UnitDef = { ...CHASER_UNIT, id: 'unit.tank', brain: undefined, attack: undefined, stats: { base: { maxHp: 1_000_000, moveSpeed: 4 } } };
const HIT: EffectDef = { type: 'damage', damageType: 'true', amount: { base: 100 } };
const ATTACK_HIT: EffectDef = { type: 'damage', damageType: 'true', amount: { base: 100 }, isAttack: true };

const DRAIN: StatusDef = {
  id: 'status.test-drain',
  name: 'Drain',
  duration: 3,
  stacking: 'refresh',
  periodic: { interval: 1, effects: [{ type: 'damage', damageType: 'true', amount: { base: 100 } }] },
};

function setup() {
  const t = createTestWorld({ seed: 1, units: [TANK], statuses: [DRAIN] });
  const hero = t.spawn({ x: 0, y: 0 });
  const enemy = t.sim.spawnUnit(TANK.id, { at: { x: 5, y: 0 }, zone: 'arena', team: 'enemies' });
  t.sim.stats.addModifier(hero, { stat: 'hpRegen', op: 'flat', value: -1000, source: 'test' }); // keep hp exact
  t.step();
  return { t, hero, enemy };
}

const hp = (t: TestWorld, e: EntityId): number => t.sim.world.getOrThrow(e, Health).hp;
const maxHp = (t: TestWorld, e: EntityId): number => t.sim.stats.get(e, 'maxHp');
const setHp = (t: TestWorld, e: EntityId, v: number): void => {
  t.sim.world.getOrThrow(e, Health).hp = v;
};

/** Resolve `effect` from `source` onto `target`, rooted at `root` (optionally with a derived child step). */
function run(t: TestWorld, source: EntityId, target: EntityId, effect: EffectDef, root: TraceStep, child?: TraceStep): readonly SimEvent[] {
  let ctx = createEffectContext(t.sim.world, t.sim.stats, source, root, 1, { target });
  if (child) ctx = deriveContext(ctx, child);
  t.sim.services.effects.enqueue(effect, ctx);
  return t.sim.step([]).events;
}

function withStat(t: TestWorld, hero: EntityId, stat: 'abilityVamp' | 'lifesteal', value: number): void {
  t.sim.stats.addModifier(hero, { stat, op: 'flat', value, source: 'test' });
  t.step();
}

const ABILITY: TraceStep = { kind: 'ability', id: 'ability.test' };
const ATTACK: TraceStep = { kind: 'attack', id: 'test' };

describe('HealService and vampirism', () => {
  it('ability damage heals the source by abilityVamp x removed', () => {
    const { t, hero, enemy } = setup();
    withStat(t, hero, 'abilityVamp', 0.25);
    setHp(t, hero, 100);
    const events = run(t, hero, enemy, HIT, ABILITY);
    expect(hp(t, hero)).toBeCloseTo(125, 4);
    const heal = events.find((e) => e.type === 'healed');
    expect(heal).toMatchObject({ type: 'healed', source: hero, target: hero, origin: 'vamp:abilityVamp', trace: 'ability:ability.test > vamp:abilityVamp' });
    expect((heal as { amount: number }).amount).toBeCloseTo(25, 4);
  });

  it('an attack heals by lifesteal, not abilityVamp', () => {
    const { t, hero, enemy } = setup();
    withStat(t, hero, 'lifesteal', 0.1);
    withStat(t, hero, 'abilityVamp', 0.5);
    setHp(t, hero, 100);
    const events = run(t, hero, enemy, ATTACK_HIT, ATTACK);
    expect(hp(t, hero)).toBeCloseTo(110, 4);
    expect(events.filter((e) => e.type === 'healed')).toHaveLength(1);
    expect(events.find((e) => e.type === 'healed')).toMatchObject({ origin: 'vamp:lifesteal' });
  });

  it('an on-hit proc rooted in an attack (not itself an attack) heals by lifesteal, not abilityVamp', () => {
    const { t, hero, enemy } = setup();
    withStat(t, hero, 'lifesteal', 0.2);
    withStat(t, hero, 'abilityVamp', 0.5);
    setHp(t, hero, 100);
    const events = run(t, hero, enemy, HIT, ATTACK, { kind: 'trigger', id: 'status.on-hit', instance: 1 });
    expect(hp(t, hero)).toBeCloseTo(120, 4);
    const heals = events.filter((e) => e.type === 'healed');
    expect(heals).toHaveLength(1);
    expect(heals[0]).toMatchObject({ origin: 'vamp:lifesteal', trace: 'attack:test > trigger:status.on-hit > vamp:lifesteal' });
  });

  it('an ability-rooted status pulse heals by abilityVamp only, never lifesteal', () => {
    const { t, hero, enemy } = setup();
    withStat(t, hero, 'lifesteal', 0.5);
    withStat(t, hero, 'abilityVamp', 0.25);
    setHp(t, hero, 100);
    const events = run(t, hero, enemy, HIT, ABILITY, { kind: 'status', id: 'status.pulse', instance: 1 });
    expect(hp(t, hero)).toBeCloseTo(125, 4);
    const heals = events.filter((e) => e.type === 'healed');
    expect(heals).toHaveLength(1);
    expect(heals[0]).toMatchObject({ origin: 'vamp:abilityVamp' });
  });

  it('an isAttack hit rooted in an ability heals by abilityVamp only (the root decides, never both)', () => {
    const { t, hero, enemy } = setup();
    withStat(t, hero, 'lifesteal', 0.5);
    withStat(t, hero, 'abilityVamp', 0.25);
    setHp(t, hero, 100);
    const events = run(t, hero, enemy, ATTACK_HIT, ABILITY);
    expect(hp(t, hero)).toBeCloseTo(125, 4);
    expect(events.filter((e) => e.type === 'healed').map((e) => (e as { origin: string }).origin)).toEqual(['vamp:abilityVamp']);
  });

  it('a non-attack, non-ability hit heals nothing', () => {
    const { t, hero, enemy } = setup();
    withStat(t, hero, 'lifesteal', 0.5);
    withStat(t, hero, 'abilityVamp', 0.5);
    setHp(t, hero, 100);
    const events = run(t, hero, enemy, HIT, { kind: 'item', id: 'item.x' });
    expect(hp(t, hero)).toBe(100);
    expect(events.some((e) => e.type === 'healed')).toBe(false);
  });

  it('a status pulse rooted in an ability counts as ability damage', () => {
    const { t, hero, enemy } = setup();
    withStat(t, hero, 'abilityVamp', 0.5);
    setHp(t, hero, 100);
    const events = run(t, hero, enemy, HIT, ABILITY, { kind: 'status', id: 'status.pulse', instance: 1 });
    expect(hp(t, hero)).toBeCloseTo(150, 4);
    expect(events.find((e) => e.type === 'healed')).toMatchObject({ trace: 'ability:ability.test > status:status.pulse > vamp:abilityVamp' });
  });

  it('a status pulse rooted in an attack does not use abilityVamp', () => {
    const { t, hero, enemy } = setup();
    withStat(t, hero, 'abilityVamp', 0.5);
    setHp(t, hero, 100);
    run(t, hero, enemy, HIT, ATTACK, { kind: 'status', id: 'status.pulse', instance: 1 });
    expect(hp(t, hero)).toBe(100);
  });

  it('a heal is capped at max HP and emits no event at max', () => {
    const { t, hero, enemy } = setup();
    withStat(t, hero, 'abilityVamp', 1);
    const max = maxHp(t, hero);
    setHp(t, hero, max - 10);
    const events = run(t, hero, enemy, HIT, ABILITY);
    expect(hp(t, hero)).toBeCloseTo(max, 4);
    expect((events.find((e) => e.type === 'healed') as { amount: number }).amount).toBeCloseTo(10, 4);
    const again = run(t, hero, enemy, HIT, ABILITY);
    expect(again.some((e) => e.type === 'healed')).toBe(false);
  });

  it('the heal effect heals the target or the source, scaled by a scalar', () => {
    const { t, hero, enemy } = setup();
    setHp(t, hero, 50);
    setHp(t, enemy, 50);
    run(t, hero, enemy, { type: 'heal', amount: { base: 20 } }, ABILITY);
    expect(hp(t, enemy)).toBe(70);
    expect(hp(t, hero)).toBe(50);
    const events = run(t, hero, enemy, { type: 'heal', amount: { base: 5, ratios: { maxHp: 0.01 } }, to: 'source' }, ABILITY);
    expect(hp(t, hero)).toBeCloseTo(50 + 5 + maxHp(t, hero) * 0.01, 3);
    expect(events.find((e) => e.type === 'healed')).toMatchObject({ source: hero, target: hero, origin: 'ability:ability.test', trace: 'ability:ability.test' });
  });

  it('heals nothing on a dead unit', () => {
    const { t, hero, enemy } = setup();
    setHp(t, enemy, 10);
    t.sim.world.add(enemy, Dead, { respawnAt: 999 });
    t.sim.world.flush();
    const events = run(t, hero, enemy, { type: 'heal', amount: { base: 20 } }, ABILITY);
    expect(hp(t, enemy)).toBe(10);
    expect(events.some((e) => e.type === 'healed')).toBe(false);
  });

  it('heals nothing on a unit killed earlier in the same phase (dying)', () => {
    const { t, hero, enemy } = setup();
    setHp(t, enemy, 10);
    const ctx = createEffectContext(t.sim.world, t.sim.stats, hero, ABILITY, 1, { target: enemy });
    t.sim.services.effects.enqueue({ type: 'damage', damageType: 'true', amount: { base: 1000 } }, ctx);
    t.sim.services.effects.enqueue({ type: 'heal', amount: { base: 20 } }, ctx);
    const events = t.sim.step([]).events;
    expect(events.some((e) => e.type === 'healed')).toBe(false);
  });

  it('NaN, infinite and negative amounts heal 0', () => {
    const { t, hero } = setup();
    setHp(t, hero, 50);
    const ctx = createEffectContext(t.sim.world, t.sim.stats, hero, ABILITY, 1);
    for (const a of [Number.NaN, -5, 0, Infinity]) expect(t.sim.services.heal.apply(ctx, hero, a)).toBe(0);
    expect(hp(t, hero)).toBe(50);
    expect(t.sim.services.heal.apply(ctx, hero, 7)).toBe(7);
  });

  describe('reads the source LIVE stats when the hit lands', () => {
    it('abilityVamp changed after the ctx was built', () => {
      const { t, hero, enemy } = setup();
      withStat(t, hero, 'abilityVamp', 0.1);
      setHp(t, hero, 100);
      const ctx = createEffectContext(t.sim.world, t.sim.stats, hero, ABILITY, 1, { target: enemy }); // snapshot: 0.1
      withStat(t, hero, 'abilityVamp', 0.3); // live: 0.4
      t.sim.services.effects.enqueue(HIT, ctx);
      t.sim.step([]);
      expect(hp(t, hero)).toBeCloseTo(140, 3);
    });

    it('lifesteal changed after the ctx was built', () => {
      const { t, hero, enemy } = setup();
      withStat(t, hero, 'lifesteal', 0.1);
      setHp(t, hero, 100);
      const ctx = createEffectContext(t.sim.world, t.sim.stats, hero, ATTACK, 1, { target: enemy });
      withStat(t, hero, 'lifesteal', 0.2); // live: 0.3
      t.sim.services.effects.enqueue(ATTACK_HIT, ctx);
      t.sim.step([]);
      expect(hp(t, hero)).toBeCloseTo(130, 3);
    });

    it('a dead source: the target still takes the damage, no heal, no throw', () => {
      const { t, hero, enemy } = setup();
      withStat(t, hero, 'abilityVamp', 0.5);
      const before = hp(t, enemy);
      const ctx = createEffectContext(t.sim.world, t.sim.stats, hero, ABILITY, 1, { target: enemy });
      t.sim.world.add(hero, Dead, { respawnAt: 999 });
      t.sim.world.flush();
      t.sim.services.effects.enqueue(HIT, ctx);
      const events = t.sim.step([]).events;
      expect(before - hp(t, enemy)).toBeCloseTo(100, 3);
      expect(events.some((e) => e.type === 'healed')).toBe(false);
    });

    it('a despawned source: the target still takes the damage, no heal, no throw', () => {
      const { t, hero, enemy } = setup();
      withStat(t, hero, 'abilityVamp', 0.5);
      const before = hp(t, enemy);
      const ctx = createEffectContext(t.sim.world, t.sim.stats, hero, ABILITY, 1, { target: enemy });
      t.sim.despawn(hero);
      t.sim.world.flush();
      t.sim.services.effects.enqueue(HIT, ctx);
      const events = t.sim.step([]).events;
      expect(before - hp(t, enemy)).toBeCloseTo(100, 3);
      expect(events.some((e) => e.type === 'healed')).toBe(false);
    });

    it('a real status pulse applied by an ability heals the caster by the live vamp', () => {
      const { t, hero, enemy } = setup();
      withStat(t, hero, 'abilityVamp', 0.1);
      setHp(t, hero, 100);
      const ctx = createEffectContext(t.sim.world, t.sim.stats, hero, ABILITY, 1, { target: enemy });
      t.sim.services.statuses.apply(enemy, DRAIN.id, ctx, t.sim.tick);
      withStat(t, hero, 'abilityVamp', 0.2); // live 0.3 by the first pulse
      const heals: { trace: string; amount: number }[] = [];
      for (let i = 0; i < 25; i++) {
        for (const e of t.sim.step([]).events) if (e.type === 'healed') heals.push({ trace: e.trace, amount: e.amount });
      }
      expect(heals.length).toBeGreaterThanOrEqual(1);
      expect(heals[0]!.trace).toBe('ability:ability.test > status:status.test-drain > vamp:abilityVamp');
      expect(heals[0]!.amount).toBeCloseTo(30, 3);
    });
  });
});
