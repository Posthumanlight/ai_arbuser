import { stepYaw } from '@arena/visuals';

/**
 * A per-frame position jump longer than this (units) is a teleport, respawn or snap correction, so the unit faces
 * its target at once. The shown positions come from interpolation / prediction, whose per-frame step at the fastest
 * legitimate motion (a 22 u/s dash at a 0.1 s frame) is 2.2 u < 3 u; the dt cap bounds the smoothing step, not the
 * pose. A longer hitch moves a unit further and snapping then is wanted.
 */
export const SNAP_DISTANCE = 3;

interface YawState {
  shown: number;
  target: number;
  x: number;
  y: number;
}

/**
 * Smooths each unit's drawn facing towards its sim facing (visual only: the sim facing, aim assist and
 * prediction are untouched). Call `beginFrame(dt)` once per frame, then `facing` once per unit; the only
 * per-unit allocation is its state when first seen.
 */
export class FacingSmoother {
  private readonly units = new Map<string, YawState>();
  private dt = 0;

  beginFrame(dt: number): void {
    this.dt = dt;
  }

  /** The facing to draw this frame: the target on first sight, on `snap` or after a position jump, else eased. */
  facing(id: string, x: number, y: number, target: number, turnTime: number, snap = false): number {
    let s = this.units.get(id);
    if (!s) {
      s = { shown: target, target, x, y };
      this.units.set(id, s);
      return target;
    }
    const jumped = Math.hypot(x - s.x, y - s.y) > SNAP_DISTANCE;
    s.shown = snap || jumped ? target : stepYaw(s.shown, target, this.dt, turnTime);
    s.target = target;
    s.x = x;
    s.y = y;
    return s.shown;
  }

  remove(id: string): void {
    this.units.delete(id);
  }

  /** The shown and target facing of a unit (DEV debug), or null for an unknown id. */
  debugOf(id: string): { shown: number; target: number } | null {
    const s = this.units.get(id);
    return s ? { shown: s.shown, target: s.target } : null;
  }
}
