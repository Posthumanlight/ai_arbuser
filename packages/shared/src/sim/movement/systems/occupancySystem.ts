import type { System } from '../../context';

/** Stamps unit footprints onto the occupancy grid so path planning can avoid crowds. */
export function createOccupancySystem(): System {
  return {
    name: 'OccupancySystem',
    phase: 'movement',
    run(world, ctx) {
      ctx.services.occupancy.stamp(world, ctx.services.ccCounts.phasing > 0);
    },
  };
}
