import { describe, it } from 'vitest';
import { ARENA_MAP } from '../../../data/maps/arena';
import { stampCrowd } from '../../../testing/crowd';
import { FlowField } from '../flowField';
import { NavGrid } from '../navGrid';
import { OccupancyGrid } from '../occupancy';

const HEROES = [
  { x: 4, y: 0 },
  { x: 1.2, y: 3.8 },
  { x: -3.2, y: 2.3 },
  { x: -3.2, y: -2.3 },
  { x: 1.2, y: -3.8 },
];

function prepare(crowded: boolean): () => void {
  const grid = new NavGrid(ARENA_MAP);
  const field = new FlowField(grid);
  const occ = new OccupancyGrid(grid);
  if (crowded) stampCrowd(occ);
  field.rebuild(HEROES, 'arena', occ);
  return () => field.rebuild(HEROES, 'arena', occ);
}

// Run with `npm run bench` (verbose reporter prints the table). Not part of `npm test`.
describe('FlowField.rebuild (ARENA_MAP, 5 hero sources)', () => {
  it('empty occupancy', async ({ bench }) => {
    await bench('rebuild, empty occupancy', prepare(false)).run();
  });
  it('congested occupancy (100 units, 40 stationary)', async ({ bench }) => {
    await bench('rebuild, congested occupancy', prepare(true)).run();
  });
});
