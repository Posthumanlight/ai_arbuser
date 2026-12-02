import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { AbilitySet } from '../../sim/abilities/abilitySet';
import { AttackState } from '../../sim/combat/autoAttack';
import { Collider, Dead, Health, Position } from '../../sim/components/core';
import { createEffectContext } from '../../sim/effects/context';
import type { SimEvent } from '../../sim/events';
import type { PlayerId } from '../../sim/intents/types';
import { CcFlags } from '../../sim/status/ccFlags';
import { Statuses } from '../../sim/status/statuses';
import { RESPAWN_SECONDS } from '../combat';
import { CHASER_UNIT } from '../units/chaser';
import { DUMMY_UNIT } from '../units/dummy';
import type { UnitDef } from '../units/types';
import { INNAE_BLOOD_HUNT, INNAE_EVISCERATION, INNAE_FLAY, INNAE_UNIT, INNAE_VIVISECTION } from './innae';

/**
 * Milestone M7 acceptance 7: Innae's kit, played through the real cast/attack/status pipeline (data only).
 * Targets are armorless posts with lots of HP, so a hit removes exactly its Scalar amount.
 */
const P = 'p' as PlayerId;
const ENEMY_PLAYER = 'e' as PlayerId;
const AD = 58; // her base attack damage (level 1)
const POST: UnitDef = { ...CHASER_UNIT, id: 'unit.t7-post', brain: undefined, attack: undefined, stats: { base: { ...CHASER_UNIT.stats.base, maxHp: 5000, armor: 0 } } };

const Q_HIT = 30 + 8 * 1 + 0.9 * AD;
const W_HIT = 25 + 6 * 1 + 0.7 * AD;
const FLAY_BONUS = 20 + 5 * 1 + 0.6 * AD;

const Q_ORIGIN = `ability:${INNAE_EVISCERATION.id}`;
const W_ORIGIN = `ability:${INNAE_VIVISECTION.id}`;
const FLAY_ORIGIN = 'trigger:innae.flay';
const ATTACK_ORIGIN = 'attack:melee';
const R_TRACE = `ability:${INNAE_BLOOD_HUNT.id} > status:innae.blood-hunt`;

type Ev = { tick: number; e: SimEvent };
type Dealt = Extract<SimEvent, { type: 'damageDealt' }>;

function rig(at = { x: 0, y: 0 }): { t: TestWorld; innae: EntityId } {
  const t = createTestWorld({ units: [INNAE_UNIT, POST], map: OPEN_ARENA_MAP });
  const innae = t.spawn(at, { owner: P, defId: INNAE_UNIT.id });
  t.step();
  return { t, innae };
}
const post = (t: TestWorld, x: number, y: number): EntityId => t.sim.spawnUnit(POST.id, { at: { x, y }, zone: 'arena', team: 'enemies' });
function run(t: TestWorld, n: number): Ev[] {
  const out: Ev[] = [];
  for (let i = 0; i < n; i++) {
    const r = t.sim.step(t.drain());
    for (const e of r.events) out.push({ tick: r.tick, e });
  }
  return out;
}
/** Steps until `stop` holds for an event of a step (at most `max` steps); returns every event seen. */
function runUntil(t: TestWorld, stop: (x: Ev) => boolean, max = 100): Ev[] {
  const out: Ev[] = [];
  for (let i = 0; i < max; i++) {
    const evs = run(t, 1);
    out.push(...evs);
    if (evs.some(stop)) return out;
  }
  throw new Error('runUntil: condition never met');
}
const cast = (t: TestWorld, slot: 'Q' | 'W' | 'E' | 'R', x: number, y: number, player = P) => t.intent(player, { type: 'cast', slot, x, y });
const dealt = (evs: Ev[]) => evs.filter((x): x is { tick: number; e: Dealt } => x.e.type === 'damageDealt');
const byOrigin = (evs: Ev[], origin: string) => dealt(evs).filter((x) => x.e.origin === origin);
const rejections = (evs: Ev[]) => evs.flatMap((x) => (x.e.type === 'castRejected' ? [x.e.reason] : []));
const qReadyAt = (t: TestWorld, e: EntityId): number => t.sim.world.getOrThrow(e, AbilitySet).slots.Q!.readyAt;
const holds = (t: TestWorld, e: EntityId, statusId: string): boolean => t.sim.world.getOrThrow(e, Statuses).list.some((s) => s.statusId === statusId);
const isHit = (innae: EntityId) => (x: Ev) => x.e.type === 'damageDealt' && x.e.source === innae && x.e.origin === ATTACK_ORIGIN;
const flayRemovals = (evs: Ev[]) => evs.filter((x) => x.e.type === 'statusRemoved' && x.e.statusId === 'innae.flay');

