import type { ZoneShape } from '../../../data/maps/types';
import type { Vec2 } from '../../../math/vec2';
import { findPath, type FindPathOptions } from '../astar';
import type { NavGrid } from '../navGrid';
import { clampToZone } from '../zoneClamp';

/** Below this length a joystick vector is no direction. */
const MIN_DIR = 1e-9;

/**
 * Move commands → goals, shared by the sim (IntentIngest, PathSystem) and the client's own-hero
 * prediction, so both turn the same command into the same goal and path.
 */

/** Joystick (`moveDir`): writes the unit direction of (dx, dy) into `out`; false when it is no direction (the goal clears). */
export function moveDirection(dx: number, dy: number, out: Vec2): boolean {
  const len = Math.hypot(dx, dy);
  if (!(Number.isFinite(len) && len > MIN_DIR)) return false;
  out.x = dx / len;
  out.y = dy / len;
  return true;
}

/**
 * Click destination (`moveTo`): writes (x, y), clamped so a body of `radius` fits inside the zone,
 * into `out`. False for a non-finite point (the command is ignored).
 */
export function moveTarget(x: number, y: number, radius: number, shape: ZoneShape | undefined, out: Vec2): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  out.x = x;
  out.y = y;
  if (shape) clampToZone(out, radius, shape);
  return true;
}

/**
 * Path for a move to `goal`: A* waypoints, each clamped into the band of the zone the body can reach
 * (grid cell centres near the edge can lie outside it). Null when unreachable: a point move is then
 * dropped (the sim and the predictor both clear the goal).
 */
export function planPath(
  nav: NavGrid,
  from: Vec2,
  goal: Vec2,
  radius: number,
  shape: ZoneShape | undefined,
  opts?: FindPathOptions,
): Vec2[] | null {
  const pts = findPath(nav, from, goal, opts);
  if (!pts) return null;
  if (shape) for (const p of pts) clampToZone(p, radius, shape);
  return pts;
}
