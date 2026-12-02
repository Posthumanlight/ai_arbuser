import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { MATCH_MAP } from '../../data/maps/match';
import type { ChunkDef, RoundDef } from '../../data/rounds';
import { SCORE } from '../../data/score';
import type { HeroTeamId } from '../../data/teams';
import { BOSS_PLACEHOLDER_UNIT } from '../../data/units/bossPlaceholder';
import { CHASER_UNIT } from '../../data/units/chaser';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Team } from '../components/core';
import { createEffectContext } from '../effects/context';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { Brain } from '../ai/components';
import { MatchState } from './matchState';
import { rankTeams } from './rankTeams';
import { Score, TeamScore } from './score';
import { WaveMember } from './teamWave';

const chunk = (count: number): ChunkDef => ({ groups: [{ creep: CHASER_UNIT.id, count, spawn: 0, interval: 0.1 }], delay: 30 });
const P = (s: string) => s as PlayerId;

function rig(rounds: RoundDef[]): { t: TestWorld; heroes: Map<PlayerId, EntityId>; evs: SimEvent[] } {
  const t = createTestWorld({ mode: 'match', map: MATCH_MAP, rounds, combat: false, units: [BOSS_PLACEHOLDER_UNIT] });
  const heroes = t.sim.startMatch({ team1: [{ player: P('a1') }, { player: P('a2') }], team2: [{ player: P('b1') }] });
  t.sim.services.match.skipPhase();
  const evs: SimEvent[] = [];
  for (let i = 0; i < 40; i++) evs.push(...t.sim.step(t.drain()).events);
  return { t, heroes, evs };
}
const team = (t: TestWorld, id: HeroTeamId) => t.sim.world.getOrThrow(t.sim.progress.teamEntity(id), TeamScore);
const members = (t: TestWorld, id: HeroTeamId) => [...t.sim.world.query(WaveMember).entities].filter((e) => t.sim.world.getOrThrow(e, WaveMember).team === id);
const hit = (t: TestWorld, from: EntityId, to: EntityId, amount: number) =>
  t.sim.services.effects.enqueue({ type: 'damage', damageType: 'true', amount: { base: amount } }, createEffectContext(t.sim.world, t.sim.stats, from, { kind: 'ability', id: 'ability.test' }, 1, { target: to }));

describe('score', () => {
  it('damage to enemies and kills score for the hero and its team; damage between heroes scores nothing', () => {
    const { t, heroes } = rig([{ kind: 'wave', chunks: [chunk(2)], final: true }]);
    const a1 = heroes.get(P('a1'))!;
    const [c1, c2] = members(t, 'team1');
    hit(t, a1, c1!, 150); // 1 damage point, no kill
    hit(t, a1, c2!, 1e4); // a kill (damage capped by the creep's HP)
    hit(t, a1, heroes.get(P('a2'))!, 500); // a teammate: no score
    t.step(2);
    const s = t.sim.world.getOrThrow(a1, Score);
    expect(s.kills).toBe(SCORE.kill);
    expect(s.total).toBe(Math.floor(s.damage / SCORE.damagePer) + SCORE.kill);
    // team1 has 2 heroes: creep HP × (0.6 + 0.2 × 2) = 220; the kill counts only the HP it removed.
    expect(s.damage).toBeCloseTo(150 + 220, 3);
    expect(team(t, 'team1').total).toBe(s.total);
    expect(team(t, 'team2').total).toBe(0);
  });

  it("a team's total = its heroes' totals + round and boss points; a clear scores the time bonus and the no-death bonus", () => {
    const { t, heroes } = rig([{ kind: 'boss', chunks: [chunk(1)], boss: { unit: BOSS_PLACEHOLDER_UNIT.id, spawn: 0 }, final: true }]);
    const a1 = heroes.get(P('a1'))!;
    for (const e of members(t, 'team1')) hit(t, a1, e, 1e5);
    const evs: SimEvent[] = [];
    for (let i = 0; i < 3; i++) evs.push(...t.sim.step(t.drain()).events);
    const clear = evs.find((e) => e.type === 'teamWaveCleared');
    expect(clear).toBeDefined();
    const secondsLeft = clear && clear.type === 'teamWaveCleared' ? clear.secondsLeft : 0;
    const ts = team(t, 'team1');
    expect(ts.bosses).toBe(SCORE.boss);
    expect(ts.rounds).toBe(SCORE.roundClear + Math.floor(secondsLeft / SCORE.perSecondsLeft) + SCORE.noDeath);
    const heroSum = [...heroes.values()].filter((h) => t.sim.world.getOrThrow(h, Team).team === 'team1').reduce((n, h) => n + t.sim.world.getOrThrow(h, Score).total, 0);
    expect(ts.total).toBe(heroSum + ts.rounds + ts.bosses);
    expect(t.sim.world.getOrThrow(a1, Score).kills).toBe(SCORE.kill); // the boss itself scores for the team, not as a kill
  });

  it('rankTeams: total, then level, then the earlier last clear, then team order', () => {
    expect(
      rankTeams([
        { team: 'team1', total: 50, level: 3, lastClearAt: 900 },
        { team: 'team2', total: 80, level: 1, lastClearAt: 0 },
        { team: 'team3', total: 50, level: 4, lastClearAt: 990 },
        { team: 'team4', total: 50, level: 3, lastClearAt: 800 },
      ]),
    ).toEqual(['team2', 'team3', 'team4', 'team1']);
  });

  it('a scripted 2-team match ends with matchEnded placings, the places are synced and the brains stop', () => {
    const { t, heroes } = rig([{ kind: 'wave', chunks: [chunk(1)], final: true }]);
    const a1 = heroes.get(P('a1'))!;
    for (const e of members(t, 'team1')) hit(t, a1, e, 1e5);
    const evs: SimEvent[] = [];
    for (let i = 0; i < 3; i++) evs.push(...t.sim.step(t.drain()).events);
    t.sim.services.match.skipPhase(); // team2 times out → end
    for (let i = 0; i < 3; i++) evs.push(...t.sim.step(t.drain()).events);
    const state = t.sim.world.getOrThrow([...t.sim.world.query(MatchState).entities][0]!, MatchState);
    expect(state.phase).toBe('end');
    expect(evs.find((e) => e.type === 'matchEnded')).toEqual({ type: 'matchEnded', placings: ['team1', 'team2'] });
    expect(team(t, 'team1').place).toBe(1);
    expect(team(t, 'team2').place).toBe(2);
    expect(team(t, 'team3').place).toBe(0);
    const debugCreep = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: -24, y: -20 }, zone: 'arena1', team: 'enemies' });
    const before = t.sim.world.getOrThrow(debugCreep, Brain).target;
    t.step(20);
    expect(t.sim.world.getOrThrow(debugCreep, Brain).target).toBe(before);
  });
});
