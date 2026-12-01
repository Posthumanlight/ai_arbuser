import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import type { StatusDef } from '../../data/statuses/types';
import type { AbilityDef } from '../abilities/types';
import type { UnitDef } from '../../data/units/types';
import { DUMMY_UNIT } from '../../data/units/dummy';
import { TRAINING_POST_UNIT } from '../../data/units/trainingPost';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { createEffectContext } from '../effects/context';
import type { DamageEffect, OriginKind } from '../effects/types';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import type { TriggerDef } from './types';

const MARK = 'status.test-mark';
const mark: StatusDef = { id: MARK, name: 'Mark', duration: 0.5, stacking: 'independent' };
const passive = (id: string, t: TriggerDef): StatusDef => ({ id, name: id, permanent: true, stacking: 'ignore', triggers: [t] });
const markTarget = { type: 'applyStatus', status: MARK, to: 'target' } as const;
const markSelf = { type: 'applyStatus', status: MARK, to: 'source' } as const;

const P = {
  dealt: passive('p.dealt', { on: 'onDamageDealt', effects: [markTarget] }),
  attackHit: passive('p.attackHit', { on: 'onAttackHit', effects: [markTarget] }),
  taken: passive('p.taken', { on: 'onDamageTaken', effects: [markTarget] }),
  cast: passive('p.cast', { on: 'onCast', effects: [markSelf] }),
  kill: passive('p.kill', { on: 'onKill', effects: [markSelf] }),
  ability: passive('p.ability', { on: 'onDamageDealt', filter: { originKind: 'ability' }, effects: [markTarget] }),
  enemy: passive('p.enemy', { on: 'onDamageDealt', filter: { otherTeam: 'enemy' }, effects: [markTarget] }),
  chance: passive('p.chance', { on: 'onDamageDealt', chance: 0.5, effects: [markTarget] }),
  icd: passive('p.icd', { on: 'onDamageDealt', internalCooldown: 1, effects: [markTarget] }),
  thorns: passive('p.thorns', { on: 'onDamageTaken', effects: [{ type: 'damage', damageType: 'true', amount: { base: 1 } }] }),
};
const pulse: StatusDef = {
  id: 'status.test-pulse',
  name: 'Pulse',
  duration: 1,
  stacking: 'refresh',
  periodic: { interval: 1, effects: [{ type: 'damage', damageType: 'true', amount: { base: 1 } }] },
};
const TIMED: AbilityDef = { id: 'ability.test-timed', targeting: { kind: 'none' }, range: { base: 0 }, cooldown: { base: 1 }, castTime: 0.5, effects: [] };
const CASTER: UnitDef = { ...DUMMY_UNIT, id: 'unit.test-caster', abilities: { Q: TIMED.id } };
const P1 = 'p1' as PlayerId;

interface Rig {
  t: TestWorld;
  a: EntityId;
  ally: EntityId;
  b: EntityId;
}

function rig(seed = 1, heroDef = DUMMY_UNIT.id): Rig {
  const t = createTestWorld({
    seed,
    combat: false,
    units: [TRAINING_POST_UNIT, CASTER],
    abilities: [TIMED],
    statuses: [mark, pulse, ...Object.values(P)],
  });
  const a = t.spawn({ x: 0, y: 0 }, { owner: P1, defId: heroDef });
  const ally = t.spawn({ x: 0, y: 5 });
  const b = t.sim.spawnUnit(TRAINING_POST_UNIT.id, { at: { x: 4, y: 0 }, zone: 'arena', team: 'enemies' });
  t.step();
  return { t, a, ally, b };
}

const give = (t: TestWorld, e: EntityId, statusId: string) =>
  t.sim.services.statuses.apply(e, statusId, createEffectContext(t.sim.world, t.sim.stats, e, { kind: 'item', id: 'item.test' }, 1), t.sim.tick)!;

const hit = (t: TestWorld, from: EntityId, to: EntityId, o: { kind?: OriginKind; isAttack?: boolean; amount?: number } = {}) => {
  const def: DamageEffect = { type: 'damage', damageType: 'true', amount: { base: o.amount ?? 1 }, ...(o.isAttack ? { isAttack: true } : {}) };
  t.sim.services.effects.enqueue(def, createEffectContext(t.sim.world, t.sim.stats, from, { kind: o.kind ?? 'ability', id: 'ability.test' }, 1, { target: to }));
};

function run(t: TestWorld, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}
const marks = (evs: SimEvent[]) => evs.filter((e): e is Extract<SimEvent, { type: 'statusApplied' }> => e.type === 'statusApplied' && e.statusId === MARK);

