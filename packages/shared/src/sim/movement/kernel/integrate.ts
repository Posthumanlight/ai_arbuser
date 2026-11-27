import type { ZoneId } from '../../../data/maps/types';
import type { Vec2 } from '../../../math/vec2';
import type { MovementEnv } from './env';
import { resolveStep } from './resolve';

const FACING_MIN_SPEED = 0.01;

/** Result of `integrateStep`. `faced` is false when the unit is too slow to turn. */
export interface StepResult {
  x: number;
  y: number;
  facing: number;
  faced: boolean;
}

export function createStepResult(): StepResult {
  return { x: 0, y: 0, facing: 0, faced: false };
}

const from: Vec2 = { x: 0, y: 0 };
const to: Vec2 = { x: 0, y: 0 };
const resolved: Vec2 = { x: 0, y: 0 };

/** Moves `p` by v·dt, resolved MOBA-style (slide or stay, never push), and derives travel-direction facing. */
export function integrateStep(
  env: MovementEnv,
  self: number,
  zone: ZoneId,
  radius: number,
  p: Vec2,
  vx: number,
  vy: number,
  dt: number,
  out: StepResult,
): void {
  from.x = p.x;
  from.y = p.y;
  to.x = p.x + vx * dt;
  to.y = p.y + vy * dt;
  resolveStep(env, self, zone, radius, from, to, resolved);
  out.x = resolved.x;
  out.y = resolved.y;
  out.faced = Math.hypot(vx, vy) > FACING_MIN_SPEED;
  if (out.faced) out.facing = Math.atan2(vy, vx);
}
