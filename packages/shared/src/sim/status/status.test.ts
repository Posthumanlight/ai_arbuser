import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import type { StatusDef } from '../../data/statuses/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Dead, Modifiers } from '../components/core';
import { createEffectContext, deriveContext, formatTrace } from '../effects/context';
import type { SimEvent } from '../events';
import { Statuses } from './statuses';

const pulse: StatusDef = {
  id: 'status.test-pulse',
  name: 'Pulse',
  duration: 5,
  stacking: 'refresh',
  periodic: { interval: 1, effects: [{ type: 'damage', damageType: 'true', amount: { base: 1 } }] },
};
const indep: StatusDef = { ...pulse, id: 'status.test-indep', stacking: 'independent' };
const ign: StatusDef = { ...pulse, id: 'status.test-ignore', stacking: 'ignore' };
const perSrc: StatusDef = { ...pulse, id: 'status.test-persource', perSource: true };
const armor: StatusDef = { id: 'status.test-armor', name: 'Armor', duration: 1, stacking: 'refresh', modifiers: [{ stat: 'armor', op: 'flat', value: 10 }] };
const forever: StatusDef = { id: 'status.test-forever', name: 'Forever', permanent: true, stacking: 'ignore' };
const marker: StatusDef = { id: 'status.test-marker', name: 'Marker', duration: 0.5, stacking: 'independent' };
const chain: StatusDef = {
  id: 'status.test-chain',
  name: 'Chain',
  duration: 1,
  stacking: 'refresh',
  periodic: { interval: 1, effects: [{ type: 'applyStatus', status: 'status.test-marker', to: 'target' }] },
};
const STATUSES = [pulse, indep, ign, perSrc, armor, forever, marker, chain];

function setup(): { t: TestWorld; a: EntityId; b: EntityId; c: EntityId } {
  const t = createTestWorld({ combat: false, statuses: STATUSES });
  const a = t.spawn({ x: 0, y: 0 });
  const b = t.spawn({ x: 6, y: 0 });
  const c = t.spawn({ x: -6, y: 0 });
  t.step();
  return { t, a, b, c };
}

const apply = (t: TestWorld, source: EntityId, target: EntityId, id: string) =>
  t.sim.services.statuses.apply(target, id, createEffectContext(t.sim.world, t.sim.stats, source, { kind: 'ability', id: 'ability.test' }, 1, { target }), t.sim.tick);

/** Lethal true damage from a to b, resolved in the next step's effects phase. */
const kill = (t: TestWorld, a: EntityId, b: EntityId) =>
  t.sim.services.effects.enqueue({ type: 'damage', damageType: 'true', amount: { base: 1e6 } }, createEffectContext(t.sim.world, t.sim.stats, a, { kind: 'ability', id: 'ability.kill' }, 1, { target: b }));

/** Steps n ticks, returning every event with the tick it happened in. */
function run(t: TestWorld, n: number): { tick: number; e: SimEvent }[] {
  const out: { tick: number; e: SimEvent }[] = [];
  for (let i = 0; i < n; i++) {
    const r = t.sim.step(t.drain());
    for (const e of r.events) out.push({ tick: r.tick, e });
  }
  return out;
}
const pulsesOn = (evs: { tick: number; e: SimEvent }[], target: EntityId) =>
  evs.filter((x) => x.e.type === 'damageDealt' && x.e.target === target).map((x) => x.tick);

describe('StatusService policies', () => {
  it('pulse count is exact: 5 pulses over 5 s at a 1 s interval, at +20..+100 ticks', () => {
    const { t, a, b } = setup();
    const t0 = t.sim.tick;
    apply(t, a, b, pulse.id);
    const ticks = pulsesOn(run(t, 140), b);
    expect(ticks).toEqual([20, 40, 60, 80, 100].map((d) => t0 + d));
    expect(t.sim.world.getOrThrow(b, Statuses).list).toHaveLength(0);
  });

  it('refresh resets expiry and keeps the pulse rhythm', () => {
    const { t, a, b } = setup();
    const t0 = t.sim.tick;
    apply(t, a, b, pulse.id);
    run(t, 30);
    const inst = apply(t, a, b, pulse.id)!;
    expect(inst.expiresAt).toBe(t0 + 30 + 100);
    expect(t.sim.world.getOrThrow(b, Statuses).list).toHaveLength(1);
    const ticks = pulsesOn(run(t, 140), b);
    expect(ticks).toEqual([40, 60, 80, 100, 120].map((d) => t0 + d));
  });

  it('independent creates a second instance', () => {
    const { t, a, b } = setup();
    apply(t, a, b, indep.id);
    apply(t, a, b, indep.id);
    expect(t.sim.world.getOrThrow(b, Statuses).list).toHaveLength(2);
  });

  it('ignore keeps the first instance unchanged', () => {
    const { t, a, b } = setup();
    const first = apply(t, a, b, ign.id)!;
    run(t, 10);
    const again = apply(t, a, b, ign.id)!;
    expect(again.instanceId).toBe(first.instanceId);
    expect(again.expiresAt).toBe(first.expiresAt);
  });

  it('perSource keeps one instance per applier', () => {
    const { t, a, b, c } = setup();
    apply(t, a, b, perSrc.id);
    apply(t, a, b, perSrc.id);
    apply(t, c, b, perSrc.id);
    const list = t.sim.world.getOrThrow(b, Statuses).list;
    expect(list).toHaveLength(2);
    expect(list.map((s) => s.source).sort()).toEqual([a, c].sort());
  });
});

