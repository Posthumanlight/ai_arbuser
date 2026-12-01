import { describe, expect, it } from 'vitest';
import { xpToNext } from '../../data/progression';
import { STAT_CLAMPS } from '../../data/stats';
import { HERO_TEAMS } from '../../data/teams';
import { CHASER_UNIT } from '../../data/units/chaser';
import { TRAINING_POST_UNIT } from '../../data/units/trainingPost';
import { createTestWorld } from '../../testing/createTestWorld';
import { Position } from '../components/core';
import { createEffectContext } from '../effects/context';
import { STAT_KEYS } from '../stats/stats';
import { TeamProgress } from './teamProgress';

describe('team progression (one level per team)', () => {
  it('xpToNext curve', () => {
    expect(xpToNext(1)).toBe(160);
    expect(xpToNext(5)).toBe(400);
  });

  it('one big grant gives several levels to that team only', () => {
    const t = createTestWorld();
    t.sim.progress.grantTeamXp('team1', 160 + 220 + 10);
    expect(t.sim.progress.teamLevel('team1')).toBe(3);
    expect(t.sim.progress.teamLevel('team2')).toBe(1);
    const ev = t.sim.step([]).events.filter((e) => e.type === 'teamLevelUp');
    expect(ev).toEqual([
      { type: 'teamLevelUp', team: 'team1', level: 2 },
      { type: 'teamLevelUp', team: 'team1', level: 3 },
    ]);
    const tp = [...t.sim.world.query(TeamProgress).entities].map((e) => t.sim.world.getOrThrow(e, TeamProgress));
    expect(tp).toEqual(HERO_TEAMS.map((team) => (team === 'team1' ? { team, xp: 10, level: 3, xpToNext: xpToNext(3) } : { team, xp: 0, level: 1, xpToNext: xpToNext(1) })));
  });

  it("level-up raises that team's hero growth stats only, never creeps'", () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    const other = t.spawn({ x: 0, y: 4 }, { team: 'team2' });
    const chaser = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: 6, y: 0 }, zone: 'arena', team: 'enemies' });
    t.sim.progress.grantTeamXp('team1', 160);
    t.step();
    expect(t.sim.stats.get(hero, 'maxHp')).toBe(685);
    expect(t.sim.stats.get(hero, 'armor')).toBe(23);
    expect(t.sim.stats.get(other, 'maxHp')).toBe(600);
    expect(t.sim.stats.get(chaser, 'maxHp')).toBe(220);
  });

  it("a kill grants the bounty XP to the killer's team", () => {
    const t = createTestWorld({ combat: false, units: [TRAINING_POST_UNIT] });
    const a = t.spawn({ x: 0, y: 0 }, { team: 'team2' });
    const post = t.sim.spawnUnit(TRAINING_POST_UNIT.id, { at: { x: 4, y: 0 }, zone: 'arena', team: 'enemies' });
    t.step();
    t.sim.services.effects.enqueue(
      { type: 'damage', damageType: 'true', amount: { base: 1e6 } },
      createEffectContext(t.sim.world, t.sim.stats, a, { kind: 'ability', id: 'ability.test' }, 1, { target: post }),
    );
    t.step(2);
    expect(t.sim.world.getOrThrow(t.sim.progress.teamEntity('team2'), TeamProgress).xp).toBe(CHASER_UNIT.bounty!.xp);
    expect(t.sim.world.getOrThrow(t.sim.progress.teamEntity('team1'), TeamProgress).xp).toBe(0);
  });

  it('levelOf: a hero has its own team level, other units 1', () => {
    const t = createTestWorld();
    const h1 = t.spawn({ x: 0, y: 0 });
    const h2 = t.spawn({ x: 0, y: 4 }, { team: 'team2' });
    const chaser = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: 6, y: 0 }, zone: 'arena', team: 'enemies' });
    t.sim.progress.grantTeamXp('team2', 160);
    expect(t.sim.progress.levelOf(h1)).toBe(1);
    expect(t.sim.progress.levelOf(h2)).toBe(2);
    expect(t.sim.progress.levelOf(chaser)).toBe(1);
  });

  it('level 100: every final is finite and inside its clamp', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    while (t.sim.progress.teamLevel('team1') < 100) t.sim.progress.grantTeamXp('team1', t.sim.progress.xpToLevelUp('team1'));
    t.step();
    expect(t.sim.progress.teamLevel('team1')).toBe(100);
    for (const k of STAT_KEYS) {
      const v = t.sim.stats.get(hero, k);
      expect(Number.isFinite(v), k).toBe(true);
      expect(v, k).toBeGreaterThanOrEqual(STAT_CLAMPS[k].min);
      expect(v, k).toBeLessThanOrEqual(STAT_CLAMPS[k].max);
    }
  });

  it('team entities are not units: one per hero team, no position', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 });
    expect([...t.sim.world.query(Position).entities]).toEqual([hero]);
    expect(t.sim.world.query(TeamProgress).entities).toHaveLength(HERO_TEAMS.length);
  });
});
