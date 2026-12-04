import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ARC_BOLT } from '../../data/abilities/arcBolt';
import { CHASER_UNIT } from '../../data/units/chaser';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { UnitDef } from '../../data/units/types';
import type { StatusDef } from '../../data/statuses/types';
import type { ArenaMapDef } from '../../data/maps/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { Collider, Dead, Health, Motion, Position, Zone } from '../components/core';
import { isActive } from '../combat/life';
import { AttackState, OrderView } from '../combat/autoAttack';
import { ACTION_CAST, ActionView } from '../combat/actionView';
import type { DashEffect } from '../effects/types';
import { createEffectContext } from '../effects/context';
import type { AbilityDef } from '../abilities/types';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { CcFlags } from '../status/ccFlags';
import { DASH_LEAD_TICKS, DashView, ForcedMotion } from './forcedMotion';
import { createDashStep, stepDash } from './kernel/dash';
import { createWorldEnv } from './kernel/worldEnv';
import { reviveHero } from '../spawn/reviveHero';
import type { System } from '../context';

const P = 'p' as PlayerId;
const SPEED = 22;
const RANGE = 6;
/** Full width of the swept hit rectangle. */
const WIDTH = 1.6;
const PASS_DAMAGE = 10;

const DASH: AbilityDef = {
  id: 'ability.test-dash',
  targeting: { kind: 'point' },
  range: { base: RANGE },
  cooldown: { base: 8 },
  effects: [
    {
      type: 'dash',
      range: { base: RANGE },
      speed: SPEED,
      width: WIDTH,
      filter: { team: 'enemy' },
      onPass: [{ type: 'damage', damageType: 'true', amount: { base: PASS_DAMAGE } }],
    },
  ],
};
const DASHER: UnitDef = { ...DUMMY_UNIT, id: 'unit.test-dasher', abilities: { Q: DASH.id, W: ARC_BOLT.id } };
/** A creep-sized body with no brain and no attack. */
const POST: UnitDef = { ...CHASER_UNIT, id: 'unit.test-post', brain: undefined, attack: undefined };
const HIDDEN: StatusDef = { id: 'status.test-hidden', name: 'Hidden', duration: 30, stacking: 'refresh', tags: ['untargetable'] };

function world(o: { map?: ArenaMapDef; combat?: boolean } = {}): TestWorld {
  return createTestWorld({
    units: [DASHER, POST],
    abilities: [DASH],
    statuses: [HIDDEN],
    map: o.map ?? OPEN_ARENA_MAP,
    ...(o.combat === false ? { combat: false } : {}),
  });
}
const hero = (t: TestWorld, x = 0, y = 0): EntityId => t.spawn({ x, y }, { owner: P, defId: DASHER.id });
const post = (t: TestWorld, x: number, y: number, team: 'enemies' | 'team1' = 'enemies'): EntityId =>
  t.sim.spawnUnit(POST.id, { at: { x, y }, zone: 'arena', team });

function run(t: TestWorld, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}
const hp = (t: TestWorld, e: EntityId): number => t.sim.world.getOrThrow(e, Health).hp;
const dashing = (t: TestWorld, e: EntityId): boolean => t.sim.world.has(e, ForcedMotion);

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

/** Casts Q at (x, y) and steps until the dash is over; returns the ticks in which the hero moved. */
function dashTo(t: TestWorld, h: EntityId, x: number, y: number, maxTicks = 40): number[] {
  t.intent(P, { type: 'cast', slot: 'Q', x, y });
  const moved: number[] = [];
  let last = t.pos(h);
  for (let i = 0; i < maxTicks; i++) {
    t.step();
    const p = t.pos(h);
    if (p.x !== last.x || p.y !== last.y) moved.push(t.sim.tick);
    last = p;
    if (i > 0 && !dashing(t, h)) break;
  }
  return moved;
}

