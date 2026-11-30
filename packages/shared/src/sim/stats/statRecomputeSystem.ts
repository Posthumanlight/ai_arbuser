import type { System } from '../context';
import { Stats } from '../components/core';

/** Phase `stats`: recomputes units whose modifiers or level changed (StatService marks them dirty). */
export function createStatRecomputeSystem(): System {
  return {
    name: 'StatRecomputeSystem',
    phase: 'stats',
    run(world, ctx) {
      for (const e of world.query(Stats).entities) if (world.getOrThrow(e, Stats).dirty) ctx.services.stats.recompute(e);
    },
  };
}
