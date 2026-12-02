import { describe, it } from 'vitest';
import { MATCH_LAYOUT, MATCH_MAP } from '../../data/maps/match';
import { buildRegistry } from '../../data/registry';
import { ROUNDS } from '../../data/rounds';
import { HERO_TEAMS, teamArena } from '../../data/teams';
import { UNIT_DEFS } from '../../data/units';
import { CHASER_UNIT } from '../../data/units/chaser';
import { WAVES } from '../../data/waves';
import type { System } from '../context';
import type { PlayerId } from '../intents/types';
import { createSimulation } from '../simulation';

declare const performance: { now(): number };
declare const console: { log(message: string): void };

const PER_ARENA = WAVES.maxAlivePerArena; // the chunk cap: the worst case per arena
const WARMUP_TICKS = 100;
const SAMPLE_TICKS = 400;

/**
 * A full room (ADR 0013): 4 teams × 3 heroes, each arena holding the chunk cap of 40 chasers, in a match in
 * prep (so the measured creeps are the bench's, not the spawner's). Reports the movement phase and the whole
 * step. Report only (no gate): it re-derives the per-room budget (movement.md, testing.md).
 */
function measure(): { movement: number[]; step: number[] } {
  let m0 = 0;
  const movement: number[] = [];
  // Extra systems run after the built-ins of their phase: from the end of `ai` to the end of `movement`.
  const before: System = { name: 'RoomProbeBefore', phase: 'ai', run: () => void (m0 = performance.now()) };
  const stop: System = { name: 'RoomProbeStop', phase: 'movement', run: () => void movement.push(performance.now() - m0) };
  const sim = createSimulation({ seed: 1, mode: 'match', data: buildRegistry({ units: UNIT_DEFS, map: MATCH_MAP, rounds: ROUNDS }), extraSystems: [before, stop] });
  const rosters: Partial<Record<(typeof HERO_TEAMS)[number], { player: PlayerId }[]>> = {};
  for (const team of HERO_TEAMS) rosters[team] = [0, 1, 2].map((i) => ({ player: `${team}-${i}` as PlayerId }));
  sim.startMatch(rosters);
  HERO_TEAMS.forEach((team, k) => {
    const c = MATCH_LAYOUT.centres[k]!;
    for (let i = 0; i < PER_ARENA; i++) {
      const a = (i / PER_ARENA) * Math.PI * 2;
      const r = 11 + (i % 4) * 1.2;
      sim.spawnUnit(CHASER_UNIT.id, { at: { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }, zone: teamArena(team), team: 'enemies' });
    }
  });
  const step: number[] = [];
  for (let k = 0; k < WARMUP_TICKS; k++) sim.step([]);
  movement.length = 0;
  for (let k = 0; k < SAMPLE_TICKS; k++) {
    const t0 = performance.now();
    sim.step([]);
    step.push(performance.now() - t0);
  }
  return { movement, step };
}

const fmt = (name: string, s: number[]) => {
  const v = [...s].sort((a, b) => a - b);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return `${name}: mean ${mean.toFixed(3)} ms, p50 ${v[v.length >> 1]!.toFixed(3)} ms, p95 ${v[Math.floor(v.length * 0.95)]!.toFixed(3)} ms, max ${v[v.length - 1]!.toFixed(3)} ms`;
};

describe('full room (MATCH_MAP, 12 heroes in 4 arenas + 160 chasers)', () => {
  it('reported', () => {
    const { movement, step } = measure();
    console.log(`room ${fmt('movement', movement)}; ${fmt('step', step)} (reported, no gate)\n`);
  });
});