describe('trigger fire points', () => {
  it('onDamageDealt fires once per hit with ctx.target = the damaged unit', () => {
    const { t, a, b } = rig();
    give(t, a, P.dealt.id);
    hit(t, a, b);
    const m = marks(run(t, 1));
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ unit: b, source: a });
  });

  it('onAttackHit fires for attacks only', () => {
    const { t, a, b } = rig();
    give(t, a, P.attackHit.id);
    hit(t, a, b, { kind: 'attack', isAttack: true });
    hit(t, a, b, { kind: 'ability' });
    expect(marks(run(t, 1))).toHaveLength(1);
  });

  it('onDamageTaken fires on the victim, targeting the attacker', () => {
    const { t, a, b } = rig();
    give(t, b, P.taken.id);
    hit(t, a, b);
    const m = marks(run(t, 1));
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ unit: a, source: b });
  });

  it('onCast fires on cast completion (instant)', () => {
    const { t, a } = rig();
    give(t, a, P.cast.id);
    t.intent(P1, { type: 'cast', slot: 'Q', x: 4, y: 0 });
    const m = marks(run(t, 2));
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ unit: a, source: a });
  });

  it('onCast fires on cast completion (timed), only when the cast time ends', () => {
    const { t, a } = rig(1, CASTER.id);
    give(t, a, P.cast.id);
    t.intent(P1, { type: 'cast', slot: 'Q', x: 1, y: 0 });
    expect(marks(run(t, 5))).toHaveLength(0);
    expect(marks(run(t, 10))).toHaveLength(1);
  });

  it('onKill fires once per kill (its effects resolve in the next effects phase)', () => {
    const { t, a, b } = rig();
    give(t, a, P.kill.id);
    hit(t, a, b, { amount: 1e6 });
    const m = marks(run(t, 3));
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ unit: a, source: a });
  });
});

describe('trigger filters, chance and cooldown', () => {
  it("originKind 'ability' ignores attacks and status pulses", () => {
    const { t, a, b } = rig();
    give(t, a, P.ability.id);
    hit(t, a, b, { kind: 'ability' });
    hit(t, a, b, { kind: 'attack', isAttack: true });
    t.sim.services.statuses.apply(b, pulse.id, createEffectContext(t.sim.world, t.sim.stats, a, { kind: 'ability', id: 'ability.x' }, 1, { target: b }), t.sim.tick);
    const evs = run(t, 25);
    expect(evs.filter((e) => e.type === 'damageDealt')).toHaveLength(3);
    expect(marks(evs)).toHaveLength(1);
  });

  it('otherTeam enemy ignores allies', () => {
    const { t, a, ally, b } = rig();
    give(t, a, P.enemy.id);
    hit(t, a, ally);
    hit(t, a, b);
    const m = marks(run(t, 1));
    expect(m.map((e) => e.unit)).toEqual([b]);
  });

  it('chance 0.5 is deterministic per seed', () => {
    const procs = (seed: number) => {
      const { t, a, b } = rig(seed);
      give(t, a, P.chance.id);
      let n = 0;
      for (let i = 0; i < 20; i++) {
        hit(t, a, b);
        n += marks(run(t, 1)).length;
      }
      return n;
    };
    const first = procs(7);
    expect(procs(7)).toBe(first);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(20);
  });

  it('internalCooldown 1 s blocks a second proc within 20 ticks', () => {
    const { t, a, b } = rig();
    give(t, a, P.icd.id);
    let n = 0;
    for (let i = 0; i < 20; i++) {
      hit(t, a, b);
      n += marks(run(t, 1)).length;
    }
    expect(n).toBe(1);
    hit(t, a, b);
    expect(marks(run(t, 1))).toHaveLength(1);
  });
});

describe('trigger guards and lifecycle', () => {
  it('two thorns units do not ping-pong', () => {
    const { t, a, b } = rig();
    give(t, a, P.thorns.id);
    give(t, b, P.thorns.id);
    const skipped = t.sim.services.effects.depthSkipped;
    hit(t, a, b);
    const dmg = run(t, 1).filter((e) => e.type === 'damageDealt');
    // a→b, b's thorns → a, a's thorns → b; b's thorns is already in the trace: stop.
    expect(dmg.map((e) => (e.type === 'damageDealt' ? [e.source, e.target] : []))).toEqual([
      [a, b],
      [b, a],
      [a, b],
    ]);
    expect(t.sim.services.effects.depthSkipped).toBe(skipped);
  });

  it('no fire after unregister; effects already enqueued still resolve', () => {
    const { t, a, b } = rig();
    give(t, a, P.dealt.id);
    const cause = createEffectContext(t.sim.world, t.sim.stats, a, { kind: 'ability', id: 'ability.x' }, 1, { target: b });
    t.sim.services.triggers.fire('onDamageDealt', a, b, cause, { damageType: 'true', isAttack: false });
    t.sim.services.statuses.removeStatus(a, P.dealt.id, 'removed');
    t.sim.services.triggers.fire('onDamageDealt', a, b, cause, { damageType: 'true', isAttack: false });
    expect(marks(run(t, 1))).toHaveLength(1);
    hit(t, a, b);
    expect(marks(run(t, 1))).toHaveLength(0);
  });

  it('damageDealt carries origin and trace (Arc Bolt hit)', () => {
    const { t, b } = rig();
    t.intent(P1, { type: 'cast', slot: 'Q', x: 4, y: 0 });
    const d = run(t, 20).find((e) => e.type === 'damageDealt' && e.target === b);
    expect(d).toMatchObject({ origin: 'ability:ability.arc-bolt', trace: 'ability:ability.arc-bolt' });
  });
});
