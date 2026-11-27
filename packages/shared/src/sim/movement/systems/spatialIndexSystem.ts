import type { System } from '../../context';

/** Final rebuild of the spatial index so later phases query settled positions. */
export function createSpatialIndexSystem(): System {
  return {
    name: 'SpatialIndexSystem',
    phase: 'movement',
    run(world, ctx) {
      ctx.services.spatial.rebuild(world);
    },
  };
}
