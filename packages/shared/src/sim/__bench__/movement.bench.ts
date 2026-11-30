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
const WARMUP_TICKS = 300;
const SAMPLE_TICKS = 600;
const TARGET_P95_MS = 2;

/**
 * Movement phase only (spatial index -> occupancy -> flow field -> path -> slots -> steering -> integrate),
 * timed by two probes: `casting` is the phase right before `movement`, and an extra movement system
 * runs after all built-in movement systems (extraSystems run after built-ins within their phase).
 */
function measure(): number[] {
  let t0 = 0;
  const samples: number[] = [];
  const start: System = { name: 'MovementProbeStart', phase: 'casting', run: () => void (t0 = performance.now()) };
  const stop: System = {
    name: 'MovementProbeStop',
    phase: 'movement',
    run: () => void samples.push(performance.now() - t0),
  };
  const sim = createSimulation({
    seed: 1,
    // Movement only: auto-attacks stripped so the crowd scenario stays the M2/M3 one (fights kill heroes and reshape it).
    data: buildRegistry({ units: [DUMMY_UNIT, CHASER_UNIT].map((u) => ({ ...u, attack: undefined })), map: ARENA_MAP }),
    extraSystems: [start, stop],
  });
  HEROES.forEach((at, i) => sim.spawnUnit(DUMMY_UNIT.id, { at, zone: 'arena', team: 'heroes', owner: `bench${i}` as PlayerId }));
  for (let i = 0; i < CHASERS; i++) {
    const a = (i / CHASERS) * Math.PI * 2;
    const r = 11 + (i % 5) * 0.8; // inside aggro radius of the hero cluster's edge, outside the pillars
    sim.spawnUnit(CHASER_UNIT.id, { at: { x: Math.cos(a) * r, y: Math.sin(a) * r }, zone: 'arena', team: 'enemies' });
  }
  // Heroes wander (a new heading every second) so the crowd keeps re-routing around them.
  let seq = 0;
  const step = (k: number): void => {
    const inbox: QueuedIntent[] = [];
    if (k % 20 === 0) {
      HEROES.forEach((_, i) => {
        const a = k * 0.07 + i * 1.3;
        inbox.push({ player: `bench${i}` as PlayerId, seq: seq++, intent: { type: 'moveDir', dx: Math.cos(a), dy: Math.sin(a) } });
      });
    }
    sim.step(inbox);
  };
  for (let k = 0; k < WARMUP_TICKS; k++) step(k);
  samples.length = 0;
  for (let k = WARMUP_TICKS; k < WARMUP_TICKS + SAMPLE_TICKS; k++) step(k);
  return samples;
}

// Run with `npm run bench`. Prints the movement-phase cost for 5 heroes + 100 chasers chasing (warm).
describe('movement phase (ARENA_MAP, 5 heroes + 100 chasers)', () => {
  it('p95 <= 2 ms', () => {
    const s = measure().sort((a, b) => a - b);
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    const p95 = s[Math.floor(s.length * 0.95)]!;
    const verdict = p95 <= TARGET_P95_MS ? 'OK' : 'OVER TARGET';
    console.log(`movement phase: mean ${mean.toFixed(3)} ms, p50 ${s[s.length >> 1]!.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms, max ${s[s.length - 1]!.toFixed(3)} ms (${verdict}, target p95 <= ${TARGET_P95_MS} ms)
`);
  });
});
