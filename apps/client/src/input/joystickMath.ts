import type { Vec2 } from '@arena/shared';

/**
 * Stick vector from a drag in screen pixels: `(current − origin) / radiusPx`, clamped to unit length,
 * and zero while its length is inside the dead zone (a fraction of the radius). Not rescaled past the
 * dead zone: the server normalises the direction anyway (moveDir), so only the angle matters.
 */
export function joystickVector(origin: Vec2, current: Vec2, radiusPx: number, deadZone = 0.1): Vec2 {
  const x = (current.x - origin.x) / radiusPx;
  const y = (current.y - origin.y) / radiusPx;
  const len = Math.hypot(x, y);
  if (!(len >= deadZone) || len === 0) return { x: 0, y: 0 };
  const k = len > 1 ? 1 / len : 1;
  return { x: x * k, y: y * k };
}