describe('status modifiers and lifecycle', () => {
  it('modifiers are added under status:<id>:<statusId> and fully removed on expiry', () => {
    const { t, a, b } = setup();
    const base = t.sim.stats.get(b, 'armor');
    const inst = apply(t, a, b, armor.id)!;
    run(t, 1);
    expect(t.sim.stats.get(b, 'armor')).toBe(base + 10);
    expect(t.sim.world.getOrThrow(b, Modifiers).list.map((m) => m.source)).toEqual([`status:${inst.instanceId}:${armor.id}`]);
    const evs = run(t, 25);
    expect(t.sim.world.getOrThrow(b, Modifiers).list).toHaveLength(0);
    expect(t.sim.stats.get(b, 'armor')).toBe(base);
    expect(evs.some((x) => x.e.type === 'statusRemoved' && x.e.reason === 'expired')).toBe(true);
  });

  it('a permanent status survives hero death; a timed one is removed with reason death', () => {
    const { t, a, b } = setup();
    apply(t, a, b, forever.id);
    apply(t, a, b, pulse.id);
    kill(t, a, b);
    const evs = run(t, 1);
    expect(t.sim.world.has(b, Dead)).toBe(true);
    expect(t.sim.world.getOrThrow(b, Statuses).list.map((s) => s.statusId)).toEqual([forever.id]);
    expect(evs.some((x) => x.e.type === 'statusRemoved' && x.e.statusId === pulse.id && x.e.reason === 'death')).toBe(true);
  });

  it('no status lands on a Dead unit', () => {
    const { t, a, b } = setup();
    kill(t, a, b);
    run(t, 1);
    expect(apply(t, a, b, pulse.id)).toBeNull();
  });

  it('a pulse after its source despawned still damages and credits the source id', () => {
    const { t, a, b } = setup();
    apply(t, a, b, pulse.id);
    t.sim.despawn(a);
    const dmg = run(t, 25).filter((x) => x.e.type === 'damageDealt');
    expect(dmg).toHaveLength(1);
    expect(dmg[0]!.e).toMatchObject({ source: a, target: b, amount: 1 });
  });
});

describe('origin trace', () => {
  it('deriveContext appends to the trace and formatTrace joins with " > "', () => {
    const { t, a, b } = setup();
    const root = createEffectContext(t.sim.world, t.sim.stats, a, { kind: 'ability', id: 'ability.x' }, 1, { target: b });
    expect(root.trace).toEqual([{ kind: 'ability', id: 'ability.x' }]);
    const child = deriveContext(root, { kind: 'status', id: 'status.s', instance: 7 }, { target: b });
    expect(child.trace.map((s) => s.id)).toEqual(['ability.x', 'status.s']);
    expect(child.origin).toEqual({ kind: 'status', id: 'status.s', instance: 7 });
    expect(formatTrace(child.trace)).toBe('ability:ability.x > status:status.s');
  });

  it("a pulse's effects carry the chain: applied marker shows 'ability > status'", () => {
    const { t, a, b } = setup();
    apply(t, a, b, chain.id);
    const applied = run(t, 25).filter((x) => x.e.type === 'statusApplied' && x.e.statusId === marker.id);
    expect(applied).toHaveLength(1);
    expect(applied[0]!.e).toMatchObject({ unit: b, source: a, trace: 'ability:ability.test > status:status.test-chain' });
  });

  it('determinism: same seed and statuses give the same hash', () => {
    const hash = () => {
      const { t, a, b, c } = setup();
      apply(t, a, b, pulse.id);
      apply(t, c, b, perSrc.id);
      run(t, 60);
      return t.sim.stateHash();
    };
    expect(hash()).toBe(hash());
  });
});
