import type { ZoneId } from '../../../data/maps/types';
import type { Vec2 } from '../../../math/vec2';
import { overlapsObstacle, pushOutOfObstacles } from '../obstacles';
import { clampToZone } from '../zoneClamp';
import { createNeighbourBuf, type MovementEnv, type NeighbourBuf } from './env';

const ITERATIONS = 3;
/** Overlap tolerance: bodies closer than the sum of radii by more than this overlap (touching does not). */
export const OVERLAP_EPS = 1e-6;
/** Neighbours may have moved since the spatial index was built (<= one step); pad the query. */
export const QUERY_PAD = 0.5;
const SCRATCH_CAPACITY = 256;

/** Shared scratch (the sim is single-threaded and these calls never nest). */
const scratch: NeighbourBuf = createNeighbourBuf(SCRATCH_CAPACITY);

/**
 * MOBA-style movement resolution (ADR 0009): only the MOVER is adjusted. It slides along zone
 * walls, pillars and other units; if it would still overlap anything it does not move at all.
 * Nobody is ever pushed, so a valid (non-overlapping) world stays valid.
 * `out` must not alias `from`.
 */
export function resolveStep(env: MovementEnv, self: number, zone: ZoneId, radius: number, from: Vec2, to: Vec2, out: Vec2): void {
  const shape = env.zoneShape(zone);
  out.x = to.x;
  out.y = to.y;
  for (let i = 0; i < ITERATIONS; i++) {
    if (shape) clampToZone(out, radius, shape);
    pushOutOfObstacles(out, radius, env.obstacles);
    pushOutOfUnits(env, self, zone, radius, out);
  }
  if (shape) clampToZone(out, radius, shape);
  if (overlapsAny(env, self, zone, radius, out)) {
    out.x = from.x;
    out.y = from.y;
  }
}

function pushOutOfUnits(env: MovementEnv, self: number, zone: ZoneId, radius: number, p: Vec2): void {
  env.neighbours(p.x, p.y, radius + QUERY_PAD, zone, self, scratch);
  for (let i = 0; i < scratch.count; i++) {
    const qx = scratch.x[i]!;
    const qy = scratch.y[i]!;
    const min = radius + scratch.r[i]!;
    let dx = p.x - qx;
    let dy = p.y - qy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= min * min) continue;
    let d = Math.sqrt(d2);
    if (d < 1e-9) {
      // Coincident centres: deterministic direction based on id order.
      dx = self < scratch.id[i]! ? -1 : 1;
      dy = 0;
      d = 1;
    }
    p.x = qx + (dx / d) * min;
    p.y = qy + (dy / d) * min;
  }
}

/** True when a disc at `p` overlaps a pillar or another unit in the same zone (`self` null: nobody excluded). */
export function overlapsAny(env: MovementEnv, self: number | null, zone: ZoneId, radius: number, p: Vec2): boolean {
  if (overlapsObstacle(p, radius, env.obstacles)) return true;
  env.neighbours(p.x, p.y, radius + QUERY_PAD, zone, self ?? -1, scratch);
  for (let i = 0; i < scratch.count; i++) {
    const min = radius + scratch.r[i]! - OVERLAP_EPS;
    if ((p.x - scratch.x[i]!) ** 2 + (p.y - scratch.y[i]!) ** 2 < min * min) return true;
  }
  return false;
}