describe('stepDash (pure kernel)', () => {
  it('moves speed × dt per step and lands exactly on the point', () => {
    const out = createDashStep();
    stepDash(0, 0, 5, 0, SPEED, 1 / 20, 0.5, undefined, [], out);
    expect(out.x).toBeCloseTo(1.1, 9);
    expect(out.done).toBe(false);
    stepDash(4.5, 0, 5, 0, SPEED, 1 / 20, 0.5, undefined, [], out);
    expect(out).toMatchObject({ x: 5, y: 0, done: true });
  });

  it('stops on contact with a pillar and with a zone edge', () => {
    const out = createDashStep();
    stepDash(2, 0, 6, 0, SPEED, 1 / 20, 0.5, undefined, [{ x: 4, y: 0, r: 0.7 }], out);
    expect(out.x).toBeCloseTo(2.8, 9);
    expect(out.done).toBe(true);
    stepDash(17, 0, 25, 0, SPEED, 1 / 20, 0.5, { kind: 'circle', cx: 0, cy: 0, r: 18 }, [], out);
    expect(out.x).toBeCloseTo(17.5, 9);
    expect(out.done).toBe(true);
    stepDash(1, 1, 1, -3, SPEED, 1 / 20, 0.5, { kind: 'rect', x: 0, y: 0, w: 4, h: 4 }, [], out);
    expect(out).toMatchObject({ x: 1, done: true });
    expect(out.y).toBeCloseTo(0.5, 9);
  });

  it('a step that starts in contact and points into the pillar does not move', () => {
    const out = createDashStep();
    stepDash(2.8, 0, 6, 0, SPEED, 1 / 20, 0.5, undefined, [{ x: 4, y: 0, r: 0.7 }], out);
    expect(out).toMatchObject({ x: 2.8, y: 0, done: true });
  });
});