/** Puts Q on cooldown with a short dash west (nothing in the way); returns her position after it. */
function qOnCooldown(t: TestWorld, innae: EntityId): { x: number; y: number } {
  const p = t.pos(innae);
  cast(t, 'Q', p.x - 3, p.y);
  run(t, 10);
  expect(qReadyAt(t, innae)).toBeGreaterThan(t.sim.tick);
  return t.pos(innae);
}
function levelTo(t: TestWorld, level: number): void {
  while (t.sim.progress.teamLevel('team1') < level) t.sim.progress.grantTeamXp('team1', t.sim.progress.xpToLevelUp('team1'));
  t.step(); // heroes' stats recompute with the new growth
}

describe('Innae Q Evisceration (dash)', () => {
  it('hits a line of 3 once each for 30 + 8/level + 0.9 AD, stopping at range 6', () => {
    const { t, innae } = rig();
    const line = [post(t, 1.5, 0), post(t, 3, 0), post(t, 4.5, 0)];
    cast(t, 'Q', 20, 0); // beyond range: clamped to 6
    const evs = run(t, 20);
    const hits = byOrigin(evs, Q_ORIGIN);
    expect(hits.map((x) => x.e.target).sort()).toEqual([...line].sort());
    for (const h of hits) expect(h.e.amount).toBeCloseTo(Q_HIT, 4);
    expect(t.pos(innae).x).toBeCloseTo(6, 1);
    const q = t.sim.world.getOrThrow(innae, AbilitySet).slots.Q!;
    expect(q.readyAt - q.startedAt).toBe(160);
  });

  it('hit width is her radius + 0.3 on each side of the path (a body overlapping it counts)', () => {
    const { t } = rig();
    const pad = INNAE_UNIT.radius + 0.3 + POST.radius;
    const inside = post(t, 3, pad - 0.1);
    const outside = post(t, 3, -(pad + 0.1));
    cast(t, 'Q', 6, 0);
    const targets = byOrigin(run(t, 20), Q_ORIGIN).map((x) => x.e.target);
    expect(targets).toEqual([inside]);
    expect(targets).not.toContain(outside);
  });
});

describe('Innae W Vivisection (cone)', () => {
  /** Q on cooldown, then `n` posts in the 60° cone east of her, plus one behind her; W cast east. */
  function wScenario(n: number): { evs: Ev[]; cut: number; inCone: EntityId[]; behind: EntityId } {
    const { t, innae } = rig();
    const h = qOnCooldown(t, innae);
    const offsets = [
      [2, 0],
      [3, 0.5],
      [3, -0.5],
      [2, 1],
      [2, -1],
    ] as const;
    const inCone = offsets.slice(0, n).map(([dx, dy]) => post(t, h.x + dx, h.y + dy));
    const behind = post(t, h.x - 2, h.y);
    t.step();
    const before = qReadyAt(t, innae);
    cast(t, 'W', h.x + 4, h.y);
    const evs = run(t, 1);
    return { evs, cut: before - qReadyAt(t, innae), inCone, behind };
  }

  it('5 enemies in the cone: all are hit, and Q\'s cooldown drops by exactly 3 s (max 3 counted)', () => {
    const { evs, cut, inCone, behind } = wScenario(5);
    const hits = byOrigin(evs, W_ORIGIN);
    expect(hits.map((x) => x.e.target).sort()).toEqual([...inCone].sort());
    expect(hits.map((x) => x.e.target)).not.toContain(behind);
    for (const h of hits) expect(h.e.amount).toBeCloseTo(W_HIT, 4);
    expect(cut).toBe(60);
  });

  it('2 enemies in the cone cut Q by 2 s', () => {
    const { evs, cut } = wScenario(2);
    expect(byOrigin(evs, W_ORIGIN)).toHaveLength(2);
    expect(cut).toBe(40);
  });
});

