import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { CHASER_UNIT } from '../../data/units/chaser';
import type { UnitDef } from '../../data/units/types';
import type { StatusDef } from '../../data/statuses/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import type { ArenaMapDef } from '../../data/maps/types';
import { Collider, Dead, Health, Modifiers, Motion, Position, Zone } from '../components/core';
import { isActive } from '../combat/life';
import { AttackState } from '../combat/autoAttack';
import { Brain } from '../ai/components';
import { createEffectContext } from '../effects/context';
import type { PlayerId } from '../intents/types';
import { firstOnRay, type RayHit } from '../targeting/firstOnRay';
import { selectTargets, type TargetShape } from '../targeting/selectTargets';
import { CcFlags } from './ccFlags';

const RAVENOUS: StatusDef = {
  id: 'status.test-ravenous',
  name: 'Ravenous (test)',
  permanent: true,
  stacking: 'ignore',
  modifiers: [{ stat: 'abilityVamp', op: 'flat', value: { base: 0.1, selfRatios: { missingHpFrac: 0.3 } } }],
};
const HIDDEN: StatusDef = { id: 'status.test-untargetable', name: 'Hidden', duration: 10, stacking: 'refresh', tags: ['untargetable'] };
const PHASE: StatusDef = { id: 'status.test-phasing', name: 'Phase', duration: 10, stacking: 'refresh', tags: ['phasing'] };
/** Both tags for 0.5 s (10 ticks), like a short Blood Hunt. */
const HUNT: StatusDef = { id: 'status.test-hunt', name: 'Hunt', duration: 0.5, stacking: 'refresh', tags: ['untargetable', 'phasing'] };
const STATUSES = [RAVENOUS, HIDDEN, PHASE, HUNT];

/** A creep-sized body with no brain and no attack: a ring of these stays put. */
const POST: UnitDef = { ...CHASER_UNIT, id: 'unit.test-post', brain: undefined, attack: undefined };

const P = 'p' as PlayerId;

function world(o: { map?: ArenaMapDef; combat?: boolean } = {}): TestWorld {
  return createTestWorld({ statuses: STATUSES, units: [POST], map: o.map ?? OPEN_ARENA_MAP, ...(o.combat === false ? { combat: false } : {}) });
}

const apply = (t: TestWorld, target: EntityId, id: string) =>
  t.sim.services.statuses.apply(target, id, createEffectContext(t.sim.world, t.sim.stats, target, { kind: 'ability', id: 'ability.test' }, 1, { target }), t.sim.tick);

const flags = (t: TestWorld, e: EntityId) => ({ ...t.sim.world.getOrThrow(e, CcFlags) });

const chaser = (t: TestWorld, x: number, y: number): EntityId => t.sim.spawnUnit(CHASER_UNIT.id, { at: { x, y }, zone: 'arena', team: 'enemies' });

/** `n` posts on a circle of radius `r` around (cx, cy), enemy team. */
function ring(t: TestWorld, cx: number, cy: number, r: number, n: number): EntityId[] {
  const out: EntityId[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push(t.sim.spawnUnit(POST.id, { at: { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r }, zone: 'arena', team: 'enemies' }));
  }
  return out;
}

/** Largest overlap depth between two ACTIVE units of one zone (0: nobody overlaps). */
function worstOverlap(t: TestWorld): number {
  const w = t.sim.world;
  const es = w.query(Position, Collider, Zone).entities.filter((e) => isActive(w, e));
  let worst = 0;
  for (let i = 0; i < es.length; i++) {
    for (let j = i + 1; j < es.length; j++) {
      const a = es[i]!;
      const b = es[j]!;
      if (w.getOrThrow(a, Zone).zone !== w.getOrThrow(b, Zone).zone) continue;
      const pa = w.getOrThrow(a, Position);
      const pb = w.getOrThrow(b, Position);
      worst = Math.max(worst, w.getOrThrow(a, Collider).radius + w.getOrThrow(b, Collider).radius - Math.hypot(pa.x - pb.x, pa.y - pb.y));
    }
  }
  return worst;
}

