import { describe, expect, it } from 'vitest';
import { CHASER_UNIT } from '../../data/units/chaser';
import { createTestWorld } from '../../testing/createTestWorld';
import { Health, Mana } from '../components/core';
import { DT } from '../phases';

describe('health, mana and regen', () => {
  it('spawn at full', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    const chaser = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: 6, y: 0 }, zone: 'arena', team: 'enemies' });
    expect(t.sim.world.getOrThrow(hero, Health).hp).toBe(600);
    expect(t.sim.world.getOrThrow(hero, Mana).mp).toBe(300);
    expect(t.sim.world.getOrThrow(chaser, Health).hp).toBe(220);
    expect(t.sim.world.has(chaser, Mana)).toBe(false);
  });

  it('level-up heals by the max-HP delta', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    t.sim.world.getOrThrow(hero, Health).hp = 300;
    t.sim.progress.grantTeamXp('team1', 160);
    t.step();
    // +85 from the new max, then one tick of regen at the level-2 rate (4.4/s).
    expect(t.sim.world.getOrThrow(hero, Health).hp).toBeCloseTo(385 + 4.4 * DT, 5);
  });

  it('lowering maxHp clamps hp', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    t.sim.stats.addModifier(hero, { stat: 'maxHp', op: 'flat', value: -500, source: 'test' });
    t.step();
    expect(t.sim.world.getOrThrow(hero, Health).hp).toBe(100);
  });

  it('regen reaches max and stops', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    const h = t.sim.world.getOrThrow(hero, Health);
    h.hp = 180;
    const steps = Math.ceil((600 - 180) / (4 * DT));
    t.step(steps - 1);
    expect(h.hp).toBeLessThan(600);
    t.step(1);
    expect(h.hp).toBe(600);
    t.step(1);
    expect(h.hp).toBe(600);
  });

  it('mana regen', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    t.sim.world.getOrThrow(hero, Mana).mp = 0;
    t.step(20);
    expect(t.sim.world.getOrThrow(hero, Mana).mp).toBeCloseTo(3, 5);
  });
});
