import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { CHASER_UNIT } from '../../data/units/chaser';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { UnitDef } from '../../data/units/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { createEffectContext } from '../effects/context';
import { Position } from '../components/core';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';

const P = 'p' as PlayerId;
/** Brainless target that can't hurt back (no attackDamage); armor 0 keeps hit counts simple. */
const TANK: UnitDef = { ...CHASER_UNIT, id: 'unit.tank', brain: undefined, stats: { base: { maxHp: 1_000_000, moveSpeed: 4 } } };
/** Brainless and fragile: two hero hits (50 each) kill it. */
const DOLL: UnitDef = { ...CHASER_UNIT, id: 'unit.doll', brain: undefined, stats: { base: { maxHp: 100, moveSpeed: 4 } } };
/** A hero that can fight its way out of a ring. */
const BRUTE: UnitDef = { ...DUMMY_UNIT, id: 'unit.brute', stats: { base: { ...DUMMY_UNIT.stats.base, attackDamage: 300, maxHp: 5000 } } };

function setup() {
  const t = createTestWorld({ units: [TANK, DOLL, BRUTE] });
  const enemy = (defId: string, x: number, y = 0): EntityId => t.sim.spawnUnit(defId, { at: { x, y }, zone: 'arena', team: 'enemies' });
  return { t, enemy };
}

/** Steps `n` ticks and returns every event. */
function run(t: TestWorld, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}

const hitsBy = (events: readonly SimEvent[], source: EntityId) =>
  events.filter((e): e is Extract<SimEvent, { type: 'damageDealt' }> => e.type === 'damageDealt' && e.source === source);

