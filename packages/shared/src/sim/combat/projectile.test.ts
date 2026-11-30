import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ARC_BOLT } from '../../data/abilities/arcBolt';
import { CHASER_UNIT } from '../../data/units/chaser';
import type { UnitDef } from '../../data/units/types';
import type { ArenaMapDef } from '../../data/maps/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { Health } from '../components/core';
import { createEffectContext } from '../effects/context';
import type { SimEvent } from '../events';
import type { SpawnProjectileEffect } from '../effects/types';
import { Projectile } from './projectile';

/** A still target: no brain, no attack (chaser stats: 220 hp, armor 5). */
const POST: UnitDef = { ...CHASER_UNIT, id: 'unit.post', brain: undefined, attack: undefined };
const BOLT = ARC_BOLT.effects[0] as SpawnProjectileEffect;

function setup(map: ArenaMapDef = OPEN_ARENA_MAP) {
  const t = createTestWorld({ units: [POST], map, combat: false });
  const hero = t.spawn({ x: 0, y: 0 });
  const post = (x: number, y = 0): EntityId => t.sim.spawnUnit(POST.id, { at: { x, y }, zone: 'arena', team: 'enemies' });
  const fire = (def: SpawnProjectileEffect = BOLT): void =>
    t.sim.services.effects.enqueue(def, createEffectContext(t.sim.world, t.sim.stats, hero, { kind: 'ability', id: ARC_BOLT.id }, 1, { dir: { x: 1, y: 0 } }));
  return { t, hero, post, fire };
}

const hp = (t: TestWorld, e: EntityId): number => t.sim.world.getOrThrow(e, Health).hp;
const projectiles = (t: TestWorld): number => t.sim.world.query(Projectile).entities.length;
function run(t: TestWorld, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step([]).events);
  return out;
}
const BOLT_DAMAGE = (55 * 100) / 105; // 5 × level 1 + AD 50, armor 5

describe('projectiles', () => {
  it('the first of two enemies in line takes the damage, the second does not', () => {
    const { t, post, fire } = setup();
    const first = post(4);
    const second = post(6);
    fire();
    run(t, 20);
    expect(hp(t, first)).toBeCloseTo(220 - BOLT_DAMAGE, 5);
    expect(hp(t, second)).toBe(220);
    expect(projectiles(t)).toBe(0);
  });

  it('an ally in front is passed through', () => {
    const { t, post, fire } = setup();
    const ally = t.spawn({ x: 2, y: 0 });
    const enemy = post(5);
    fire();
    run(t, 20);
    expect(hp(t, ally)).toBe(600);
    expect(hp(t, enemy)).toBeCloseTo(220 - BOLT_DAMAGE, 5);
  });

  it('a pillar stops it with no damage', () => {
    const { t, post, fire } = setup({ ...OPEN_ARENA_MAP, obstacles: [{ x: 3, y: 0, r: 0.7 }] });
    const enemy = post(6);
    fire();
    run(t, 20);
    expect(hp(t, enemy)).toBe(220);
    expect(projectiles(t)).toBe(0);
  });

  it('expires at range 10', () => {
    const { t, fire } = setup();
    fire();
    const flightTicks = Math.ceil(10 / (18 * 0.05)); // 12
    run(t, flightTicks - 1);
    expect(projectiles(t)).toBe(1);
    run(t, 2);
    expect(projectiles(t)).toBe(0);
  });

  it('no tunneling: a fast projectile still hits a unit inside one step', () => {
    const { t, post, fire } = setup();
    const enemy = post(2.5);
    fire({ ...BOLT, speed: 60 }); // 3 units per tick
    run(t, 5);
    expect(hp(t, enemy)).toBeCloseTo(220 - BOLT_DAMAGE, 5);
  });

  it('resolves after its source died, crediting the source', () => {
    const { t, hero, post, fire } = setup();
    const enemy = post(8);
    fire();
    run(t, 2);
    t.sim.despawn(hero);
    const events = run(t, 20);
    expect(hp(t, enemy)).toBeCloseTo(220 - BOLT_DAMAGE, 5);
    expect(events.some((e) => e.type === 'damageDealt' && e.source === hero && e.target === enemy)).toBe(true);
  });
});