describe('dynamic status modifiers', () => {
  it('ability vamp tracks missing HP: 0.10 at full, 0.25 at 50%, 0.40 at 0%', () => {
    const t = world({ combat: false });
    const hero = t.spawn({ x: 0, y: 0 });
    apply(t, hero, RAVENOUS.id);
    t.step();
    expect(t.sim.stats.get(hero, 'abilityVamp')).toBeCloseTo(0.1, 6);
    const max = t.sim.stats.get(hero, 'maxHp');
    t.sim.world.getOrThrow(hero, Health).hp = max / 2;
    t.step();
    expect(t.sim.stats.get(hero, 'abilityVamp')).toBeCloseTo(0.25, 6);
    t.sim.world.getOrThrow(hero, Health).hp = 0;
    t.step();
    expect(t.sim.stats.get(hero, 'abilityVamp')).toBeCloseTo(0.4, 6);
    // Re-evaluated in place: still one modifier under the status's source.
    expect(t.sim.world.getOrThrow(hero, Modifiers).list.filter((m) => m.stat === 'abilityVamp')).toHaveLength(1);
  });

  it('the modifier leaves with the status', () => {
    const t = world({ combat: false });
    const hero = t.spawn({ x: 0, y: 0 });
    apply(t, hero, RAVENOUS.id);
    t.sim.world.getOrThrow(hero, Health).hp = 100;
    t.step();
    expect(t.sim.stats.get(hero, 'abilityVamp')).toBeGreaterThan(0.1);
    t.sim.services.statuses.removeStatus(hero, RAVENOUS.id, 'removed');
    t.step();
    expect(t.sim.stats.get(hero, 'abilityVamp')).toBe(0);
    expect(t.sim.world.getOrThrow(hero, Modifiers).list).toHaveLength(0);
  });
});

