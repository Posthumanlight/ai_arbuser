import { describe, expect, it } from 'vitest';
import { ARC_BOLT } from '../../data/abilities/arcBolt';
import { buildRegistry } from '../../data/registry';
import type { ResourceDef } from '../../data/resources/types';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { UnitDef } from '../../data/units/types';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { createTestWorld } from '../../testing/createTestWorld';
import type { AbilityDef } from '../abilities/types';
import { HeroResource } from '../components/core';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { STAT_KEYS } from '../stats/stats';

const P = 'p' as PlayerId;
const ENERGY: ResourceDef = { id: 'test.energy', name: 'Test energy', color: '#ffcc33' };
const BURST: AbilityDef = {
  ...ARC_BOLT,
  id: 'ability.test-burst',
  cost: { resource: ENERGY.id, amount: { base: 30 } },
};
const ENERGY_HERO: UnitDef = {
  ...DUMMY_UNIT,
  id: 'unit.test-energy-hero',
  resource: { id: ENERGY.id, max: { base: 100 }, regen: { base: 5 }, start: 'full' },
  abilities: { Q: BURST.id },
};

function setup() {
  const t = createTestWorld({ units: [ENERGY_HERO], abilities: [BURST], resources: [ENERGY], combat: false });
  const hero = t.sim.spawnUnit(ENERGY_HERO.id, { at: { x: 0, y: 0 }, zone: 'arena', team: 'team1', owner: P });
  return { t, hero };
}
function run(t: ReturnType<typeof setup>['t'], n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}
const rejections = (events: readonly SimEvent[]) => events.filter((e) => e.type === 'castRejected').map((e) => (e as { reason: string }).reason);

describe('hero resource hook (test-only hero)', () => {
  it('spawns full with max from data', () => {
    const { t, hero } = setup();
    expect(t.sim.world.getOrThrow(hero, HeroResource)).toEqual({ id: ENERGY.id, cur: 100, max: 100 });
  });

  it('a cast pays its cost; the resource then regenerates', () => {
    const { t, hero } = setup();
    t.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 0 });
    expect(rejections(run(t, 1))).toEqual([]);
    expect(t.sim.world.getOrThrow(hero, HeroResource).cur).toBeCloseTo(70 + 5 * 0.05, 5);
    run(t, 20 * 4);
    expect(t.sim.world.getOrThrow(hero, HeroResource).cur).toBeCloseTo(90.25, 3);
  });

  it('is rejected with `resource` when it cannot be paid', () => {
    const { t, hero } = setup();
    t.sim.world.getOrThrow(hero, HeroResource).cur = 10;
    t.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 0 });
    expect(rejections(run(t, 1))).toEqual(['resource']);
    expect(t.sim.world.getOrThrow(hero, HeroResource).cur).toBeCloseTo(10.25, 5);
  });

  it('regenerates from empty and never above max', () => {
    const { t, hero } = setup();
    t.sim.world.getOrThrow(hero, HeroResource).cur = 0;
    run(t, 20);
    expect(t.sim.world.getOrThrow(hero, HeroResource).cur).toBeCloseTo(5, 5);
    run(t, 20 * 30);
    expect(t.sim.world.getOrThrow(hero, HeroResource).cur).toBe(100);
  });
});

describe('no mana', () => {
  it('Arc Bolt has no cost and casts on a hero without a resource', () => {
    expect(ARC_BOLT.cost).toBeUndefined();
    const t = createTestWorld({ combat: false });
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    expect(t.sim.world.has(hero, HeroResource)).toBe(false);
    t.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 0 });
    const events = run(t as unknown as ReturnType<typeof setup>['t'], 1);
    expect(rejections(events)).toEqual([]);
    expect(events.some((e) => e.type === 'castStarted')).toBe(true);
  });

  it('STAT_KEYS has no mana keys', () => {
    expect(STAT_KEYS.filter((k) => /mana/i.test(k))).toEqual([]);
  });
});

describe('registry: resource costs', () => {
  const build = (units: UnitDef[], resources: ResourceDef[]) =>
    buildRegistry({ units, abilities: [BURST], resources, map: OPEN_ARENA_MAP });

  it('accepts a cost naming the resource the unit declares', () => {
    expect(() => build([ENERGY_HERO], [ENERGY])).not.toThrow();
  });
  it('rejects a cost naming a resource the unit does not declare', () => {
    const bad: UnitDef = { ...ENERGY_HERO, resource: undefined };
    expect(() => build([bad], [ENERGY])).toThrow(/test\.energy/);
  });
  it('rejects a unit resource that has no ResourceDef', () => {
    expect(() => build([ENERGY_HERO], [])).toThrow(/test\.energy/);
  });
});
