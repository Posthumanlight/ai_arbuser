/** Angular error (degrees) a full 180 degree turn may still have left after its `turnTime`. */
export const TURN_SETTLE_DEGREES = 2;

const TWO_PI = Math.PI * 2;
const HALVINGS_FOR_FULL_TURN = Math.log2(180 / TURN_SETTLE_DEGREES);

/** `angle` wrapped into [-PI, PI]. */
export function wrapAngle(angle: number): number {
  const a = angle % TWO_PI;
  if (a > Math.PI) return a - TWO_PI;
  if (a < -Math.PI) return a + TWO_PI;
  return a;
}

/**
 * One frame of an exponential turn from `current` towards `target` (radians, the short way round). The half-life
 * comes from `turnTime` so a 180 degree turn is within `TURN_SETTLE_DEGREES` of the target after `turnTime`
 * seconds; the step is frame-rate independent and never overshoots. A NaN input returns `target`.
 */
export function stepYaw(current: number, target: number, dt: number, turnTime: number): number {
  if (Number.isNaN(current) || Number.isNaN(target)) return target;
  const delta = wrapAngle(target - current);
  const halfLife = turnTime / HALVINGS_FOR_FULL_TURN;
  const k = halfLife > 0 ? 1 - 2 ** (-Math.max(0, dt) / halfLife) : 1;
  return wrapAngle(current + delta * k);
}
