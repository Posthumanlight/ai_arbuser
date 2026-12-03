import type { World } from '../../ecs';
import type { ZoneId } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';
import type { SimServices } from '../context';
import { freeSpot, type MovementEnv } from '../movement/kernel';

/**
 * Nearest free point for a unit of `radius` (the shared `freeSpot` ring search; with `dir`, along it first): used
 * for spawns, respawns, phasing that ends and dash ends. Rebuilds the spatial index first so it sees every unit
 * placed so far.
 */
export function findFreeSpot(
  world: World,
  services: Pick<SimServices, 'spatial'>,
  env: MovementEnv,
  at: Vec2,
  radius: number,
  zone: ZoneId,
  /** A unit already in the world that is being placed (ignored as an obstacle). */
  self: number | null = null,
  /** Preferred direction (a dash's heading): continue past the bodies along it before searching rings. */
  dir: Vec2 | null = null,
): Vec2 {
  services.spatial.rebuild(world);
  return freeSpot(env, at, radius, zone, self, dir);
}