describe('untargetable', () => {
  const shapes: { name: string; shape: TargetShape }[] = [
    { name: 'circle', shape: { kind: 'circle', x: 0, y: 0, r: 4 } },
    { name: 'cone', shape: { kind: 'cone', x: 0, y: 0, dirX: 1, dirY: 0, halfAngle: Math.PI / 3, range: 5 } },
    { name: 'line', shape: { kind: 'line', x: 0, y: 0, dirX: 1, dirY: 0, length: 6, width: 2 } },
  ];
  for (const { name, shape } of shapes) {
    it(`is not selected by a ${name}`, () => {
      const t = world({ combat: false });
      const hero = t.spawn({ x: 0, y: 0 });
      const hidden = chaser(t, 2, 0);
      const seen = chaser(t, 3, 0.5);
      apply(t, hidden, HIDDEN.id);
      t.step();
      const out: EntityId[] = [];
      selectTargets(t.sim.services.targets, { seeker: { self: hero, team: 'team1', zone: 'arena' }, filter: { team: 'enemy' }, shape }, out);
      expect(out).toEqual([seen]);
    });
  }

  it('is passed over by first-on-ray', () => {
    const t = world({ combat: false });
    const hero = t.spawn({ x: 0, y: 0 });
    const hidden = chaser(t, 2, 0);
    const behind = chaser(t, 4, 0);
    apply(t, hidden, HIDDEN.id);
    t.step();
    const hit: RayHit = { target: null, distance: 0, blocked: false };
    firstOnRay(
      t.sim.services.targets,
      { seeker: { self: hero, team: 'team1', zone: 'arena' }, filter: { team: 'enemy' }, x: 0, y: 0, dirX: 1, dirY: 0, length: 8, radius: 0.3 },
      hit,
    );
    expect(hit.target).toBe(behind);
  });

  it('is not auto-acquired and an attacker already on it drops it', () => {
    const t = world();
    const hero = t.spawn({ x: 0, y: 0 });
    const hidden = t.sim.spawnUnit(POST.id, { at: { x: 1.2, y: 0 }, zone: 'arena', team: 'enemies' });
    apply(t, hidden, HIDDEN.id);
    t.step(5);
    expect(t.sim.world.getOrThrow(hero, AttackState).target).toBeNull();
    t.sim.services.statuses.removeStatus(hidden, HIDDEN.id, 'removed');
    t.step(2);
    expect(t.sim.world.getOrThrow(hero, AttackState).target).toBe(hidden);
    apply(t, hidden, HIDDEN.id);
    t.step(2);
    expect(t.sim.world.getOrThrow(hero, AttackState).target).toBeNull();
  });

  it('an attack order on it is ignored', () => {
    const t = world();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const hidden = t.sim.spawnUnit(POST.id, { at: { x: 5, y: 0 }, zone: 'arena', team: 'enemies' });
    apply(t, hidden, HIDDEN.id);
    t.step();
    t.intent(P, { type: 'attack', target: hidden });
    t.step();
    expect(t.sim.world.getOrThrow(hero, AttackState).target).toBeNull();
  });

  it('a chase on it ends the tick the flag is seen: the hero stops and fights whoever is in range', () => {
    const t = world();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const far = t.sim.spawnUnit(POST.id, { at: { x: 9, y: 0 }, zone: 'arena', team: 'enemies' });
    const near = t.sim.spawnUnit(POST.id, { at: { x: 0, y: 1.3 }, zone: 'arena', team: 'enemies' });
    t.intent(P, { type: 'attack', target: far });
    t.step(3);
    expect(t.sim.world.getOrThrow(hero, Motion).goal).toMatchObject({ kind: 'follow', target: far });
    apply(t, far, HIDDEN.id);
    t.step(); // folded into CcFlags at the end of this tick
    const at = t.pos(hero);
    t.step(); // movement drops the chase before steering; combat drops the target and acquires `near`
    expect(t.sim.world.getOrThrow(hero, Motion).goal).toBeNull();
    expect(t.pos(hero)).toEqual(at);
    expect(t.sim.world.getOrThrow(hero, AttackState).target).toBe(near);
    t.step(10);
    expect(t.pos(hero).x).toBeCloseTo(at.x, 6); // no longer walking toward `far`
  });

  it('a creep brain drops it on its next think and re-acquires it once targetable', () => {
    const t = world();
    const hero = t.spawn({ x: 0, y: 0 });
    const c = chaser(t, 4, 0);
    t.step(8);
    expect(t.sim.world.getOrThrow(c, Brain).target).toBe(hero);
    apply(t, hero, HIDDEN.id);
    t.step(1); // folded into CcFlags
    t.step(CHASER_UNIT.brain!.thinkInterval);
    expect(t.sim.world.getOrThrow(c, Brain).target).toBeNull();
    expect(t.sim.world.getOrThrow(c, AttackState).target).toBeNull();
    t.sim.services.statuses.removeStatus(hero, HIDDEN.id, 'removed');
    t.step(1 + CHASER_UNIT.brain!.thinkInterval);
    expect(t.sim.world.getOrThrow(c, Brain).target).toBe(hero);
  });
});

