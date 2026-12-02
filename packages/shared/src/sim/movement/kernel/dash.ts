import type { CircleObstacle, ZoneShape } from '../../../data/maps/types';
import { clampToZone } from '../zoneClamp';

/** Result of one `stepDash`: the new position, and whether the dash is over (point reached, or stopped). */
export interface DashStep {
  x: number;
  y: number;
  done: boolean;
}

export function createDashStep(): DashStep {
  return { x: 0, y: 0, done: false };
}

/** Below this distance the dash counts as arrived (and a zero-length dash ends at once). */
export const DASH_ARRIVE_EPS = 1e-9;

/** Fraction in [0, 1] of the move (mx, my) a disc can travel before touching circle (cx, cy, reach); 1 when free. */
function sweepObstacle(x: number, y: number, mx: number, my: number, cx: number, cy: number, reach: number): number {
  const fx = x - cx;
  const fy = y - cy;
  const c = fx * fx + fy * fy - reach * reach;
  const b = fx * mx + fy * my;
  // Already in contact: blocked when heading into it, free when heading away.
  if (c <= 0) return b < 0 ? 0 : 1;
  if (b >= 0) return 1;
  const a = mx * mx + my * my;
  const disc = b * b - a * c;
  if (disc < 0) return 1;
  const s = (-b - Math.sqrt(disc)) / a;
  return s >= 0 && s < 1 ? s : 1;
}

/** Fraction in [0, 1] of the move a disc of `radius` can travel before its body touches the zone edge. */
function sweepZone(x: number, y: number, mx: number, my: number, radius: number, s: ZoneShape): number {
  if (s.kind === 'rect') {
    let t = 1;
    const minX = s.x + radius;
    const maxX = s.x + s.w - radius;
    const minY = s.y + radius;
    const maxY = s.y + s.h - radius;
    if (mx > 0) t = Math.min(t, (maxX - x) / mx);
    else if (mx < 0) t = Math.min(t, (minX - x) / mx);
    if (my > 0) t = Math.min(t, (maxY - y) / my);
    else if (my < 0) t = Math.min(t, (minY - y) / my);
    return Math.max(0, t);
  }
  const reach = Math.max(0, s.r - radius);
  const fx = x - s.cx;
  const fy = y - s.cy;
  const c = fx * fx + fy * fy - reach * reach;
  const b = fx * mx + fy * my;
  // On (or past) the edge: blocked when heading outward.
  if (c >= 0) return b > 0 ? 0 : 1;
  const a = mx * mx + my * my;
  const s1 = (-b + Math.sqrt(b * b - a * c)) / a; // the exit root (c < 0, so it is positive)
  return Math.min(1, s1);
}

/**
 * One tick of a dash (movement.md, forced motion), shared by the server's ForcedMotionSystem and the client
 * predictor (pure; no world). Moves from (x, y) toward (toX, toY) by at most `speed × dt` and lands exactly
 * on the point when it is within reach. Only static geometry stops it: the first pillar or zone edge the
 * body would touch ends the dash in contact with it. Units never block a dash (the dasher is phasing).
 */
export function stepDash(
  x: number,
  y: number,
  toX: number,
  toY: number,
  speed: number,
  dt: number,
  radius: number,
  shape: ZoneShape | undefined,
  obstacles: readonly CircleObstacle[],
  out: DashStep,
): void {
  const dx = toX - x;
  const dy = toY - y;
  const dist = Math.hypot(dx, dy);
  if (!(dist > DASH_ARRIVE_EPS)) {
    out.x = x;
    out.y = y;
    out.done = true;
    return;
  }
  const reach = speed * dt;
  const arrives = dist <= reach;
  const k = arrives ? 1 : reach / dist;
  const mx = dx * k;
  const my = dy * k;
  let s = shape ? sweepZone(x, y, mx, my, radius, shape) : 1;
  for (const o of obstacles) {
    if (s <= 0) break;
    s = Math.min(s, sweepObstacle(x, y, mx, my, o.x, o.y, o.r + radius));
  }
  if (s >= 1) {
    out.x = arrives ? toX : x + mx;
    out.y = arrives ? toY : y + my;
    out.done = arrives;
  } else {
    out.x = x + mx * s;
    out.y = y + my * s;
    out.done = true;
  }
  // Rounding only: the sweep already ends inside the zone.
  if (shape) clampToZone(out, radius, shape);
}
