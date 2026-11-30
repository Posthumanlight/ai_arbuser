import { describe, expect, it } from 'vitest';
import { xpToNext } from '../../data/progression';
import { STAT_CLAMPS } from '../../data/stats';
import { CHASER_UNIT } from '../../data/units/chaser';
import { createTestWorld } from '../../testing/createTestWorld';
import { Position } from '../components/core';
import { STAT_KEYS } from '../stats/stats';
import { TeamProgress } from './teamProgress';

describe('team progression', () => {
  it('xpToNext curve', () => {
    expect(xpToNext(1)).toBe(160);
    expect(xpToNext(5)).toBe(400);
  });

  it('one big grant gives several levels', () => {
    const t = createTestWorld();
    t.sim.progress.grantTeamXp(160 + 220 + 10);
    expect(t.sim.progress.teamLevel()).toBe(3);
    const ev = t.sim.step([]).events.filter((e) => e.type === 'teamLevelUp');
    expect(ev).toEqual([
      { type: 'teamLevelUp', level: 2 },
      { type: 'teamLevelUp', level: 3 },
    ]);
    const tp = [...t.sim.world.query(TeamProgress).entities].map((e) => t.sim.world.getOrThrow(e, TeamProgress));
    expect(tp).toEqual([{ xp: 10, level: 3, xpToNext: xpToNext(3) }]);
  });

  it("level-up raises hero growth stats, not creeps'", () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    const chaser = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: 6, y: 0 }, zone: 'arena', team: 'enemies' });
    t.sim.progress.grantTeamXp(160);
    t.step();
    expect(t.sim.stats.get(hero, 'maxHp')).toBe(685);
    expect(t.sim.stats.get(hero, 'armor')).toBe(23);
    expect(t.sim.stats.get(chaser, 'maxHp')).toBe(220);
  });

  it('level 100: every final is finite and inside its clamp', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    while (t.sim.progress.teamLevel() < 100) t.sim.progress.grantTeamXp(t.sim.progress.xpToLevelUp());
    t.step();
    expect(t.sim.progress.teamLevel()).toBe(100);
    for (const k of STAT_KEYS) {
      const v = t.sim.stats.get(hero, k);
      expect(Number.isFinite(v), k).toBe(true);
      expect(v, k).toBeGreaterThanOrEqual(STAT_CLAMPS[k].min);
      expect(v, k).toBeLessThanOrEqual(STAT_CLAMPS[k].max);
    }
  });

  it('server state: singleton is not a unit', () => {
    const t = createTestWorld();
    expect(t.sim.progress.teamLevel()).toBe(1);
    const hero = t.spawn({ x: 0, y: 0 });
    expect([...t.sim.world.query(Position).entities]).toEqual([hero]);
    expect(t.sim.world.query(TeamProgress).entities).toHaveLength(1);
  });
});