describe('Innae E Flay (empowered auto)', () => {
  /** Q on cooldown, a post in melee range, and her first auto-attack hit on it. */
  function flayRig() {
    const { t, innae } = rig();
    const h = qOnCooldown(t, innae);
    const target = post(t, h.x + 1.5, h.y);
    const first = runUntil(t, isHit(innae));
    const h1 = first.filter(isHit(innae))[0]!.tick;
    return { t, innae, target, h1 };
  }

  it('resets the attack timer; the next hit adds 20 + 5/level + 0.6 AD, cuts Q by 2 s, and consumes the status', () => {
    const { t, innae, target, h1 } = flayRig();
    const period = 20 / 0.85; // her swing period in ticks
    cast(t, 'E', 0, 0);
    let qBefore = qReadyAt(t, innae);
    const evs = run(t, 1); // tick h1 + 1: E resolves (reset + status), Q untouched
    expect(qReadyAt(t, innae)).toBe(qBefore);
    expect(holds(t, innae, 'innae.flay')).toBe(true);
    qBefore = qReadyAt(t, innae);
    evs.push(...runUntil(t, isHit(innae)));
    const h2 = evs.filter(isHit(innae))[0]!.tick;
    // Reset: the next swing starts the tick after E (not at the end of recovery) and hits after one windup.
    expect(h2).toBe(h1 + 2 + Math.ceil(period * INNAE_UNIT.attack!.windupFrac));
    expect(h2).toBeLessThan(h1 + Math.floor(period));
    const bonus = byOrigin(evs, FLAY_ORIGIN);
    expect(bonus).toHaveLength(1);
    expect(bonus[0]!.tick).toBe(h2);
    expect(bonus[0]!.e.target).toBe(target);
    expect(bonus[0]!.e.amount).toBeCloseTo(FLAY_BONUS, 4);
    expect(bonus[0]!.e.trace).toBe(`${ATTACK_ORIGIN} > ${FLAY_ORIGIN}`);
    expect(qBefore - qReadyAt(t, innae)).toBe(40);
    expect(flayRemovals(evs).map((x) => (x.e as { reason: string }).reason)).toEqual(['removed']);
    expect(holds(t, innae, 'innae.flay')).toBe(false);
    // The following autos are plain.
    const later = run(t, 60);
    expect(byOrigin(later, ATTACK_ORIGIN).length).toBeGreaterThan(1);
    expect(byOrigin(later, FLAY_ORIGIN)).toHaveLength(0);
  });

  it('the bonus is attack-rooted: it heals her by lifesteal, never by Ravenous (ability vamp)', () => {
    const { t, innae, h1 } = flayRig();
    t.sim.stats.addModifier(innae, { stat: 'lifesteal', op: 'flat', value: 0.2, source: 'test' });
    t.sim.stats.addModifier(innae, { stat: 'hpRegen', op: 'flat', value: -INNAE_UNIT.stats.base.hpRegen!, source: 'test' });
    t.sim.world.getOrThrow(innae, Health).hp = 100; // room to heal
    cast(t, 'E', 0, 0);
    const evs = run(t, 1);
    expect(t.sim.tick).toBe(h1 + 1);
    evs.push(...runUntil(t, isHit(innae)));
    const bonus = byOrigin(evs, FLAY_ORIGIN)[0]!;
    const heals = evs.filter((x): x is { tick: number; e: Extract<SimEvent, { type: 'healed' }> } => x.e.type === 'healed' && x.e.target === innae);
    const bonusHeals = heals.filter((x) => x.e.trace.startsWith(`${ATTACK_ORIGIN} > ${FLAY_ORIGIN}`));
    expect(bonusHeals.map((x) => x.e.trace)).toEqual([`${ATTACK_ORIGIN} > ${FLAY_ORIGIN} > vamp:lifesteal`]);
    expect(bonusHeals[0]!.e.amount).toBeCloseTo(0.2 * bonus.e.amount, 3);
    expect(heals.some((x) => x.e.origin === 'vamp:abilityVamp')).toBe(false);
  });

  it('unused, the status expires after 5 s without a bonus', () => {
    const { t, innae } = rig();
    cast(t, 'E', 0, 0);
    const evs = run(t, 110);
    const applied = evs.find((x) => x.e.type === 'statusApplied' && x.e.statusId === 'innae.flay')!;
    const removed = flayRemovals(evs);
    expect(removed).toHaveLength(1);
    expect((removed[0]!.e as { reason: string }).reason).toBe('expired');
    expect(removed[0]!.tick).toBe(applied.tick + 100);
    expect(byOrigin(evs, FLAY_ORIGIN)).toHaveLength(0);
    expect(holds(t, innae, 'innae.flay')).toBe(false);
  });

  it('an empowered auto that kills its target consumes the status once and cuts Q once (Review Focus 4)', () => {
    const { t, innae, target } = flayRig();
    t.sim.world.getOrThrow(target, Health).hp = 1; // the empowered hit is lethal
    cast(t, 'E', 0, 0);
    run(t, 1);
    const qBefore = qReadyAt(t, innae);
    const evs = runUntil(t, isHit(innae));
    const killTick = evs.filter(isHit(innae))[0]!.tick;
    evs.push(...run(t, 120));
    expect(evs.filter((x) => x.e.type === 'unitDied' && x.e.unit === target).map((x) => x.tick)).toEqual([killTick]);
    // The bonus resolves at most once (the target is already dying, so it removes nothing and emits nothing).
    expect(byOrigin(evs, FLAY_ORIGIN).length).toBeLessThanOrEqual(1);
    // Consumed by that hit (not left to expire), exactly once.
    expect(flayRemovals(evs).map((x) => [x.tick, (x.e as { reason: string }).reason])).toEqual([[killTick, 'removed']]);
    expect(qBefore - qReadyAt(t, innae)).toBe(40);
    expect(holds(t, innae, 'innae.flay')).toBe(false);
  });
});

