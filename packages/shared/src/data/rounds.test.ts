import { describe, expect, it } from 'vitest';
import { ARENA_MAP } from './maps/arena';
import { MATCH_MAP } from './maps/match';
import { buildRegistry } from './registry';
import { ROUNDS, type RoundDef } from './rounds';
import { SCALING } from './scaling';
import { SCORE } from './score';
import { UNIT_DEFS } from './units';
import { BOSS_PLACEHOLDER_UNIT } from './units/bossPlaceholder';
import { WAVES } from './waves';

const build = (rounds: readonly RoundDef[]) => buildRegistry({ units: UNIT_DEFS, map: MATCH_MAP, rounds });
const wave = (over: Partial<RoundDef> = {}): RoundDef => ({
  kind: 'wave',
  chunks: [{ groups: [{ creep: 'unit.chaser', count: 4, spawn: 0, interval: 0.4 }], delay: 10 }],
  ...over,
});

describe('round catalog', () => {
  it('validates against the unit catalog and the match map', () => {
    const r = build(ROUNDS);
    expect(r.rounds()).toHaveLength(12);
  });

  it('12 rounds: bosses on 4, 8 and 12, PvP after 3, 6 and 9, the last one final', () => {
    expect(ROUNDS).toHaveLength(12);
    expect(ROUNDS.map((r, i) => (r.kind === 'boss' ? i + 1 : 0)).filter(Boolean)).toEqual([4, 8, 12]);
    expect(ROUNDS.map((r, i) => (r.pvpAfter ? i + 1 : 0)).filter(Boolean)).toEqual([3, 6, 9]);
    expect(ROUNDS.map((r) => r.final ?? false)).toEqual([...Array<boolean>(11).fill(false), true]);
    for (const r of ROUNDS.filter((x) => x.kind === 'boss')) expect(r.boss?.unit).toBe(BOSS_PLACEHOLDER_UNIT.id);
  });

  it('waves grow from 2 chunks of 4 to 6 chunks of 8', () => {
    const size = (r: RoundDef) => r.chunks.map((c) => c.groups.reduce((n, g) => n + g.count, 0));
    expect(size(ROUNDS[0]!)).toEqual([4, 4]);
    expect(size(ROUNDS[11]!)).toEqual([8, 8, 8, 8, 8, 8]);
  });

  it('draft numbers', () => {
    expect(WAVES).toMatchObject({ prepSeconds: 15, waveTimer: { wave: 90, boss: 150 }, releaseWhenAliveFrac: 0.25, maxAlivePerArena: 40 });
    expect(SCALING).toMatchObject({ hpPerRound: 0.22, damagePerRound: 0.12, teamSize: { hpBase: 0.6, hpPer: 0.2, countBase: 0.4, countPer: 0.2 } });
    expect(SCORE).toMatchObject({ damagePer: 100, kill: 1, eliteKill: 5, boss: 100, roundClear: 30, perSecondsLeft: 2, noDeath: 20 });
    expect(BOSS_PLACEHOLDER_UNIT.radius).toBeLessThanOrEqual(MATCH_MAP.navClearance);
  });

  it('pacing: with every wave timer maxed, the PvE part stays under 25 minutes (the ~21 min target is an average)', () => {
    const total = ROUNDS.reduce((s, r) => s + WAVES.prepSeconds + (r.kind === 'boss' ? WAVES.waveTimer.boss : WAVES.waveTimer.wave), 0);
    expect(total).toBeLessThanOrEqual(25 * 60);
  });
});

describe('round validation', () => {
  it('rejects an unknown creep', () => {
    expect(() => build([wave({ chunks: [{ groups: [{ creep: 'unit.nope', count: 1, spawn: 0, interval: 1 }], delay: 5 }], final: true })])).toThrow(/unknown creep 'unit\.nope'/);
  });
  it('rejects an unknown boss and a boss round without a boss', () => {
    expect(() => build([wave({ kind: 'boss', boss: { unit: 'unit.nope', spawn: 0 }, final: true })])).toThrow(/unknown boss/);
    expect(() => build([wave({ kind: 'boss', final: true })])).toThrow(/needs a boss/);
  });
  it('rejects a spawn index outside the arena spawn points', () => {
    expect(() => build([wave({ chunks: [{ groups: [{ creep: 'unit.chaser', count: 1, spawn: 99, interval: 1 }], delay: 5 }], final: true })])).toThrow(/spawn index/);
  });
  it('rejects non-positive counts, intervals and delays', () => {
    expect(() => build([wave({ chunks: [{ groups: [{ creep: 'unit.chaser', count: 0, spawn: 0, interval: 1 }], delay: 5 }], final: true })])).toThrow(/count/);
    expect(() => build([wave({ chunks: [{ groups: [{ creep: 'unit.chaser', count: 1, spawn: 0, interval: 0 }], delay: 5 }], final: true })])).toThrow(/interval/);
    expect(() => build([wave({ chunks: [{ groups: [{ creep: 'unit.chaser', count: 1, spawn: 0, interval: 1 }], delay: 0 }], final: true })])).toThrow(/delay/);
  });
  it('rejects rounds whose last one is not final, or a final before the end', () => {
    expect(() => build([wave(), wave()])).toThrow(/final/);
    expect(() => build([wave({ final: true }), wave({ final: true })])).toThrow(/final/);
  });
  it('a registry without rounds (sandbox, unit tests) is valid', () => {
    expect(() => buildRegistry({ units: UNIT_DEFS, map: ARENA_MAP })).not.toThrow();
  });
});
