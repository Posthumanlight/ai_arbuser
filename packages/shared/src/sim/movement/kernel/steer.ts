/** A waypoint within this distance counts as reached. */
export const WAYPOINT_REACH = 0.15;
const ARRIVE_RADIUS = 0.5;
const ARRIVE_EPSILON = 0.05;
/** Destination blocked (e.g. occupied): give up after this many no-progress ticks when close. */
const STUCK_TICKS_TO_ARRIVE = 8;
const STUCK_ARRIVE_RADIUS = 2;
/** Progress below this fraction of the possible step counts as "no progress". */
const PROGRESS_FRACTION = 0.25;

/**
 * No-progress tracking: a blocked destination (occupied by a unit) ends the move nearby.
 * The threshold scales with the achievable step, so the arrive slowdown never counts as "stuck".
 * Returns the new stuck-tick count.
 */
export function nextStuckTicks(stuckTicks: number, lastDist: number, dist: number, speed: number, dt: number): number {
  const expected = Math.min(speed * dt, lastDist);
  return lastDist - dist < expected * PROGRESS_FRACTION ? stuckTicks + 1 : 0;
}

/** Whether a move to the final point is finished (reached, or blocked close by). */
export function hasArrived(isLast: boolean, dist: number, stuckTicks: number): boolean {
  return isLast && (dist < ARRIVE_EPSILON || (stuckTicks >= STUCK_TICKS_TO_ARRIVE && dist < STUCK_ARRIVE_RADIUS));
}

/** Speed for this tick: slows into the final point and never overshoots it. */
export function arriveSpeed(speed: number, dist: number, isLast: boolean, dt: number): number {
  let v = speed;
  if (isLast && dist < ARRIVE_RADIUS) v = speed * (dist / ARRIVE_RADIUS);
  return Math.min(v, dist / dt);
}

/** No-progress tracking toward the current waypoint (the server keeps it on `Motion`). */
export interface ProgressTrack {
  lastDist: number;
  stuckTicks: number;
}

/**
 * One tick of point-goal steering, shared by the sim's SteeringSystem and the client's prediction:
 * advances along `points` (heading and new waypoint index → `out`) and the no-progress tracking in
 * `track`. Returns the speed to move at this tick, or -1 when the move is finished (arrived, or
 * blocked close by); `track` is then reset for the next move.
 */
export function steerToPoint(
  points: readonly { readonly x: number; readonly y: number }[],
  index: number,
  px: number,
  py: number,
  goalX: number,
  goalY: number,
  speed: number,
  dt: number,
  track: ProgressTrack,
  out: Heading,
): number {
  advancePath(points, index, px, py, goalX, goalY, out);
  if (out.advanced) {
    track.lastDist = Infinity;
    track.stuckTicks = 0;
  }
  track.stuckTicks = nextStuckTicks(track.stuckTicks, track.lastDist, out.dist, speed, dt);
  track.lastDist = out.dist;
  if (hasArrived(out.isLast, out.dist, track.stuckTicks)) {
    track.stuckTicks = 0;
    track.lastDist = Infinity;
    return -1;
  }
  return arriveSpeed(speed, out.dist, out.isLast, dt);
}

/** Result of `advancePath`: where to head this tick. */
export interface Heading {
  /** Waypoint index after advancing. */
  index: number;
  /** True when `index` moved (callers reset no-progress tracking). */
  advanced: boolean;
  /** True when aiming at the final point (last waypoint, or the goal when there are no waypoints). */
  isLast: boolean;
  /** Unit direction to the target. */
  dx: number;
  dy: number;
  /** Distance to the target. */
  dist: number;
}

export function createHeading(): Heading {
  return { index: 0, advanced: false, isLast: true, dx: 0, dy: 0, dist: 0 };
}

/**
 * Skips waypoints already within reach, then writes the heading to the next target into `out`.
 * With no waypoints, aims straight at (goalX, goalY).
 */
export function advancePath(
  points: readonly { readonly x: number; readonly y: number }[],
  index: number,
  px: number,
  py: number,
  goalX: number,
  goalY: number,
  out: Heading,
): void {
  let tx = goalX;
  let ty = goalY;
  let i = index;
  let isLast = true;
  if (points.length > 0) {
    while (i < points.length - 1) {
      const wp = points[i]!;
      if (Math.hypot(wp.x - px, wp.y - py) > WAYPOINT_REACH) break;
      i++;
    }
    const t = points[i]!;
    tx = t.x;
    ty = t.y;
    isLast = i === points.length - 1;
  }
  const dx = tx - px;
  const dy = ty - py;
  const dist = Math.hypot(dx, dy);
  out.index = i;
  out.advanced = i !== index;
  out.isLast = isLast;
  out.dist = dist;
  out.dx = dist > 0 ? dx / dist : 0;
  out.dy = dist > 0 ? dy / dist : 0;
}

/**
 * Follow-goal steering: like `advancePath`, but on the final leg it aims at the LIVE goal (which keeps
 * moving) instead of the last planned waypoint. Writes the heading into `out`.
 */
export function followHeading(
  points: readonly { readonly x: number; readonly y: number }[],
  index: number,
  px: number,
  py: number,
  goalX: number,
  goalY: number,
  out: Heading,
): void {
  advancePath(points, index, px, py, goalX, goalY, out);
  if (!out.isLast || points.length === 0) return;
  const dx = goalX - px;
  const dy = goalY - py;
  const dist = Math.hypot(dx, dy);
  out.dist = dist;
  out.dx = dist > 0 ? dx / dist : 0;
  out.dy = dist > 0 ? dy / dist : 0;
}

/** Anything that can say which way to walk from a point (a flow field). */
export interface FlowSampler {
  sample(x: number, y: number, out: { x: number; y: number }): boolean;
}

/**
 * Flow-goal steering: writes the unit direction from (px, py) into `out`. False means the field has
 * no direction there (unreachable, or standing at the source) and the unit should stand still.
 */
export function flowHeading(field: FlowSampler | undefined, px: number, py: number, out: { x: number; y: number }): boolean {
  return field !== undefined && field.sample(px, py, out);
}
