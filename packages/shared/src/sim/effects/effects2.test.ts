import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ARENA_MAP } from '../../data/maps/arena';
import { buildRegistry } from '../../data/registry';
import { STATUS_DEFS } from '../../data/statuses';
import { ARC_BOLT } from '../../data/abilities/arcBolt';
import { CHASER_UNIT } from '../../data/units/chaser';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { UnitDef } from '../../data/units/types';
import type { StatusDef } from '../../data/statuses/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { AbilityCooldowns, AbilitySet } from '../abilities/abilitySet';
import { AttackState } from '../combat/autoAttack';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { createEffectContext } from './context';
import type { EffectDef } from './types';

const P = 'p' as PlayerId;
const MARK: StatusDef = { id: 'status.test-mark', name: 'Mark', duration: 5, stacking: 'refresh' };
const POST: UnitDef = { ...CHASER_UNIT, id: 'unit.test-post', brain: undefined, attack: undefined };

function world(combat = false): TestWorld {
  return createTestWorld({ statuses: [MARK], units: [POST], ...(combat ? {} : { combat: false }) });
}
function run(t: TestWorld, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}
/** Enqueues `def` with `source` as the source (and `target`, when given); it resolves in the next step. */
function fire(t: TestWorld, def: EffectDef, source: EntityId, target?: EntityId): void {
  const ctx = createEffectContext(t.sim.world, t.sim.stats, source, { kind: 'ability', id: 'ability.test' }, 1, target === undefined ? {} : { target });
  t.sim.services.effects.enqueue(def, ctx);
}

describe('reduceCooldown', () => {
  it('cuts the slot cooldown of the source by seconds × 20 ticks, synced, and clamps at now', () => {
    const t = world();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 0 });
    t.step();
    const slot = () => t.sim.world.getOrThrow(hero, AbilitySet).slots.Q!;
    const view = () => t.sim.world.getOrThrow(hero, AbilityCooldowns);
    const readyAt = slot().readyAt;
    expect(readyAt - t.sim.tick).toBe(80);
    fire(t, { type: 'reduceCooldown', slot: 'Q', seconds: 1 }, hero);
    t.step();
    expect(slot().readyAt).toBe(readyAt - 20);
    expect(view().qReadyAt).toBe(readyAt - 20);
    fire(t, { type: 'reduceCooldown', slot: 'Q', seconds: 100 }, hero);
    t.step();
    expect(slot().readyAt).toBe(t.sim.tick);
    expect(view().qReadyAt).toBe(t.sim.tick);
    t.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 0 });
    expect(run(t, 1).some((e) => e.type === 'castCompleted')).toBe(true);
  });

  it('leaves a ready slot alone, and a missing slot is a no-op', () => {
    const t = world();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    t.step(5);
    fire(t, { type: 'reduceCooldown', slot: 'Q', seconds: 2 }, hero);
    fire(t, { type: 'reduceCooldown', slot: 'R', seconds: 2 }, hero);
    expect(() => t.step()).not.toThrow();
    expect(t.sim.world.getOrThrow(hero, AbilitySet).slots.Q!.readyAt).toBe(0);
    expect(t.sim.world.getOrThrow(hero, AbilityCooldowns).qReadyAt).toBe(0);
  });
});

describe('removeStatus', () => {
  it('consumes the status on the source or the target; an absent status is a no-op', () => {
    const t = world();
    const hero = t.spawn({ x: 0, y: 0 });
    const other = t.spawn({ x: 3, y: 0 });
    fire(t, { type: 'applyStatus', status: MARK.id, to: 'source' }, hero);
    fire(t, { type: 'applyStatus', status: MARK.id }, hero, other);
    t.step();
    expect(t.sim.services.statuses.has(hero, MARK.id)).toBe(true);
    expect(t.sim.services.statuses.has(other, MARK.id)).toBe(true);
    fire(t, { type: 'removeStatus', status: MARK.id, to: 'source' }, hero, other);
    const ev = run(t, 1);
    expect(t.sim.services.statuses.has(hero, MARK.id)).toBe(false);
    expect(t.sim.services.statuses.has(other, MARK.id)).toBe(true);
    expect(ev.filter((e) => e.type === 'statusRemoved')).toEqual([{ type: 'statusRemoved', unit: hero, statusId: MARK.id, reason: 'removed' }]);
    fire(t, { type: 'removeStatus', status: MARK.id }, hero, other);
    fire(t, { type: 'removeStatus', status: MARK.id, to: 'source' }, hero, other);
    const ev2 = run(t, 1);
    expect(t.sim.services.statuses.has(other, MARK.id)).toBe(false);
    expect(ev2.filter((e) => e.type === 'statusRemoved')).toHaveLength(1);
  });
});

