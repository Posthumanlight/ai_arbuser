import { describe, expect, it } from 'vitest';
import { ARC_BOLT } from '../../data/abilities/arcBolt';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { UnitDef } from '../../data/units/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { Facing, Position } from '../components/core';
import { Projectile } from '../combat/projectile';
import { createEffectContext } from '../effects/context';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { AbilityCooldowns, AbilitySet } from './abilitySet';
import { ABILITY_SLOTS, type AbilityDef } from './types';

const P = 'p' as PlayerId;
const RANGE = 5;
const BASE = { cooldown: { base: 4 }, effects: ARC_BOLT.effects } as const;

/** Q: point dash (range 5, dash range 50 so the ability range is what clamps). */
const Q_DASH: AbilityDef = {
  id: 'ability.t5-q',
  targeting: { kind: 'point' },
  range: { base: RANGE },
  cooldown: { base: 4 },
  effects: [{ type: 'dash', range: { base: 50 }, speed: 30, width: 1, filter: { team: 'enemy' }, onPass: [] }],
};
const W_DIR: AbilityDef = { ...ARC_BOLT, id: 'ability.t5-w', cooldown: { base: 6 } };
const E_NONE: AbilityDef = { ...BASE, id: 'ability.t5-e', targeting: { kind: 'none' }, range: { base: 0 }, cooldown: { base: 8 } };
const R_ULT: AbilityDef = { ...BASE, id: 'ability.t5-r', targeting: { kind: 'none' }, range: { base: 0 }, cooldown: { base: 10 }, unlockLevel: 5 };
const HERO: UnitDef = { ...DUMMY_UNIT, id: 'unit.t5-hero', abilities: { Q: Q_DASH.id, W: W_DIR.id, E: E_NONE.id, R: R_ULT.id } };

function setup() {
  const t = createTestWorld({ units: [HERO], abilities: [Q_DASH, W_DIR, E_NONE, R_ULT], map: OPEN_ARENA_MAP, combat: false });
  const hero = t.spawn({ x: 0, y: 0 }, { owner: P, defId: HERO.id });
  return { t, hero };
}
function run(t: TestWorld, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}
const rejections = (events: readonly SimEvent[]) => events.filter((e) => e.type === 'castRejected').map((e) => (e as { reason: string }).reason);

describe('every ability slot', () => {
  it('syncs a cooldown view field set for each slot in ABILITY_SLOTS', () => {
    const fields = AbilityCooldowns.sync!.fields as Record<string, string>;
    for (const s of ABILITY_SLOTS) {
      const k = s.toLowerCase();
      expect(fields[`${k}Id`]).toBe('str');
      expect(fields[`${k}ReadyAt`]).toBe('u32');
      expect(fields[`${k}StartedAt`]).toBe('u32');
    }
  });

  it('spawns the view with each slot id; a cast syncs that slot cooldown', () => {
    const { t, hero } = setup();
    const view = () => t.sim.world.getOrThrow(hero, AbilityCooldowns);
    expect([view().qId, view().wId, view().eId, view().rId, view().pId]).toEqual([Q_DASH.id, W_DIR.id, E_NONE.id, R_ULT.id, '']);
    t.intent(P, { type: 'cast', slot: 'W', x: 5, y: 0 });
    run(t, 1);
    const slot = t.sim.world.getOrThrow(hero, AbilitySet).slots.W!;
    expect(slot.readyAt - slot.startedAt).toBe(120);
    expect(view().wReadyAt).toBe(slot.readyAt);
    expect(view().wStartedAt).toBe(slot.startedAt);
    expect(view().qReadyAt).toBe(0);
    t.intent(P, { type: 'cast', slot: 'E', x: 5, y: 0 });
    run(t, 1);
    expect(view().eReadyAt).toBeGreaterThan(0);
  });

  it('reduceCooldown on W updates the synced W cooldown', () => {
    const { t, hero } = setup();
    t.intent(P, { type: 'cast', slot: 'W', x: 5, y: 0 });
    run(t, 1);
    const view = t.sim.world.getOrThrow(hero, AbilityCooldowns);
    const readyAt = view.wReadyAt;
    const ctx = createEffectContext(t.sim.world, t.sim.stats, hero, { kind: 'ability', id: 'ability.test' }, 1, {});
    t.sim.services.effects.enqueue({ type: 'reduceCooldown', slot: 'W', seconds: 1 }, ctx);
    run(t, 1);
    expect(t.sim.world.getOrThrow(hero, AbilitySet).slots.W!.readyAt).toBe(readyAt - 20);
    expect(view.wReadyAt).toBe(readyAt - 20);
  });

  it('R is locked below team level 5 and casts at 5', () => {
    const { t } = setup();
    t.intent(P, { type: 'cast', slot: 'R', x: 0, y: 0 });
    expect(rejections(run(t, 1))).toEqual(['locked']);
    while (t.sim.progress.teamLevel('team1') < 5) t.sim.progress.grantTeamXp('team1', t.sim.progress.xpToLevelUp('team1'));
    t.intent(P, { type: 'cast', slot: 'R', x: 0, y: 0 });
    const events = run(t, 1);
    expect(rejections(events)).toEqual([]);
    expect(events.some((e) => e.type === 'castCompleted')).toBe(true);
  });
});

describe('targeting kinds', () => {
  it('a point cast beyond range is clamped to the range along the aim direction', () => {
    const { t, hero } = setup();
    t.intent(P, { type: 'cast', slot: 'Q', x: 30, y: 0 });
    run(t, 30);
    const p = t.sim.world.getOrThrow(hero, Position);
    expect(p.x).toBeCloseTo(RANGE, 1);
    expect(p.y).toBeCloseTo(0, 5);
  });

  it('a point cast within range goes to the point', () => {
    const { t, hero } = setup();
    t.intent(P, { type: 'cast', slot: 'Q', x: 0, y: 3 });
    run(t, 30);
    const p = t.sim.world.getOrThrow(hero, Position);
    expect(p.x).toBeCloseTo(0, 1);
    expect(p.y).toBeCloseTo(3, 1);
  });

  it('a none cast ignores the aim: it fires along the facing and leaves the facing alone', () => {
    const { t, hero } = setup();
    t.sim.world.getOrThrow(hero, Facing).angle = 0;
    t.intent(P, { type: 'cast', slot: 'E', x: 0, y: 10 });
    run(t, 4);
    const [pr] = t.sim.world.query(Projectile, Position).entities;
    expect(pr).toBeDefined();
    const p = t.sim.world.getOrThrow(pr!, Position);
    expect(p.x).toBeGreaterThan(1);
    expect(Math.abs(p.y)).toBeLessThan(1e-6);
    expect(t.sim.world.getOrThrow(hero, Facing).angle).toBe(0);
  });

  it('a direction cast aims at the point and turns the caster', () => {
    const { t, hero } = setup();
    t.intent(P, { type: 'cast', slot: 'W', x: 0, y: 10 });
    run(t, 4);
    const [pr] = t.sim.world.query(Projectile, Position).entities;
    const p = t.sim.world.getOrThrow(pr!, Position);
    expect(Math.abs(p.x)).toBeLessThan(1e-6);
    expect(p.y).toBeGreaterThan(1);
    expect(t.sim.world.getOrThrow(hero, Facing).angle).toBeCloseTo(Math.PI / 2, 5);
  });
});
