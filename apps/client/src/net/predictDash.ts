import { DASH_LEAD_TICKS, createDashStep, stepDash, type DashViewData, type MovementEnv, type ZoneId } from '@arena/shared';

/**
 * Where the predicted hero stands with respect to the server's dash (not input-derived: it is re-read from
 * the truth on every adopt, so it is not part of the per-seq control snapshot).
 */
export interface DashTrack {
  /** `startTick` of the synced dash this hero has followed, or −1. */
  dashStart: number;
  /** That dash has already ended in the prediction (arrived or stopped). */
  dashDone: boolean;
}

/** The hero fields a predicted dash tick reads and writes. */
export interface DashBody extends DashTrack {
  x: number;
  y: number;
  facing: number;
  radius: number;
  zone: ZoneId;
}

/**
 * What a server tick looks like under the synced dash:
 * - `none`: no dash governs it; steer as usual.
 * - `hold`: the dash was cast but has not started moving (DASH_LEAD_TICKS); steering is suspended.
 * - `dash`: one `stepDash`; steering is suspended (the move goal is kept).
 * - `ended`: the dash ended this tick (arrived or stopped by a pillar or the edge); steering runs this tick.
 */
export type DashTick = 'none' | 'hold' | 'dash' | 'ended';

const SCRATCH = createDashStep();

/** The own hero's synced `dashView` copied into `out`, or null while it doesn't dash (or a field is missing). */
export function readDashView(c: Record<string, Record<string, unknown> | undefined> | undefined, out: DashViewData): DashViewData | null {
  const v = c?.dashView;
  if (!v) return null;
  const { toX, toY, speed, startTick } = v;
  if (typeof toX !== 'number' || typeof toY !== 'number' || typeof speed !== 'number' || typeof startTick !== 'number') return null;
  out.toX = toX;
  out.toY = toY;
  out.speed = speed;
  out.startTick = startTick;
  return out;
}

/** The own hero's synced `orderView.droppedAt` (sim tick of its latest order drop), 0 when never. */
export function readOrdersDroppedAt(c: Record<string, Record<string, unknown> | undefined> | undefined): number {
  const v = c?.orderView?.droppedAt;
  return typeof v === 'number' ? v : 0;
}

/** Forgets the followed dash: called when the predicted hero adopts the server truth (the replay re-runs it). */
export function resetDashTrack(t: DashTrack): void {
  t.dashStart = -1;
  t.dashDone = false;
}

/**
 * Predicts server tick `serverTick` of the own hero under the synced dash `view` (movement.md, forced motion),
 * exactly as the server's ForcedMotionSystem does: no movement from the tick after the cast until
 * `startTick` (= cast tick + DASH_LEAD_TICKS), then one shared `stepDash` per tick against the same pillars
 * and zone until it arrives or stops. A new `startTick` is a new dash. Faces the dash direction.
 */
export function predictDashTick(h: DashBody, view: DashViewData | null, serverTick: number, dt: number, env: MovementEnv, step = SCRATCH): DashTick {
  if (!view) return 'none';
  if (view.startTick !== h.dashStart) {
    h.dashStart = view.startTick;
    h.dashDone = false;
  }
  if (h.dashDone || serverTick <= view.startTick - DASH_LEAD_TICKS) return 'none';
  const dx = view.toX - h.x;
  const dy = view.toY - h.y;
  if (dx !== 0 || dy !== 0) h.facing = Math.atan2(dy, dx); // the server turns the unit when the dash starts
  if (serverTick < view.startTick) return 'hold';
  stepDash(h.x, h.y, view.toX, view.toY, view.speed, dt, h.radius, env.zoneShape(h.zone), env.obstacles, step);
  h.x = step.x;
  h.y = step.y;
  if (!step.done) return 'dash';
  h.dashDone = true;
  return 'ended';
}