describe('resetAttack', () => {
  it('ends the swing in progress: the next swing starts at the first combat phase after it resolves', () => {
    const t = world(true);
    const hero = t.spawn({ x: 0, y: 0 });
    t.sim.spawnUnit(POST.id, { at: { x: 1.3, y: 0 }, zone: 'arena', team: 'enemies' });
    // Swing once: the hit lands, then the long recovery (period 25 ticks at 0.8 attack speed).
    let ev: SimEvent[] = [];
    for (let i = 0; i < 20 && !ev.some((e) => e.type === 'damageDealt'); i++) ev = run(t, 1);
    const s = t.sim.world.getOrThrow(hero, AttackState);
    expect(s.phase).toBe('recovery');
    expect(s.readyAt - t.sim.tick).toBeGreaterThan(5);
    fire(t, { type: 'resetAttack' }, hero);
    run(t, 1); // resolves in this tick's effects phase (after combat)
    expect(s.phase).toBe('idle');
    expect(s.readyAt).toBeLessThanOrEqual(t.sim.tick);
    const next = run(t, 1);
    expect(next.filter((e) => e.type === 'attackStarted' && e.unit === hero)).toHaveLength(1);
  });

  it('a unit without an attack ignores it', () => {
    const t = world();
    const hero = t.spawn({ x: 0, y: 0 });
    fire(t, { type: 'resetAttack' }, hero);
    expect(() => t.step()).not.toThrow();
  });
});

describe('registry validation of the M7 effects', () => {
  const build = (effects: unknown[]) =>
    buildRegistry({
      units: [{ ...DUMMY_UNIT, abilities: { Q: 'ability.x' } }],
      abilities: [{ ...ARC_BOLT, id: 'ability.x', effects: effects as never }],
      statuses: [...STATUS_DEFS, MARK],
      map: ARENA_MAP,
    });
  const dash = { type: 'dash', range: { base: 6 }, speed: 22, width: 1.6, filter: { team: 'enemy' }, onPass: [] };

  it('accepts valid ones', () => {
    expect(() =>
      build([
        { type: 'reduceCooldown', slot: 'Q', seconds: 1 },
        { type: 'removeStatus', status: MARK.id, to: 'source' },
        { type: 'resetAttack' },
        { ...dash, onPass: [{ type: 'damage', damageType: 'physical', amount: { base: 1 } }] },
      ]),
    ).not.toThrow();
  });
  it('rejects a bad slot or a non-positive duration', () => {
    expect(() => build([{ type: 'reduceCooldown', slot: 'P', seconds: 1 }])).toThrow(/slot/);
    expect(() => build([{ type: 'reduceCooldown', slot: 'X', seconds: 1 }])).toThrow(/slot/);
    expect(() => build([{ type: 'reduceCooldown', slot: 'Q', seconds: 0 }])).toThrow(/seconds/);
  });
  it('rejects an unknown status to remove', () => {
    expect(() => build([{ type: 'removeStatus', status: 'status.nope' }])).toThrow(/unknown status/);
  });
  it('rejects a dash with a non-positive speed or width, or a bad onPass', () => {
    expect(() => build([{ ...dash, speed: 0 }])).toThrow(/speed/);
    expect(() => build([{ ...dash, width: Number.NaN }])).toThrow(/width/);
    expect(() => build([{ ...dash, onPass: [{ type: 'applyStatus', status: 'status.nope' }] }])).toThrow(/unknown status/);
  });
});
