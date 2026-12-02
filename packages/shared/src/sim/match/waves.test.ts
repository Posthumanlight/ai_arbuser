import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { MATCH_MAP } from '../../data/maps/match';
import type { ChunkDef, RoundDef } from '../../data/rounds';
import { CHASER_UNIT } from '../../data/units/chaser';
import { BOSS_PLACEHOLDER_UNIT } from '../../data/units/bossPlaceholder';
import { WAVES } from '../../data/waves';
import type { HeroTeamId } from '../../data/teams';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Dead, Team, UnitKind } from '../components/core';
import { Wallet } from '../economy/wallet';
import { createEffectContext } from '../effects/context';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { secondsToTicks } from '../phases';
import { TeamProgress } from '../progression/teamProgress';
import { TeamWave, WaveMember } from './teamWave';

const chunk = (count: number, delay = 10, creep = CHASER_UNIT.id): ChunkDef => ({ groups: [{ creep, count, spawn: 0, interval: 0.1 }], delay });
const round = (chunks: ChunkDef[], o: Partial<RoundDef> = {}): RoundDef => ({ kind: 'wave', chunks, ...o });
const players = (team: string, n: number) => Array.from({ length: n }, (_, i) => ({ player: `${team}-p${i}` as PlayerId }));

interface Rig {
  t: TestWorld;
  heroes: Map<PlayerId, EntityId>;
  evs: SimEvent[];
}

/** A match on `rounds` with the given team sizes, stepped into round 1's wave. */
function rig(rounds: RoundDef[], sizes: Partial<Record<HeroTeamId, number>> = { team1: 3 }): Rig {
  const t = createTestWorld({ mode: 'match', map: MATCH_MAP, rounds, combat: false, units: [BOSS_PLACEHOLDER_UNIT] });
  const rosters: Partial<Record<HeroTeamId, { player: PlayerId }[]>> = {};
  for (const [team, n] of Object.entries(sizes)) rosters[team as HeroTeamId] = players(team, n);
  const heroes = t.sim.startMatch(rosters);
  const r: Rig = { t, heroes, evs: [] };
  t.sim.services.match.skipPhase();
  run(r, 1);
  return r;
}
function run(r: Rig, n: number): void {
  for (let i = 0; i < n; i++) r.evs.push(...r.t.sim.step(r.t.drain()).events);
}
const members = (r: Rig, team: HeroTeamId) => [...r.t.sim.world.query(WaveMember).entities].filter((e) => r.t.sim.world.getOrThrow(e, WaveMember).team === team);
const wave = (r: Rig, team: HeroTeamId) => r.t.sim.world.getOrThrow(r.t.sim.progress.teamEntity(team), TeamWave);
const clearAll = (r: Rig, team: HeroTeamId) => {
  for (const e of members(r, team)) r.t.sim.despawn(e);
};
const heroesOf = (r: Rig, team: HeroTeamId) => [...r.heroes.values()].filter((h) => r.t.sim.world.getOrThrow(h, Team).team === team);
const killHeroes = (r: Rig, team: HeroTeamId) => {
  for (const h of heroesOf(r, team)) {
    r.t.sim.services.effects.enqueue({ type: 'damage', damageType: 'true', amount: { base: 1e6 } }, createEffectContext(r.t.sim.world, r.t.sim.stats, h, { kind: 'ability', id: 'ability.kill' }, 1, { target: h }));
  }
};
const SPAWN_TICKS = 40; // more than enough for a chunk's groups to finish spawning

