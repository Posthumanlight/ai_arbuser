import { World } from '../ecs';
import { Collider, Motion, Position } from '../sim/components/core';
import type { OccupancyGrid } from '../sim/movement/occupancy';

/**
 * Stamps a dense 10x10 crowd (all the cells around the origin overlapping several footprints) into
 * `occupancy`: 40 stationary units (heavy cost) and 60 moving ones. The worst case for flow-field rebuilds.
 */
export function stampCrowd(occupancy: OccupancyGrid): void {
  const world = new World();
  for (let i = 0; i < 100; i++) {
    const e = world.create();
    world.add(e, Position, { x: ((i % 10) - 4.5) * 0.5, y: (Math.floor(i / 10) - 4.5) * 0.5 });
    world.add(e, Collider, { radius: 0.5 });
    world.add(e, Motion, { vx: i % 5 < 2 ? 0 : 1, vy: 0, goal: null, lastDist: Infinity, stuckTicks: 0 });
  }
  world.flush();
  occupancy.stamp(world);
}