describe('dash effect', () => {
  it('reaches the point after ceil(dist / speed × 20) moving ticks, clamped to range', () => {
    const t = world({ combat: false });
    const h = hero(t);
    t.step();
    const castTick = t.sim.tick + 1;
    const moved = dashTo(t, h, 5, 0);
    expect(moved).toHaveLength(Math.ceil((5 / SPEED) * 20));
    expect(t.pos(h).x).toBeCloseTo(5, 9);
    expect(t.pos(h).y).toBeCloseTo(0, 9);
    // The first step waits one tick for the phasing fold (the cast tick resolves the effect, the next folds).
    expect(moved[0]).toBe(castTick + DASH_LEAD_TICKS);
    expect(dashing(t, h)).toBe(false);
    expect(t.sim.world.has(h, DashView)).toBe(false);

    const far = world({ combat: false });
    const h2 = hero(far);
    far.step();
    const m2 = dashTo(far, h2, 20, 0);
    expect(far.pos(h2).x).toBeCloseTo(RANGE, 9);
    expect(m2).toHaveLength(Math.ceil((RANGE / SPEED) * 20));
  });

  it('syncs a DashView (target, speed, first moving tick) while it lasts', () => {
    const t = world({ combat: false });
    const h = hero(t);
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 4, y: 3 });
    t.step();
    const view = t.sim.world.getOrThrow(h, DashView);
    expect(view.toX).toBeCloseTo(4, 6);
    expect(view.toY).toBeCloseTo(3, 6);
    expect(view.speed).toBe(SPEED);
    expect(view.startTick).toBe(t.sim.tick + DASH_LEAD_TICKS);
    expect(t.sim.world.getOrThrow(h, ForcedMotion).startTick).toBe(view.startTick);
  });

  it('a dash to the caster’s own position ends at once and hits nothing', () => {
    const t = world({ combat: false });
    const h = hero(t);
    const e = post(t, 0.95, 0);
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 0, y: 0 });
    run(t, 3);
    expect(dashing(t, h)).toBe(false);
    expect(t.pos(h)).toEqual({ x: 0, y: 0 });
    expect(hp(t, e)).toBe(220);
  });

  it('stops at a pillar with no overlap', () => {
    // (The ring of spawn points at radius 4 must stay walkable, so the pillar stands further out.)
    const map: ArenaMapDef = { ...OPEN_ARENA_MAP, obstacles: [{ x: 6, y: 0, r: 0.7 }] };
    const t = world({ map, combat: false });
    const h = hero(t, 2, 0);
    t.step();
    dashTo(t, h, 8, 0);
    expect(dashing(t, h)).toBe(false);
    expect(t.pos(h).x).toBeCloseTo(4.8, 6);
    expect(Math.hypot(t.pos(h).x - 6, t.pos(h).y)).toBeGreaterThanOrEqual(1.2 - 1e-6);
  });

  it('stops at the zone edge', () => {
    const t = world({ combat: false });
    const h = hero(t, 15, 0);
    t.step();
    dashTo(t, h, 30, 0);
    expect(t.pos(h).x).toBeCloseTo(17.5, 6);
  });

  it('Review Focus 1: a dash ending on an occupied spot leaves nobody overlapping; only the dasher moved', () => {
    const t = world({ combat: false });
    const h = hero(t);
    const onSpot = post(t, 3, 0);
    const ally = post(t, 3, 1.2, 'team1');
    t.step();
    const before = [onSpot, ally].map((e) => t.pos(e));
    dashTo(t, h, 3, 0);
    expect(dashing(t, h)).toBe(false);
    expect(worstOverlap(t)).toBeLessThan(1e-6);
    expect([onSpot, ally].map((e) => t.pos(e))).toEqual(before);
    expect(t.sim.world.getOrThrow(h, CcFlags).phasing).toBe(false);
  });

  it('Review Focus 1: a one-step dash onto a unit still ends without overlap (it phases before its first step)', () => {
    const t = world({ combat: false });
    const h = hero(t);
    const onSpot = post(t, 1.6, 0); // the landing point (1, 0) is inside its body
    t.step();
    const before = t.pos(onSpot);
    const moved = dashTo(t, h, 1, 0);
    expect(moved.length).toBeGreaterThanOrEqual(1);
    expect(dashing(t, h)).toBe(false);
    expect(worstOverlap(t)).toBeLessThan(1e-6);
    expect(t.pos(onSpot)).toEqual(before);
  });

  it('Review Focus 1: a dash stopped by a pillar inside a crowd leaves nobody overlapping (pillar included)', () => {
    const map: ArenaMapDef = { ...OPEN_ARENA_MAP, obstacles: [{ x: 6, y: 0, r: 0.7 }] };
    const t = world({ map, combat: false });
    const h = hero(t);
    // The stop point (4.8, 0) is inside this crowd.
    const crowd = [post(t, 4.6, 0.85), post(t, 4.6, -0.85), post(t, 4.4, 0)];
    t.step();
    const before = crowd.map((e) => t.pos(e));
    dashTo(t, h, 9, 0);
    expect(dashing(t, h)).toBe(false);
    expect(worstOverlap(t)).toBeLessThan(1e-6);
    expect(Math.hypot(t.pos(h).x - 6, t.pos(h).y)).toBeGreaterThanOrEqual(1.2 - 1e-6);
    expect(crowd.map((e) => t.pos(e))).toEqual(before);
  });

  describe('a dash that ends on a unit continues beyond it along the dash (final review I1)', () => {
    const TOUCH = DASHER.radius + POST.radius;
    /** Hero position as (along, across) the unit direction (dx, dy). */
    const frame = (p: { x: number; y: number }, dx: number, dy: number) => ({ along: p.x * dx + p.y * dy, across: -p.x * dy + p.y * dx });

    it.each([
      ['west', -1, 0],
      ['east', 1, 0],
      ['north', 0, 1],
    ])('%s onto an enemy centre: ends touching its far surface, on the dash line, nobody overlapping', (_name, dx, dy) => {
      const t = world({ combat: false });
      const h = hero(t);
      const target = post(t, 3 * dx, 3 * dy);
      t.step();
      const before = t.pos(target);
      dashTo(t, h, 3 * dx, 3 * dy);
      expect(dashing(t, h)).toBe(false);
      const f = frame(t.pos(h), dx, dy);
      expect(f.along).toBeCloseTo(3 + TOUCH, 5);
      expect(f.across).toBeCloseTo(0, 5);
      expect(worstOverlap(t)).toBeLessThan(1e-6);
      expect(t.pos(target)).toEqual(before); // only the dasher moved
    });

    it('a range-clamped dash that stops short of the body centre still ends beyond it, not back toward its start', () => {
      const t = world({ combat: false });
      const h = hero(t);
      const target = post(t, -(RANGE + 0.3), 0); // the clamped end (−6, 0) lies inside its body, 0.3 short of the centre
      t.step();
      dashTo(t, h, -(RANGE + 0.3), 0);
      expect(t.pos(h).x).toBeCloseTo(t.pos(target).x - TOUCH, 5);
      expect(t.pos(h).y).toBeCloseTo(0, 5);
      expect(worstOverlap(t)).toBeLessThan(1e-6);
    });
  });

  it('is phasing while it lasts, so it passes a line of units (pillars still stop it)', () => {
    const t = world({ combat: false });
    const h = hero(t);
    const wall = [post(t, 2, -0.85), post(t, 2, 0), post(t, 2, 0.85)];
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 0 });
    t.step(2);
    expect(t.sim.world.getOrThrow(h, CcFlags).phasing).toBe(true);
    run(t, 10);
    expect(t.pos(h).x).toBeCloseTo(5, 6);
    expect(t.sim.world.getOrThrow(h, CcFlags).phasing).toBe(false);
    expect(wall.every((e) => hp(t, e) === 220 - PASS_DAMAGE)).toBe(true);
  });

  it('hits each enemy on the path once (ability trace, vampirism), never allies, never an untargetable one', () => {
    const t = world({ combat: false });
    const h = hero(t);
    const line = [post(t, 1.5, 0), post(t, 3, 0), post(t, 4.5, 0)];
    const ally = post(t, 2.2, -1.1, 'team1');
    const hidden = post(t, 3.8, 1.0);
    const aside = post(t, 3, 2.5);
    t.sim.services.statuses.apply(hidden, HIDDEN.id, createEffectContext(t.sim.world, t.sim.stats, hidden, { kind: 'ability', id: 'x' }, 1), t.sim.tick);
    t.sim.stats.addModifier(h, { stat: 'abilityVamp', op: 'flat', value: 0.5, source: 'test' });
    t.sim.world.getOrThrow(h, Health).hp = 300;
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 6, y: 0 });
    const events = run(t, 12);
    expect(t.pos(h).x).toBeCloseTo(6, 6);
    for (const e of line) expect(hp(t, e)).toBe(220 - PASS_DAMAGE);
    expect(hp(t, ally)).toBe(220);
    expect(hp(t, hidden)).toBe(220);
    expect(hp(t, aside)).toBe(220);
    const hits = events.filter((e): e is Extract<SimEvent, { type: 'damageDealt' }> => e.type === 'damageDealt');
    expect(hits.map((e) => e.target).sort((a, b) => a - b)).toEqual([...line].sort((a, b) => a - b));
    for (const e of hits) expect(e.trace.startsWith('ability:ability.test-dash')).toBe(true);
    const vamp = events.filter((e) => e.type === 'healed' && e.trace.endsWith('vamp:abilityVamp'));
    expect(vamp).toHaveLength(3);
  });

  it('a cast during the dash is rejected as busy; it works again afterwards', () => {
    const t = world({ combat: false });
    const h = hero(t);
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 6, y: 0 });
    run(t, 2);
    expect(dashing(t, h)).toBe(true);
    t.intent(P, { type: 'cast', slot: 'W', x: 0, y: 5 });
    const ev = run(t, 1);
    expect(ev.filter((e) => e.type === 'castRejected').map((e) => (e as { reason: string }).reason)).toEqual(['busy']);
    run(t, 10);
    expect(dashing(t, h)).toBe(false);
    t.intent(P, { type: 'cast', slot: 'W', x: 0, y: 5 });
    expect(run(t, 1).some((e) => e.type === 'castCompleted')).toBe(true);
  });

  it('suspends steering: a move order given during the dash is kept and resumes after it', () => {
    const t = world({ combat: false });
    const h = hero(t);
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 4, y: 0 });
    run(t, 2);
    t.intent(P, { type: 'moveTo', x: 4, y: 6 });
    run(t, 1);
    // Still dashing along x; the order waits.
    expect(dashing(t, h)).toBe(true);
    expect(t.sim.world.getOrThrow(h, Motion).goal).toMatchObject({ kind: 'point' });
    expect(Math.abs(t.pos(h).y)).toBeLessThan(1e-9);
    run(t, 4);
    expect(dashing(t, h)).toBe(false);
    run(t, 40);
    expect(t.pos(h).x).toBeCloseTo(4, 1);
    expect(t.pos(h).y).toBeCloseTo(6, 1);
  });

  describe('cancelOrders (data flag)', () => {
    const CANCEL_DASH: AbilityDef = {
      ...DASH,
      id: 'ability.test-dash-cancel',
      effects: [{ ...(DASH.effects[0] as DashEffect), cancelOrders: true }],
    };
    const CANCELLER: UnitDef = { ...DASHER, id: 'unit.test-canceller', abilities: { Q: CANCEL_DASH.id } };
    const cworld = (): TestWorld => createTestWorld({ units: [DASHER, CANCELLER, POST], abilities: [DASH, CANCEL_DASH], statuses: [HIDDEN], map: OPEN_ARENA_MAP });
    const chero = (t: TestWorld, x = 0, y = 0): EntityId => t.spawn({ x, y }, { owner: P, defId: CANCELLER.id });

    it('a far move order then Q: she stands after the dash (no goal, no walk back)', () => {
      const t = cworld();
      const h = chero(t);
      t.step();
      t.intent(P, { type: 'moveTo', x: 0, y: 12 });
      run(t, 3);
      dashTo(t, h, -5, 0);
      expect(t.sim.world.getOrThrow(h, Motion).goal).toBeNull();
      expect(t.sim.world.has(h, DashView)).toBe(false);
      const at = t.pos(h);
      run(t, 40);
      expect(t.pos(h)).toEqual(at);
    });

    it('an attack-move order then Q: the attack-move is dropped', () => {
      const t = cworld();
      const h = chero(t);
      t.step();
      t.intent(P, { type: 'attackMove', x: 0, y: 12 });
      run(t, 3);
      dashTo(t, h, -5, 0);
      expect(t.sim.world.getOrThrow(h, AttackState).moveTo).toBeNull();
      expect(t.sim.world.getOrThrow(h, Motion).goal).toBeNull();
      const at = t.pos(h);
      run(t, 40);
      expect(t.pos(h)).toEqual(at);
    });

    it('an attack target then Q: no target, no chase after the dash', () => {
      const t = cworld();
      const h = chero(t);
      const enemy = post(t, 8, 0);
      t.step();
      t.intent(P, { type: 'attack', target: enemy });
      run(t, 3);
      dashTo(t, h, -5, 0);
      const s = t.sim.world.getOrThrow(h, AttackState);
      expect(s.target).toBeNull();
      expect(s.chase).toBe(false);
      const at = t.pos(h);
      run(t, 40);
      expect(t.pos(h)).toEqual(at);
    });

    it('a move order given during the dash is walked to after it', () => {
      const t = cworld();
      const h = chero(t);
      t.step();
      t.intent(P, { type: 'moveTo', x: 0, y: 12 });
      run(t, 3);
      t.intent(P, { type: 'cast', slot: 'Q', x: -4, y: 0 });
      run(t, 3); // the dash is under way (orders at the cast are dropped)
      expect(dashing(t, h)).toBe(true);
      t.intent(P, { type: 'moveTo', x: -4, y: 6 });
      run(t, 60);
      expect(dashing(t, h)).toBe(false);
      expect(t.pos(h).x).toBeCloseTo(-4, 1);
      expect(t.pos(h).y).toBeCloseTo(6, 1);
    });

    it('OrderView.droppedAt is the tick the Q resolved (DashView.startTick - lead); an unflagged dash leaves it unset', () => {
      const t = cworld();
      const h = chero(t);
      t.step();
      expect(t.sim.world.has(h, OrderView)).toBe(false);
      t.intent(P, { type: 'cast', slot: 'Q', x: -5, y: 0 });
      t.step();
      const resolveTick = t.sim.tick;
      expect(t.sim.world.getOrThrow(h, DashView).startTick).toBe(resolveTick + DASH_LEAD_TICKS);
      expect(t.sim.world.getOrThrow(h, OrderView).droppedAt).toBe(resolveTick);
      const u = world({ combat: false });
      const d = hero(u);
      u.step();
      dashTo(u, d, -5, 0);
      expect(u.sim.world.has(d, OrderView)).toBe(false);
    });

    it('a dash without the flag keeps its orders (they resume after it)', () => {
      const t = world({ combat: false });
      const h = hero(t);
      t.step();
      t.intent(P, { type: 'moveTo', x: 0, y: 12 });
      run(t, 3);
      dashTo(t, h, -5, 0);
      expect(t.sim.world.getOrThrow(h, Motion).goal).toMatchObject({ kind: 'point' });
      run(t, 80);
      expect(t.pos(h).y).toBeCloseTo(12, 1);
    });

    it('a Q cast during an attack windup keeps the cast view (the windup is cancelled, the cast action stays)', () => {
      const t = cworld();
      const h = chero(t);
      const enemy = post(t, 1.4, 0);
      t.step();
      t.intent(P, { type: 'attack', target: enemy });
      // Step until the swing is in its windup.
      for (let i = 0; i < 30 && t.sim.world.getOrThrow(h, AttackState).phase !== 'windup'; i++) t.step();
      expect(t.sim.world.getOrThrow(h, AttackState).phase).toBe('windup');
      t.intent(P, { type: 'cast', slot: 'Q', x: -5, y: 0 });
      t.step();
      expect(t.sim.world.getOrThrow(h, AttackState).phase).toBe('idle');
      expect(t.sim.world.getOrThrow(h, AttackState).target).toBeNull();
      expect(t.sim.world.getOrThrow(h, ActionView).action).toBe(ACTION_CAST);
    });
  });

  it('suspends auto-attack swings while it lasts', () => {
    const t = world();
    const h = hero(t);
    // Out of reach before and after the dash, within attack range while passing it.
    post(t, 3, 1.0);
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 6, y: 0 });
    const ev = run(t, 12);
    expect(t.pos(h).x).toBeCloseTo(6, 6);
    expect(ev.filter((e) => e.type === 'attackStarted' && e.unit === h)).toHaveLength(0);
  });

  it('death ends it', () => {
    const t = world({ combat: false });
    const h = hero(t);
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 6, y: 0 });
    run(t, 3);
    expect(dashing(t, h)).toBe(true);
    t.sim.services.effects.enqueue(
      { type: 'damage', damageType: 'true', amount: { base: 10000 } },
      createEffectContext(t.sim.world, t.sim.stats, h, { kind: 'ability', id: 'x' }, 1, { target: h }),
    );
    t.step();
    expect(t.sim.world.has(h, Dead)).toBe(true);
    expect(dashing(t, h)).toBe(false);
    expect(t.sim.world.has(h, DashView)).toBe(false);
    const at = t.pos(h);
    run(t, 5);
    expect(t.pos(h)).toEqual(at);
  });

  it('the state hash includes forced motion, and a dash replays deterministically', () => {
    const a = world({ combat: false });
    const b = world({ combat: false });
    hero(a);
    const hb = hero(b);
    a.step();
    b.step();
    expect(a.sim.stateHash()).toBe(b.sim.stateHash());
    const ctx = createEffectContext(b.sim.world, b.sim.stats, hb, { kind: 'ability', id: 'x' }, 1);
    const fm = { fromX: 0, fromY: 0, toX: 3, toY: 0, speed: SPEED, startTick: 1000, hit: [] as EntityId[], ctx, def: DASH.effects[0] as never };
    b.sim.world.add(hb, ForcedMotion, fm);
    b.sim.world.flush();
    expect(a.sim.stateHash()).not.toBe(b.sim.stateHash());
    const h1 = b.sim.stateHash();
    b.sim.world.add(hb, ForcedMotion, { ...fm, toX: 4 });
    b.sim.world.flush();
    expect(b.sim.stateHash()).not.toBe(h1);

    const run1 = world({ combat: false });
    const run2 = world({ combat: false });
    for (const r of [run1, run2]) {
      hero(r);
      post(r, 2, 0);
      r.step();
      r.intent(P, { type: 'cast', slot: 'Q', x: 5, y: 1 });
      r.step(3);
    }
    expect(run1.sim.stateHash()).toBe(run2.sim.stateHash());
  });
});