describe('chunk release', () => {
  it('the first chunk spawns at wave start; the next one on its delay timer', () => {
    const r = rig([round([chunk(3, 3), chunk(3, 3)], { final: true })]);
    run(r, SPAWN_TICKS);
    expect(members(r, 'team1')).toHaveLength(3);
    run(r, secondsToTicks(3) - SPAWN_TICKS + 10);
    expect(members(r, 'team1')).toHaveLength(6);
  });

  it('the next chunk comes early once ≤ 25% of the previous one is alive; cleared only after the last chunk', () => {
    const r = rig([round([chunk(4, 30), chunk(4, 30)], { final: true })]);
    run(r, SPAWN_TICKS);
    clearAll(r, 'team1');
    run(r, 2);
    expect(wave(r, 'team1').outcome).toBe('fighting');
    run(r, SPAWN_TICKS);
    expect(members(r, 'team1')).toHaveLength(4);
    clearAll(r, 'team1');
    run(r, 2);
    expect(wave(r, 'team1').outcome).toBe('cleared');
  });

  it('a chunk is held while the arena has maxAlivePerArena wave creeps', () => {
    const big = WAVES.maxAlivePerArena - 10;
    const r = rig([round([chunk(big, 1), chunk(big, 1), chunk(big, 1)], { final: true })]);
    run(r, secondsToTicks(8));
    expect(members(r, 'team1')).toHaveLength(2 * big);
  });

  it('two teams progress independently', () => {
    const r = rig([round([chunk(3, 30), chunk(3, 30)], { final: true })], { team1: 3, team2: 3 });
    run(r, SPAWN_TICKS);
    clearAll(r, 'team1');
    run(r, SPAWN_TICKS);
    expect(members(r, 'team1')).toHaveLength(3);
    expect(members(r, 'team2')).toHaveLength(3);
    clearAll(r, 'team1');
    run(r, 2);
    expect(wave(r, 'team1').outcome).toBe('cleared');
    expect(wave(r, 'team2').outcome).toBe('fighting');
  });

  it('team size scales spawn counts (min 1), and scaled counts drive the chunk size', () => {
    const r = rig([round([chunk(4)], { final: true })], { team1: 1, team2: 3 });
    run(r, SPAWN_TICKS);
    expect(members(r, 'team1')).toHaveLength(Math.round(4 * 0.6));
    expect(members(r, 'team2')).toHaveLength(4);
  });
});