describe('Innae R Blood Hunt', () => {
  it('is locked below team level 5', () => {
    const { t } = rig();
    cast(t, 'R', 0, 0);
    expect(rejections(run(t, 1))).toEqual(['locked']);
  });

  it('8 pulses over 4 s for 15 + 4/level + 0.35 AD to enemies within 3; untargetable for her whole duration', () => {
    const { t, innae } = rig();
    levelTo(t, 5);
    const near = [post(t, 2, 0), post(t, 0, -2.5)];
    const far = post(t, 4.5, 0);
    t.step();
    cast(t, 'R', 0, 0);
    const castEvs = run(t, 1);
    const T = t.sim.tick;
    expect(castEvs.some((x) => x.e.type === 'castCompleted' && x.e.abilityId === INNAE_BLOOD_HUNT.id)).toBe(true);
    const flags: { tick: number; targetable: boolean; phasing: boolean }[] = [];
    const evs: Ev[] = [];
    for (let i = 0; i < 90; i++) {
      evs.push(...run(t, 1));
      const f = t.sim.world.getOrThrow(innae, CcFlags);
      flags.push({ tick: t.sim.tick, targetable: f.targetable, phasing: f.phasing });
    }
    const ad5 = AD + 4 * 4;
    const pulse = 15 + 4 * 5 + 0.35 * ad5;
    const pulses = dealt(evs).filter((x) => x.e.trace === R_TRACE);
    for (const e of near) {
      const mine = pulses.filter((x) => x.e.target === e);
      expect(mine.map((x) => x.tick)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((k) => T + 10 * k));
      for (const m of mine) expect(m.e.amount).toBeCloseTo(pulse, 4);
    }
    expect(pulses.filter((x) => x.e.target === far)).toHaveLength(0);
    // Flags fold one tick after the cast and clear on the expiry tick (T + 80).
    for (const f of flags) {
      const on = f.tick >= T + 1 && f.tick < T + 80;
      expect({ tick: f.tick, targetable: f.targetable, phasing: f.phasing }).toEqual({ tick: f.tick, targetable: !on, phasing: on });
    }
    const r = t.sim.world.getOrThrow(innae, AbilitySet).slots.R!;
    expect(r.readyAt - r.startedAt).toBe(1200);
  });

  it('enemy creeps drop her, enemy skillshots pass through her, and a DoT already on her keeps ticking', () => {
    const { t, innae } = rig();
    levelTo(t, 5);
    const creep = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: 1.3, y: 0 }, zone: 'arena', team: 'enemies' });
    const rival = t.spawn({ x: -7, y: 0 }, { owner: ENEMY_PLAYER, team: 'team2', defId: DUMMY_UNIT.id });
    t.sim.stats.addModifier(creep, { stat: 'maxHp', op: 'flat', value: 100_000, source: 'test' }); // outlives the pulses
    t.sim.stats.addModifier(innae, { stat: 'maxHp', op: 'flat', value: 100_000, source: 'test' }); // outlives the creep
    t.step();
    // The creep engages her (its attacks land), and a burn from the rival sits on her.
    const before = runUntil(t, (x) => x.e.type === 'damageDealt' && x.e.target === innae && x.e.origin === ATTACK_ORIGIN, 60);
    expect(byOrigin(before, ATTACK_ORIGIN).some((x) => x.e.source === creep)).toBe(true);
    const burnCtx = createEffectContext(t.sim.world, t.sim.stats, rival, { kind: 'ability', id: 'test.burn' }, 1);
    t.sim.services.statuses.apply(innae, 'status.cinder-burn', burnCtx, t.sim.tick);
    cast(t, 'R', 0, 0);
    run(t, 1); // tick T: R resolves
    run(t, 1); // T + 1: flags fold
    cast(t, 'Q', t.pos(innae).x, t.pos(innae).y, ENEMY_PLAYER); // Arc Bolt straight at her
    const during = run(t, 78); // through T + 79
    const onHer = dealt(during).filter((x) => x.e.target === innae);
    expect(onHer.filter((x) => x.e.origin === ATTACK_ORIGIN)).toHaveLength(0);
    expect(onHer.filter((x) => x.e.origin === 'ability:ability.arc-bolt')).toHaveLength(0);
    expect(onHer.filter((x) => x.e.origin === 'status:status.cinder-burn').length).toBeGreaterThanOrEqual(3);
    expect(t.sim.world.getOrThrow(creep, AttackState).target).not.toBe(innae);
  });

  it('she phases through units while it lasts and stands on a free spot when it ends', () => {
    const { t, innae } = rig();
    levelTo(t, 5);
    const blocker = post(t, 2, 0);
    t.step();
    cast(t, 'R', 0, 0);
    run(t, 2); // the phasing flag is on
    t.intent(P, { type: 'moveTo', x: 4, y: 0 });
    const touch = INNAE_UNIT.radius + POST.radius;
    let closest = Infinity;
    for (let i = 0; i < 40; i++) {
      run(t, 1);
      const a = t.pos(innae);
      const b = t.sim.world.getOrThrow(blocker, Position);
      closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y));
    }
    expect(closest).toBeLessThan(touch - 0.3); // walked through the post's body
    // Stand inside the post when R ends: the end puts her on the nearest free spot.
    const b = t.sim.world.getOrThrow(blocker, Position);
    const me = t.sim.world.getOrThrow(innae, Position);
    me.x = b.x;
    me.y = b.y + 0.1;
    run(t, 60);
    expect(t.sim.world.getOrThrow(innae, CcFlags).phasing).toBe(false);
    const a = t.pos(innae);
    const r = t.sim.world.getOrThrow(blocker, Collider).radius + INNAE_UNIT.radius;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(r - 1e-6);
  });
});