describe('AutoAttackSystem', () => {
  it('attack count over 10 s at attack speed 0.8 and 3.0 (fractional carry)', () => {
    for (const [extra, expected] of [
      [0, 8],
      [2.2, 30],
    ] as const) {
      const { t, enemy } = setup();
      const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
      if (extra > 0) t.sim.stats.addModifier(hero, { stat: 'attackSpeed', op: 'flat', value: extra, source: 'test' });
      t.step(); // recompute the attack speed before any swing starts
      enemy(TANK.id, 1.5);
      // Hits whose tick falls in [first hit, first hit + 200): exactly 10 s of attacking.
      const hitTicks: number[] = [];
      for (let i = 0; i < 260; i++) {
        const res = t.sim.step(t.drain());
        for (const _ of hitsBy(res.events, hero)) hitTicks.push(res.tick);
      }
      expect(hitTicks.length).toBeGreaterThan(0);
      const first = hitTicks[0]!;
      expect(hitTicks.filter((tk) => tk < first + 200)).toHaveLength(expected);
    }
  });

  it('moving during windup deals no damage; recovery cannot be skipped', () => {
    const { t, enemy } = setup();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const tank = enemy(TANK.id, 1.5);
    t.intent(P, { type: 'attack', target: tank });
    let started = false;
    for (let i = 0; i < 10 && !started; i++) started = t.sim.step(t.drain()).events.some((e) => e.type === 'attackStarted' && e.unit === hero);
    expect(started).toBe(true);
    t.intent(P, { type: 'moveDir', dx: -1, dy: 0 });
    expect(hitsBy(run(t, 30), hero)).toHaveLength(0);

    // Recovery: after a hit, stop + re-attack cannot bring the next hit forward.
    const { t: t2, enemy: enemy2 } = setup();
    const h2 = t2.spawn({ x: 0, y: 0 }, { owner: P });
    const tank2 = enemy2(TANK.id, 1.5);
    let hitTick = -1;
    for (let i = 0; i < 40 && hitTick < 0; i++) {
      const res = t2.sim.step(t2.drain());
      if (hitsBy(res.events, h2).length > 0) hitTick = res.tick;
    }
    t2.intent(P, { type: 'stop' });
    t2.intent(P, { type: 'attack', target: tank2 });
    let next = -1;
    for (let i = 0; i < 60 && next < 0; i++) {
      const res = t2.sim.step(t2.drain());
      if (hitsBy(res.events, h2).length > 0) next = res.tick;
    }
    expect(next - hitTick).toBeGreaterThanOrEqual(24); // period 25 ticks at 0.8/s (±1 for the fractional windup)
  });

  it('focus out of range is chased, then hit', () => {
    const { t, enemy } = setup();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const tank = enemy(TANK.id, 6);
    t.intent(P, { type: 'attack', target: tank });
    const hits = hitsBy(run(t, 40), hero);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.target).toBe(tank);
  });

  it('idle auto-acquire never moves the hero, and ignores enemies out of range', () => {
    const { t, enemy } = setup();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    enemy(TANK.id, 1.5);
    expect(hitsBy(run(t, 60), hero).length).toBeGreaterThan(0);
    expect(t.pos(hero)).toEqual({ x: 0, y: 0 });

    const { t: t2, enemy: enemy2 } = setup();
    const h2 = t2.spawn({ x: 0, y: 0 }, { owner: P });
    enemy2(TANK.id, 3); // surface 2.1 > attackRange 1.5
    expect(hitsBy(run(t2, 60), h2)).toHaveLength(0);
    expect(t2.pos(h2)).toEqual({ x: 0, y: 0 });
  });

  it('attack-move engages, then continues to the point', () => {
    const { t, enemy } = setup();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const doll = enemy(DOLL.id, 4);
    t.intent(P, { type: 'attackMove', x: 10, y: 0 });
    const events = run(t, 200);
    expect(events.some((e) => e.type === 'unitDied' && e.unit === doll)).toBe(true);
    expect(Math.hypot(t.pos(hero).x - 10, t.pos(hero).y)).toBeLessThan(0.6);
  });

  it('target dies during windup: no damage to it, attacker re-acquires', () => {
    const { t, enemy } = setup();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const a = enemy(TANK.id, 1.5, 0);
    const b = enemy(TANK.id, 0, 1.5);
    t.intent(P, { type: 'attack', target: a });
    let started = false;
    for (let i = 0; i < 10 && !started; i++) started = t.sim.step(t.drain()).events.some((e) => e.type === 'attackStarted' && e.unit === hero);
    t.sim.services.effects.enqueue(
      { type: 'damage', damageType: 'true', amount: { base: 10_000_000 } },
      createEffectContext(t.sim.world, t.sim.stats, b, { kind: 'attack', id: 'test' }, 1, { target: a }),
    );
    const hits = hitsBy(run(t, 60), hero);
    expect(hits.some((h) => h.target === a)).toBe(false);
    expect(hits.some((h) => h.target === b)).toBe(true);
  });

  it('8 chasers kill an idle hero, and it respawns', () => {
    const { t } = setup();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: Math.cos(a) * 6, y: Math.sin(a) * 6 }, zone: 'arena', team: 'enemies' });
    }
    const events = run(t, 600);
    const died = events.findIndex((e) => e.type === 'unitDied' && e.unit === hero);
    expect(died).toBeGreaterThanOrEqual(0);
    expect(events.slice(died).some((e) => e.type === 'unitRespawned' && e.unit === hero)).toBe(true);
  });

  it('a hero fights its way out of a ring (combat is the way out, ADR 0009)', () => {
    const { t } = setup();
    const hero = t.sim.spawnUnit(BRUTE.id, { at: { x: 0, y: 0 }, zone: 'arena', team: 'heroes', owner: P });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: Math.cos(a) * 6, y: Math.sin(a) * 6 }, zone: 'arena', team: 'enemies' });
    }
    run(t, 400);
    t.intent(P, { type: 'moveTo', x: 8, y: 0 });
    run(t, 120);
    expect(Math.hypot(t.pos(hero).x, t.pos(hero).y)).toBeGreaterThanOrEqual(6);
  });
});

describe('review fixes (M4 final)', () => {
  it('an idle hero drops an auto-acquired target that leaves range and re-acquires', () => {
    const { t, enemy } = setup();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const a = enemy(TANK.id, 1.5, 0);
    expect(hitsBy(run(t, 30), hero).some((h) => h.target === a)).toBe(true);
    const pa = t.sim.world.getOrThrow(a, Position);
    pa.x = 9; // walked away
    const b = enemy(TANK.id, 0, 1.5);
    const hits = hitsBy(run(t, 60), hero);
    expect(hits.some((h) => h.target === b)).toBe(true);
    expect(t.pos(hero)).toEqual({ x: 0, y: 0 }); // still never walks for an auto target
  });
});
