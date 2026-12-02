import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ABILITY_DEFS } from '../../data/abilities';
import { ARC_BOLT } from '../../data/abilities/arcBolt';
import { CHASER_UNIT } from '../../data/units/chaser';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { UnitDef } from '../../data/units/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Facing, Health, Position } from '../components/core';
import { Projectile } from '../combat/projectile';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import type { AbilityDef } from './types';
import { AbilitySet } from './abilitySet';
import { validateCast, type CastView } from './validateCast';

const P = 'p' as PlayerId;
const POST: UnitDef = { ...CHASER_UNIT, id: 'unit.post', brain: undefined, attack: undefined };
const LOCKED: AbilityDef = { ...ARC_BOLT, id: 'ability.locked', unlockLevel: 5 };
const LOCKED_HERO: UnitDef = { ...DUMMY_UNIT, id: 'unit.locked-hero', abilities: { Q: LOCKED.id } };
const BOLT_DAMAGE = (55 * 100) / 105;

function setup() {
  const t = createTestWorld({ units: [POST, LOCKED_HERO], abilities: [LOCKED], combat: false });
  const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
  const post = (x: number, y = 0): EntityId => t.sim.spawnUnit(POST.id, { at: { x, y }, zone: 'arena', team: 'enemies' });
  return { t, hero, post };
}
function run(t: TestWorld, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}
const rejections = (events: readonly SimEvent[]) => events.filter((e) => e.type === 'castRejected').map((e) => (e as { reason: string }).reason);

describe('casting (Arc Bolt)', () => {
  it('Arc Bolt damages the first chaser by 5 × level + AD after armor', () => {
    const { t, post } = setup();
    const first = post(4);
    const second = post(6);
    t.intent(P, { type: 'cast', slot: 'Q', x: 10, y: 0 });
    run(t, 20);
    expect(t.sim.world.getOrThrow(first, Health).hp).toBeCloseTo(220 - BOLT_DAMAGE, 5);
    expect(t.sim.world.getOrThrow(second, Health).hp).toBe(220);
  });

  it('the cooldown is 80 ticks; recasting early is rejected', () => {
    const { t, hero } = setup();
    t.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 0 });
    run(t, 1);
    const slot = t.sim.world.getOrThrow(hero, AbilitySet).slots.Q!;
    expect(slot.readyAt - slot.startedAt).toBe(80);
    t.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 0 });
    expect(rejections(run(t, 1))).toEqual(['cooldown']);
  });

  it('haste shortens the cooldown', () => {
    const { t, hero } = setup();
    t.sim.stats.addModifier(hero, { stat: 'abilityHaste', op: 'flat', value: 100, source: 'test' });
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 0 });
    run(t, 1);
    const slot = t.sim.world.getOrThrow(hero, AbilitySet).slots.Q!;
    expect(slot.readyAt - slot.startedAt).toBe(40);
  });

  it('rejections: noAbility, locked; dead via validateCast', () => {
    const { t } = setup();
    const chaser = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: -8, y: 0 }, zone: 'arena', team: 'enemies' });
    t.sim.services.ai.push(chaser, { type: 'cast', slot: 'Q', x: 0, y: 0 });
    expect(rejections(run(t, 1))).toEqual(['noAbility']);

    t.sim.spawnUnit(LOCKED_HERO.id, { at: { x: 0, y: 6 }, zone: 'arena', team: 'team1', owner: 'locked' as PlayerId });
    t.intent('locked' as PlayerId, { type: 'cast', slot: 'Q', x: 5, y: 6 });
    expect(rejections(run(t, 1))).toEqual(['locked']);

    const view: CastView = { active: false, level: 1, canPay: () => true, ability: () => ARC_BOLT, readyAt: () => 0, stat: () => 0, busy: false };
    expect(validateCast(view, 'Q', 10)).toBe('dead');
  });

  it('the passive slot P is never castable, even when a view reports an ability there', () => {
    const view: CastView = { active: true, level: 99, canPay: () => true, ability: () => ARC_BOLT, readyAt: () => 0, stat: () => 0, busy: false };
    expect(validateCast(view, 'Q', 10)).toBeNull();
    expect(validateCast(view, 'P', 10)).toBe('noAbility');
  });

  it('cast at own position uses the facing', () => {
    const { t, hero } = setup();
    t.sim.world.getOrThrow(hero, Facing).angle = Math.PI / 2;
    t.intent(P, { type: 'cast', slot: 'Q', x: 0, y: 0 });
    run(t, 4);
    const [pr] = t.sim.world.query(Projectile, Position).entities;
    expect(pr).toBeDefined();
    const p = t.sim.world.getOrThrow(pr!, Position);
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    expect(Math.abs(p.x)).toBeLessThan(1e-6);
    expect(p.y).toBeGreaterThan(1);
  });

  it('smoke: every ability castable at team levels 1, 5, 20, 40 (from its unlock level) with finite numbers', () => {
    for (const ability of ABILITY_DEFS) {
      for (const level of [1, 5, 20, 40]) {
        const caster: UnitDef = { ...DUMMY_UNIT, id: `unit.caster-${ability.id}`, abilities: { Q: ability.id } };
        const t = createTestWorld({ units: [caster, POST], combat: false });
        while (t.sim.progress.teamLevel('team1') < level) t.sim.progress.grantTeamXp('team1', t.sim.progress.xpToLevelUp('team1'));
        t.sim.spawnUnit(caster.id, { at: { x: 0, y: 0 }, zone: 'arena', team: 'team1', owner: P });
        const target = t.sim.spawnUnit(POST.id, { at: { x: 4, y: 0 }, zone: 'arena', team: 'enemies' });
        t.intent(P, { type: 'cast', slot: 'Q', x: 4, y: 0 });
        const events = run(t, 20);
        expect(rejections(events)).toEqual(level < (ability.unlockLevel ?? 1) ? ['locked'] : []);
        const hp = t.sim.world.alive(target) ? t.sim.world.getOrThrow(target, Health).hp : 0;
        expect(Number.isFinite(hp)).toBe(true);
        for (const e of events) if (e.type === 'damageDealt') expect(Number.isFinite(e.amount)).toBe(true);
      }
    }
  });
});
