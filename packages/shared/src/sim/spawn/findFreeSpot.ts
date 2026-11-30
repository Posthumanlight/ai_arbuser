import type { World } from '../../ecs';
import type { ZoneId } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';
import type { SimServices } from '../context';
import { overlapsAny, type MovementEnv } from '../movement/kernel';
import { clampToZone, insideShape } from '../movement/zoneClamp';

const SPAWN_SEARCH_STEP = 0.25;
const SPAWN_SEARCH_RINGS = 60;
const SPAWN_SEARCH_ANGLES = 16;

/**
 * Nearest point (deterministic ring search) where a unit of `radius` overlaps nothing: used for spawns
 * and respawns. Rebuilds the spatial index first so it sees every unit placed so far.
 */
export function findFreeSpot(
  world: World,
  services: Pick<SimServices, 'spatial' | 'zones'>,
  env: MovementEnv,
  at: Vec2,
  radius: number,
  zone: ZoneId,
  /** A unit already in the world that is being placed (ignored as an obstacle). */
  self: number | null = null,
): Vec2 {
  const shape = services.zones.get(zone);
  services.spatial.rebuild(world);
  const isFree = (p: Vec2): boolean => !overlapsAny(env, self, zone, radius, p);
  const start = { x: at.x, y: at.y };
  if (shape) clampToZone(start, radius, shape);
  if (isFree(start)) return start;
  for (let ring = 1; ring <= SPAWN_SEARCH_RINGS; ring++) {
    for (let k = 0; k < SPAWN_SEARCH_ANGLES; k++) {
      const a = (k / SPAWN_SEARCH_ANGLES) * Math.PI * 2;
      const p = { x: start.x + Math.cos(a) * ring * SPAWN_SEARCH_STEP, y: start.y + Math.sin(a) * ring * SPAWN_SEARCH_STEP };
      if (shape && !insideShape(p.x, p.y, shape, radius)) continue;
      if (isFree(p)) return p;
    }
  }
  return start;
}