describe('Innae P Ravenous (passive)', () => {
  it('is held from spawn (trace passive:unit.innae) and gives 10% ability vamp at full HP', () => {
    const t = createTestWorld({ units: [INNAE_UNIT, POST], map: OPEN_ARENA_MAP });
    const innae = t.spawn({ x: 0, y: 0 }, { owner: P, defId: INNAE_UNIT.id });
    const evs = run(t, 1);
    const applied = evs.find((x) => x.e.type === 'statusApplied' && x.e.statusId === 'innae.ravenous');
    expect(applied && applied.e.type === 'statusApplied' ? applied.e.trace : '').toBe('passive:unit.innae');
    expect(holds(t, innae, 'innae.ravenous')).toBe(true);
    expect(t.sim.stats.get(innae, 'abilityVamp')).toBeCloseTo(0.1, 6);
  });

  it('at 25% HP, ability damage heals 32.5% of it', () => {
    const { t, innae } = rig();
    t.sim.stats.addModifier(innae, { stat: 'hpRegen', op: 'flat', value: -INNAE_UNIT.stats.base.hpRegen!, source: 'test' }); // HP stays put
    t.step();
    const target = post(t, 2, 0);
    const max = t.sim.stats.get(innae, 'maxHp');
    t.sim.world.getOrThrow(innae, Health).hp = 0.25 * max;
    run(t, 2); // status phase re-evaluates, stats phase recomputes
    expect(t.sim.stats.get(innae, 'abilityVamp')).toBeCloseTo(0.325, 6);
    cast(t, 'W', 4, 0);
    const evs = run(t, 1);
    const hit = byOrigin(evs, W_ORIGIN).find((x) => x.e.target === target)!;
    const heal = evs.find((x) => x.e.type === 'healed' && x.e.target === innae);
    expect(heal && heal.e.type === 'healed' ? heal.e.trace : '').toBe(`${W_ORIGIN} > vamp:abilityVamp`);
    expect(heal && heal.e.type === 'healed' ? heal.e.amount : 0).toBeCloseTo(0.325 * hit.e.amount, 4);
  });

  it('R pulses are ability damage: Ravenous heals from them', () => {
    const { t, innae } = rig();
    levelTo(t, 5);
    const target = post(t, 2, 0);
    t.sim.world.getOrThrow(innae, Health).hp = 0.5 * t.sim.stats.get(innae, 'maxHp');
    run(t, 2);
    cast(t, 'R', 0, 0);
    const evs = run(t, 12); // through the first pulse
    const pulse = dealt(evs).find((x) => x.e.trace === R_TRACE && x.e.target === target)!;
    const heal = evs.find((x) => x.tick === pulse.tick && x.e.type === 'healed' && x.e.target === innae);
    expect(heal && heal.e.type === 'healed' ? heal.e.trace : '').toBe(`${R_TRACE} > vamp:abilityVamp`);
    // About half her HP is missing (regen added a little): ability vamp ≈ 0.10 + 0.30 × 0.5 = 25%.
    expect(heal && heal.e.type === 'healed' ? heal.e.amount : 0).toBeCloseTo(0.25 * pulse.e.amount, 0);
  });

  it('survives death and revive', () => {
    const { t, innae } = rig();
    const killer = post(t, 5, 5);
    t.sim.services.effects.enqueue(
      { type: 'damage', damageType: 'true', amount: { base: 100_000 } },
      createEffectContext(t.sim.world, t.sim.stats, killer, { kind: 'attack', id: 'test' }, 1, { target: innae }),
    );
    run(t, 1);
    expect(t.sim.world.has(innae, Dead)).toBe(true);
    expect(holds(t, innae, 'innae.ravenous')).toBe(true);
    run(t, RESPAWN_SECONDS * 20 + 5);
    expect(t.sim.world.has(innae, Dead)).toBe(false);
    expect(holds(t, innae, 'innae.ravenous')).toBe(true);
    expect(t.sim.world.getOrThrow(innae, Statuses).list.filter((s) => s.statusId === 'innae.ravenous')).toHaveLength(1);
    expect(t.sim.stats.get(innae, 'abilityVamp')).toBeCloseTo(0.1, 6);
  });
});

describe('Innae kit is data on generic systems', () => {
  it('her slots name her abilities; the passive slot P is never castable', () => {
    const { t, innae } = rig();
    expect(t.sim.world.getOrThrow(innae, AbilitySet).slots.P).toBeUndefined();
    t.intent(P, { type: 'cast', slot: 'P', x: 0, y: 0 });
    expect(rejections(run(t, 1))).toEqual(['noAbility']);
    expect(INNAE_UNIT.abilities).toEqual({ Q: INNAE_EVISCERATION.id, W: INNAE_VIVISECTION.id, E: INNAE_FLAY.id, R: INNAE_BLOOD_HUNT.id });
  });
});
