import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ARC_BOLT } from '../../data/abilities/arcBolt';
import { CHASER_UNIT } from '../../data/units/chaser';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { UnitDef } from '../../data/units/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { CASTABLE_SLOTS } from '../abilities/types';
import { Motion, Position } from '../components/core';
import type { PlayerId } from '../intents/types';
import { SYNCED_COMPONENTS } from '../components/synced';
import { ACTION_ATTACK, ACTION_CAST, ACTION_NONE, ActionView, clearAction, setAction } from './actionView';
import { AttackState } from './autoAttack';

const P = 'p' as PlayerId;
const TANK: UnitDef = { ...CHASER_UNIT, id: 'unit.tank', brain: undefined, stats: { base: { maxHp: 1_000_000, moveSpeed: 4 } } };
const W_HERO: UnitDef = { ...DUMMY_UNIT, id: 'unit.w-hero', abilities: { W: ARC_BOLT.id } };

function setup() {
  const t = createTestWorld({ units: [TANK, W_HERO] });
  const hero = t.spawn({ x: 0, y: 0 }, { owner: P, defId: W_HERO.id });
  const enemy = (x: number): EntityId => t.sim.spawnUnit(TANK.id, { at: { x, y: 0 }, zone: 'arena', team: 'enemies' });
  const view = (e: EntityId) => t.sim.world.getOrThrow(e, ActionView);
  return { t, hero, enemy, view };
}

function until(t: TestWorld, done: () => boolean, max = 60): void {
  for (let i = 0; i < max && !done(); i++) t.step();
}

describe('ActionView', () => {
  it('is a synced component attached to units with an attack or abilities', () => {
    const { t, hero } = setup();
    expect(SYNCED_COMPONENTS).toContain(ActionView);
    expect(t.sim.world.has(hero, ActionView)).toBe(true);
  });

  it('an attack order in range sets ACTION_ATTACK with the exact swing times', () => {
    const { t, hero, enemy, view } = setup();
    const tank = enemy(1.5);
    t.intent(P, { type: 'attack', target: tank });
    until(t, () => view(hero).action === ACTION_ATTACK);
    const v = view(hero);
    const s = t.sim.world.getOrThrow(hero, AttackState);
    expect(v.action).toBe(ACTION_ATTACK);
    expect(v.slot).toBe(0);
    expect(v.startTick).toBe(s.swingStart);
    expect(v.hitTick).toBe(s.phaseEndsAt);
    expect(Number.isInteger(v.hitTick)).toBe(false);
    expect(v.seq).toBe(1);
  });

  it('keeps the view through recovery and bumps seq on the next swing', () => {
    const { t, hero, enemy, view } = setup();
    const tank = enemy(1.5);
    t.intent(P, { type: 'attack', target: tank });
    until(t, () => view(hero).action === ACTION_ATTACK);
    const s = t.sim.world.getOrThrow(hero, AttackState);
    until(t, () => s.phase === 'recovery');
    expect(view(hero).action).toBe(ACTION_ATTACK);
    until(t, () => view(hero).seq === 2, 80);
    expect(view(hero).seq).toBe(2);
  });

  it('the target walking out of range during windup clears the action', () => {
    const { t, hero, enemy, view } = setup();
    const tank = enemy(1.5);
    t.intent(P, { type: 'attack', target: tank });
    until(t, () => view(hero).action === ACTION_ATTACK);
    t.sim.world.getOrThrow(tank, Position).x = 6;
    t.step();
    expect(t.sim.world.getOrThrow(hero, AttackState).phase).not.toBe('windup');
    expect(view(hero).action).toBe(ACTION_NONE);
  });

  it('a move order during windup clears the action', () => {
    const { t, hero, enemy, view } = setup();
    const tank = enemy(1.5);
    t.intent(P, { type: 'attack', target: tank });
    until(t, () => view(hero).action === ACTION_ATTACK);
    t.intent(P, { type: 'moveDir', dx: -1, dy: 0 });
    t.step();
    expect(view(hero).action).toBe(ACTION_NONE);
  });

  it('an invalid (dead/removed) target during windup clears the action', () => {
    const { t, hero, enemy, view } = setup();
    const tank = enemy(1.5);
    t.intent(P, { type: 'attack', target: tank });
    until(t, () => view(hero).action === ACTION_ATTACK);
    t.sim.despawn(tank);
    t.step();
    expect(view(hero).action).toBe(ACTION_NONE);
  });

  it('a W cast sets ACTION_CAST with the slot index and the cast tick', () => {
    const { t, hero, view } = setup();
    t.step();
    t.intent(P, { type: 'cast', slot: 'W', x: 5, y: 0 });
    t.step();
    const v = view(hero);
    expect(v.action).toBe(ACTION_CAST);
    expect(v.slot).toBe(CASTABLE_SLOTS.indexOf('W'));
    expect(v.startTick).toBe(t.sim.tick);
    expect(v.hitTick).toBe(v.startTick);
  });

  it('setAction bumps seq (wrapping 255 to 0) and clearAction keeps it', () => {
    const { t, hero, view } = setup();
    view(hero).seq = 255;
    setAction(t.sim.world, hero, ACTION_CAST, 1, 3.5, 4.5);
    expect(view(hero)).toMatchObject({ action: ACTION_CAST, slot: 1, seq: 0, startTick: 3.5, hitTick: 4.5 });
    clearAction(t.sim.world, hero);
    expect(view(hero).action).toBe(ACTION_NONE);
    expect(view(hero).seq).toBe(0);
  });

  it('the determinism hash is equal over two runs', () => {
    const run = (): string => {
      const { t, hero, enemy } = setup();
      const tank = enemy(1.5);
      t.intent(P, { type: 'attack', target: tank });
      t.step(30);
      t.intent(P, { type: 'cast', slot: 'W', x: 5, y: 0 });
      t.step(30);
      expect(t.sim.world.get(hero, Motion)).toBeDefined();
      return t.sim.stateHash();
    };
    expect(run()).toBe(run());
  });
});