describe('wave outcomes', () => {
  it("a wipe fails only that team: its creeps are removed, no reward; the others keep fighting", () => {
    const r = rig([round([chunk(3, 30)], { final: true })], { team1: 2, team2: 2 });
    run(r, SPAWN_TICKS);
    const gold0 = r.t.sim.world.getOrThrow(heroesOf(r, 'team1')[0]!, Wallet).gold;
    killHeroes(r, 'team1');
    run(r, 3);
    expect(wave(r, 'team1').outcome).toBe('wiped');
    expect(members(r, 'team1')).toHaveLength(0);
    expect(wave(r, 'team2').outcome).toBe('fighting');
    expect(r.evs).toContainEqual({ type: 'teamWaveFailed', team: 'team1', round: 1, reason: 'wipe' });
    expect(r.evs.some((e) => e.type === 'teamWaveCleared')).toBe(false);
    expect(r.t.sim.world.getOrThrow(heroesOf(r, 'team1')[0]!, Wallet).gold).toBe(gold0);
  });

  it('the last creep and the last hero dying in the same tick is a wipe', () => {
    const r = rig([round([chunk(1, 30)], { final: true })], { team1: 1 });
    run(r, SPAWN_TICKS);
    const [creep] = members(r, 'team1');
    const [hero] = heroesOf(r, 'team1');
    r.t.sim.services.effects.enqueue({ type: 'damage', damageType: 'true', amount: { base: 1e6 } }, createEffectContext(r.t.sim.world, r.t.sim.stats, hero!, { kind: 'ability', id: 'ability.kill' }, 1, { target: creep! }));
    killHeroes(r, 'team1');
    run(r, 3);
    expect(wave(r, 'team1').outcome).toBe('wiped');
  });

  it('timing out emits teamWaveFailed(timeout) and removes the leftovers', () => {
    const r = rig([round([chunk(3, 30)], { final: true })]);
    run(r, secondsToTicks(WAVES.waveTimer.wave) + 2);
    expect(wave(r, 'team1').outcome).toBe('timedOut');
    expect(r.evs).toContainEqual({ type: 'teamWaveFailed', team: 'team1', round: 1, reason: 'timeout' });
    expect(members(r, 'team1')).toHaveLength(0);
  });

  it('a clear pays the round reward (gold per hero, XP to the team) and reports the time left and no deaths', () => {
    const r = rig([round([chunk(2, 30)], { final: true })], { team1: 2 });
    run(r, SPAWN_TICKS);
    const xp0 = r.t.sim.world.getOrThrow(r.t.sim.progress.teamEntity('team1'), TeamProgress).xp;
    clearAll(r, 'team1');
    run(r, 2);
    const ev = r.evs.find((e) => e.type === 'teamWaveCleared');
    expect(ev).toMatchObject({ type: 'teamWaveCleared', team: 'team1', round: 1, noDeaths: true });
    expect(ev && ev.type === 'teamWaveCleared' ? ev.secondsLeft : 0).toBeGreaterThan(WAVES.waveTimer.wave - 4);
    for (const h of heroesOf(r, 'team1')) expect(r.t.sim.world.getOrThrow(h, Wallet).gold).toBe(WAVES.roundClear.gold + WAVES.roundClear.goldPerRound);
    const p = r.t.sim.world.getOrThrow(r.t.sim.progress.teamEntity('team1'), TeamProgress);
    expect(p.level > 1 || p.xp - xp0 === WAVES.roundClear.xp + WAVES.roundClear.xpPerRound).toBe(true);
  });

  it('creep HP scales by round and team size', () => {
    const rounds = [round([chunk(1, 30)]), round([chunk(1, 30)]), round([chunk(1, 30)]), round([chunk(1, 30)]), round([chunk(1, 30)], { final: true })];
    const r = rig(rounds);
    run(r, SPAWN_TICKS);
    const hp1 = r.t.sim.stats.get(members(r, 'team1')[0]!, 'maxHp');
    expect(hp1).toBeCloseTo(220 * 1 * (0.6 + 0.2 * 3), 3);
    for (let i = 0; i < 4; i++) {
      r.t.sim.services.match.skipPhase(); // wave → timeout
      run(r, 2);
      r.t.sim.services.match.skipPhase(); // prep → wave
      run(r, 2);
    }
    run(r, SPAWN_TICKS);
    expect(r.t.sim.services.match.round()).toBe(5);
    expect(r.t.sim.stats.get(members(r, 'team1')[0]!, 'maxHp')).toBeCloseTo(220 * (1 + 0.22 * 4) * 1.2, 2);
  });

  it('a boss round spawns the boss with the first chunk', () => {
    const r = rig([round([chunk(2, 30)], { kind: 'boss', boss: { unit: BOSS_PLACEHOLDER_UNIT.id, spawn: 0 }, final: true })]);
    run(r, SPAWN_TICKS);
    const defs = members(r, 'team1').map((e) => r.t.sim.world.getOrThrow(e, UnitKind).defId);
    expect(defs.filter((d) => d === BOSS_PLACEHOLDER_UNIT.id)).toHaveLength(1);
  });

  it('debug creeps never count toward a wave, and skipPhase from a wave times out (never clears)', () => {
    const r = rig([round([chunk(1, 30)], { final: true })]);
    run(r, SPAWN_TICKS);
    r.t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: -24, y: -20 }, zone: 'arena1', team: 'enemies' });
    clearAll(r, 'team1');
    run(r, 2);
    expect(wave(r, 'team1').outcome).toBe('cleared');
    const r2 = rig([round([chunk(1, 30)], { final: true })]);
    run(r2, SPAWN_TICKS);
    r2.t.sim.services.match.skipPhase();
    run(r2, 2);
    expect(wave(r2, 'team1').outcome).toBe('timedOut');
  });

  it('dead heroes count for a wipe only when all of the team are dead', () => {
    const r = rig([round([chunk(2, 30)], { final: true })], { team1: 2 });
    run(r, SPAWN_TICKS);
    const [h1] = heroesOf(r, 'team1');
    r.t.sim.services.effects.enqueue({ type: 'damage', damageType: 'true', amount: { base: 1e6 } }, createEffectContext(r.t.sim.world, r.t.sim.stats, h1!, { kind: 'ability', id: 'ability.kill' }, 1, { target: h1! }));
    run(r, 3);
    expect(r.t.sim.world.has(h1!, Dead)).toBe(true);
    expect(wave(r, 'team1').outcome).toBe('fighting');
  });
});