describe('relocating a unit ends its forced motion', () => {
  it('a hero placed by a revive while a dash is attached is not dashing afterwards', () => {
    let revive: EntityId | null = null;
    let env: ReturnType<typeof createWorldEnv> | null = null;
    // The one revive path (Prep, sandbox respawn). It runs before the movement phase here, so a surviving
    // ForcedMotion would carry on from the new spot in the same tick.
    const reviver: System = {
      name: 'TestReviver',
      phase: 'ai',
      run(w, ctx) {
        if (revive === null) return;
        env ??= createWorldEnv(w, ctx.services);
        reviveHero(w, ctx, env, revive);
        revive = null;
      },
    };
    const t = createTestWorld({ units: [DASHER, POST], abilities: [DASH], map: OPEN_ARENA_MAP, combat: false, extraSystems: [reviver] });
    const h = t.spawn({ x: 3, y: 0 }, { owner: P, defId: DASHER.id });
    t.step();
    t.intent(P, { type: 'cast', slot: 'Q', x: 9, y: 0 });
    run(t, 2);
    expect(dashing(t, h)).toBe(true);
    t.sim.world.add(h, Dead, { respawnAt: 0 }); // dead with the dash still attached (normally cleared first)
    t.sim.world.flush();
    revive = h;
    run(t, 1);
    expect(dashing(t, h)).toBe(false);
    expect(t.sim.world.has(h, DashView)).toBe(false);
    const placed = t.pos(h);
    run(t, 10);
    expect(t.pos(h)).toEqual(placed);
    expect(t.sim.world.getOrThrow(h, Motion).vx).toBe(0);
  });
});
