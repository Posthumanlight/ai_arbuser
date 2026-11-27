import { expect, it } from 'vitest';
import { ARENA_MAP } from '../../data/maps/arena';
import { stampCrowd } from '../../testing/crowd';
import { FlowField } from './flowField';
import { NavGrid } from './navGrid';
import { OccupancyGrid } from './occupancy';

declare const performance: { now(): number };

// Loose regression guard against an algorithmic blow-up (real target is ~1 ms, see __bench__). Timing in a
// unit test is noisy under parallel workers (one run hit 6.5 ms), so: long warm-up so the JIT has settled,
// median of 15 runs, and a ceiling (10 ms) an order of magnitude above the real cost. Precise numbers live in the bench.
it('congested ARENA_MAP rebuild: median of 15 runs < 10 ms', () => {
  const grid = new NavGrid(ARENA_MAP);
  const field = new FlowField(grid);
  const occ = new OccupancyGrid(grid);
  stampCrowd(occ);
  const heroes = [
    { x: 4, y: 0 },
    { x: 1.2, y: 3.8 },
    { x: -3.2, y: 2.3 },
    { x: -3.2, y: -2.3 },
    { x: 1.2, y: -3.8 },
  ];
  for (let i = 0; i < 10; i++) field.rebuild(heroes, 'arena', occ); // warm up
  const times: number[] = [];
  for (let i = 0; i < 15; i++) {
    const t0 = performance.now();
    field.rebuild(heroes, 'arena', occ);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  expect(times[7]!).toBeLessThan(10);
});