describe('phasing', () => {
  const PILLAR_MAP: ArenaMapDef = { ...OPEN_ARENA_MAP, obstacles: [{ x: 6.5, y: 0, r: 0.7 }] };

  it('a ring of creeps holds a normal hero', () => {
    const t = world({ combat: false });
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    ring(t, 0, 0, 1.6, 12);
    t.intent(P, { type: 'moveDir', dx: 1, dy: 0 });
    t.step(40);
    expect(t.pos(hero).x).toBeLessThan(1.6);
  });

  it('walks through a ring of creeps and still stops at a pillar', () => {
    const t = world({ map: PILLAR_MAP, combat: false });
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const posts = ring(t, 0, 0, 1.6, 12);
    const before = posts.map((e) => t.pos(e));
    apply(t, hero, PHASE.id);
    t.step();
    expect(flags(t, hero).phasing).toBe(true);
    t.intent(P, { type: 'moveDir', dx: 1, dy: 0 });
    t.step(60);
    const p = t.pos(hero);
    expect(p.x).toBeGreaterThan(3);
    expect(p.x).toBeLessThan(6.5);
    expect(Math.hypot(p.x - 6.5, p.y)).toBeGreaterThanOrEqual(0.7 + 0.5 - 1e-6); // the pillar still blocks
    expect(posts.map((e) => t.pos(e))).toEqual(before); // nobody was pushed
  });

  it('others walk through a phasing unit', () => {
    const t = world({ combat: false });
    const ghost = t.spawn({ x: 2, y: 0 });
    const walker = t.spawn({ x: 0, y: 0 }, { owner: P });
    apply(t, ghost, PHASE.id);
    t.step();
    t.intent(P, { type: 'moveDir', dx: 1, dy: 0 });
    t.step(30);
    expect(t.pos(walker).x).toBeGreaterThan(4);
    expect(t.pos(ghost)).toEqual({ x: 2, y: 0 });
  });

  it('on expiry inside a crowd the phasing unit alone moves to a free spot: no overlap after 1 tick', () => {
    const t = world({ combat: false });
    const posts = ring(t, 0, 0, 1.6, 12);
    const hero = t.spawn({ x: -6, y: 0 });
    const t0 = t.sim.tick;
    apply(t, hero, HUNT.id);
    t.step();
    const before = posts.map((e) => t.pos(e));
    const p = t.sim.world.getOrThrow(hero, Position);
    p.x = 1.6; // right on top of a post
    p.y = 0;
    while (t.sim.tick < t0 + 9) t.step();
    expect(flags(t, hero).phasing).toBe(true);
    expect(worstOverlap(t)).toBeGreaterThan(0.5);
    t.step(); // the expiry tick
    expect(flags(t, hero)).toEqual({ targetable: true, phasing: false });
    expect(worstOverlap(t)).toBeLessThan(1e-6);
    expect(posts.map((e) => t.pos(e))).toEqual(before);
  });

  it('on death inside a crowd: no overlap among the living, flags clear, revived on a free spot', () => {
    const t = world({ combat: false });
    ring(t, 0, 0, 1.6, 12);
    const hero = t.spawn({ x: -6, y: 0 });
    apply(t, hero, PHASE.id);
    t.step();
    const p = t.sim.world.getOrThrow(hero, Position);
    p.x = 1.6;
    p.y = 0;
    t.sim.services.effects.enqueue(
      { type: 'damage', damageType: 'true', amount: { base: 1e6 } },
      createEffectContext(t.sim.world, t.sim.stats, hero, { kind: 'ability', id: 'ability.kill' }, 1, { target: hero }),
    );
    t.step();
    expect(t.sim.world.has(hero, Dead)).toBe(true);
    expect(worstOverlap(t)).toBeLessThan(1e-6);
    t.step();
    expect(flags(t, hero).phasing).toBe(false);
    for (let i = 0; i < 200 && t.sim.world.has(hero, Dead); i++) t.step();
    expect(t.sim.world.has(hero, Dead)).toBe(false);
    expect(worstOverlap(t)).toBeLessThan(1e-6);
  });
});

describe('CcFlags', () => {
  it('default to targetable, not phasing; set while the status holds and clear on expiry', () => {
    const t = world({ combat: false });
    const hero = t.spawn({ x: 0, y: 0 });
    expect(flags(t, hero)).toEqual({ targetable: true, phasing: false });
    const t0 = t.sim.tick;
    apply(t, hero, HUNT.id);
    t.step();
    expect(flags(t, hero)).toEqual({ targetable: false, phasing: true });
    while (t.sim.tick < t0 + 9) t.step();
    expect(flags(t, hero)).toEqual({ targetable: false, phasing: true });
    t.step();
    expect(flags(t, hero)).toEqual({ targetable: true, phasing: false });
  });

  it('overlapping statuses: the flag holds until the last one goes', () => {
    const t = world({ combat: false });
    const hero = t.spawn({ x: 0, y: 0 });
    apply(t, hero, HUNT.id);
    apply(t, hero, HIDDEN.id);
    t.step(12); // HUNT expired, HIDDEN still on
    expect(flags(t, hero)).toEqual({ targetable: false, phasing: false });
  });

  it('determinism: phasing through a crowd hashes the same twice', () => {
    const run = (): string => {
      const t = world({ combat: false });
      const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
      ring(t, 0, 0, 1.6, 12);
      apply(t, hero, HUNT.id);
      t.step();
      t.intent(P, { type: 'moveDir', dx: 1, dy: 0 });
      t.step(30);
      return t.sim.stateHash();
    };
    expect(run()).toBe(run());
  });
});
