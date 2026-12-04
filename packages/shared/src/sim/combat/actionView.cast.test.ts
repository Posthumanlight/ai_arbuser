import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ARC_BOLT } from '../../data/abilities/arcBolt';
import { INNAE_UNIT } from '../../data/heroes/innae';
import { CHASER_UNIT } from '../../data/units/chaser';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { UnitDef } from '../../data/units/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { CASTABLE_SLOTS } from '../abilities/types';
import { createEffectContext } from '../effects/context';
import type { PlayerId } from '../intents/types';
import { ACTION_ATTACK, ACTION_CAST, ACTION_NONE, ActionView } from './actionView';
import { AttackState } from './autoAttack';

/**
 * One synced ActionView, two writers (autoAttack, castSystem): the newest action wins, a cast is never lost to the
 * windup cancel it causes, and death clears any kind (final review I1).
 */
const P = 'p' as PlayerId;
const TANK: UnitDef = { ...CHASER_UNIT, id: 'unit.tank-c', brain: undefined, attack: undefined, stats: { base: { ...CHASER_UNIT.stats.base, maxHp: 1_000_000, armor: 0 } } };
const W_HERO: UnitDef = { ...DUMMY_UNIT, id: 'unit.w-hero-c', abilities: { W: ARC_BOLT.id } };
const SLOT_W = CASTABLE_SLOTS.indexOf('W');
const SLOT_Q = CASTABLE_SLOTS.indexOf('Q');

function rig(hero: UnitDef): { t: TestWorld; hero: EntityId; tank: EntityId; view: () => Readonly<{ action: number; slot: number; seq: number; startTick: number }> } {
  const t = createTestWorld({ units: [hero, TANK], map: OPEN_ARENA_MAP });
  const h = t.spawn({ x: 0, y: 0 }, { owner: P, defId: hero.id });
  const tank = t.sim.spawnUnit(TANK.id, { at: { x: 1.5, y: 0 }, zone: 'arena', team: 'enemies' });
  t.step();
  return { t, hero: h, tank, view: () => t.sim.world.getOrThrow(h, ActionView) };
}
const untilAttack = (t: TestWorld, view: () => { action: number }): void => {
  for (let i = 0; i < 60 && view().action !== ACTION_ATTACK; i++) t.step();
  expect(view().action).toBe(ACTION_ATTACK);
};

describe('ActionView writers (final review I1)', () => {
  it('a swing starting in the same tick as a cast does not overwrite the cast', () => {
    const { t, hero, tank, view } = rig(W_HERO);
    const s = t.sim.world.getOrThrow(hero, AttackState);
    t.intent(P, { type: 'attack', target: tank });
    untilAttack(t, view);
    while (s.phase !== 'recovery') t.step();
    // Cast on the very tick the next swing is due (casting runs before combat in the tick).
    while (t.sim.tick + 1 < s.readyAt) t.step();
    t.intent(P, { type: 'cast', slot: 'W', x: 5, y: 0 });
    t.step();
    expect(s.phase).toBe('windup');
    expect(s.swingStart).toBeGreaterThan(t.sim.tick - 1.0001);
    expect(view().action).toBe(ACTION_CAST);
    expect(view().slot).toBe(SLOT_W);
    expect(view().startTick).toBe(t.sim.tick);
  });

  it('the forced-motion cancel during Q keeps the cast.Q view', () => {
    const { t, hero, tank, view } = rig(INNAE_UNIT);
    t.intent(P, { type: 'attack', target: tank });
    untilAttack(t, view);
    expect(t.sim.world.getOrThrow(hero, AttackState).phase).toBe('windup');
    t.intent(P, { type: 'cast', slot: 'Q', x: -5, y: 0 });
    t.step(3);
    expect(view().action).toBe(ACTION_CAST);
    expect(view().slot).toBe(SLOT_Q);
  });

  it('a move order after W keeps the cast.W view', () => {
    const { t, tank, view } = rig(W_HERO);
    t.intent(P, { type: 'attack', target: tank });
    untilAttack(t, view);
    t.intent(P, { type: 'cast', slot: 'W', x: 5, y: 0 });
    t.step();
    expect(view().action).toBe(ACTION_CAST);
    t.intent(P, { type: 'moveDir', dx: -1, dy: 0 });
    t.step();
    expect(view().action).toBe(ACTION_CAST);
    expect(view().slot).toBe(SLOT_W);
  });

  it('a swing starting on a later tick replaces the cast (newest action wins)', () => {
    const { t, tank, view } = rig(W_HERO);
    t.intent(P, { type: 'attack', target: tank });
    t.intent(P, { type: 'cast', slot: 'W', x: 5, y: 0 });
    t.step();
    expect(view().action).toBe(ACTION_CAST);
    const seq = view().seq;
    for (let i = 0; i < 60 && view().action === ACTION_CAST; i++) t.step();
    expect(view().action).toBe(ACTION_ATTACK);
    expect(view().seq).toBe((seq + 1) & 0xff);
  });

  it('death clears a cast view', () => {
    const { t, hero, tank, view } = rig(W_HERO);
    t.intent(P, { type: 'cast', slot: 'W', x: 5, y: 0 });
    t.step();
    expect(view().action).toBe(ACTION_CAST);
    t.sim.services.effects.enqueue(
      { type: 'damage', damageType: 'true', amount: { base: 100_000 } },
      createEffectContext(t.sim.world, t.sim.stats, tank, { kind: 'attack', id: 'test' }, 1, { target: hero }),
    );
    t.step();
    expect(view().action).toBe(ACTION_NONE);
  });
});
