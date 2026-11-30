import { describe, it } from 'vitest';
import { ARENA_MAP } from '../../data/maps/arena';
import { buildRegistry } from '../../data/registry';
import { CHASER_UNIT } from '../../data/units/chaser';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { PlayerId, QueuedIntent } from '../intents/types';
import type { System } from '../context';
import { createSimulation } from '../simulation';

declare const performance: { now(): number };
declare const console: { log(message: string): void };

const HEROES = [
  { x: 4, y: 0 },
  { x: 1.2, y: 3.8 },
  { x: -3.2, y: 2.3 },
  { x: -3.2, y: -2.3 },
  { x: 1.2, y: -3.8 },
];
const CHASERS = 100;
const WARMUP_TICKS = 100;
const SAMPLE_TICKS = 400;

/**
 * Combat cost per tick (phases combat → effects → stats → death), with 5 heroes and 100 chasers fighting
 * and the heroes casting Arc Bolt every second. Reported only (no gate): the movement bench owns the
 * 2 ms budget; this shows what fighting adds. Probes: an extra movement-phase system (after the built-ins)
 * starts the clock, an extra death-phase system stops it.
 */
function measure(): number[] {
  let t0 = 0;
  const samples: number[] = [];
  const start: System = { name: 'CombatProbeStart', phase: 'movement', run: () => void (t0 = performance.now()) };
  const stop: System = { name: 'CombatProbeStop', phase: 'death', run: () => void samples.push(performance.now() - t0) };
  const sim = createSimulation({ seed: 1, data: buildRegistry({ units: [DUMMY_UNIT, CHASER_UNIT], map: ARENA_MAP }), extraSystems: [start, stop] });
  HEROES.forEach((at, i) => sim.spawnUnit(DUMMY_UNIT.id, { at, zone: 'arena', team: 'heroes', owner: `bench${i}` as PlayerId }));
  for (let i = 0; i < CHASERS; i++) {
    const a = (i / CHASERS) * Math.PI * 2;
    const r = 11 + (i % 5) * 0.8;
    sim.spawnUnit(CHASER_UNIT.id, { at: { x: Math.cos(a) * r, y: Math.sin(a) * r }, zone: 'arena', team: 'enemies' });
  }
  let seq = 0;
  const step = (k: number): void => {
    const inbox: QueuedIntent[] = [];
    if (k % 20 === 0) {
      HEROES.forEach((_, i) => {
        const a = k * 0.07 + i * 1.3;
        inbox.push({ player: `bench${i}` as PlayerId, seq: seq++, intent: { type: 'cast', slot: 'Q', x: Math.cos(a) * 20, y: Math.sin(a) * 20 } });
      });
    }
    sim.step(inbox);
  };
  for (let k = 0; k < WARMUP_TICKS; k++) step(k);
  samples.length = 0;
  for (let k = WARMUP_TICKS; k < WARMUP_TICKS + SAMPLE_TICKS; k++) step(k);
  return samples;
}

describe('combat phases (ARENA_MAP, 5 heroes + 100 chasers fighting)', () => {
  it('reported', () => {
    const s = measure().sort((a, b) => a - b);
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    console.log(`combat phases: mean ${mean.toFixed(3)} ms, p50 ${s[s.length >> 1]!.toFixed(3)} ms, p95 ${s[Math.floor(s.length * 0.95)]!.toFixed(3)} ms, max ${s[s.length - 1]!.toFixed(3)} ms (reported, no gate)
`);
  });
});
