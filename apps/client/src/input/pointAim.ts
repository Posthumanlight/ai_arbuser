import type { Vec2 } from '@arena/shared';

/** A release within this distance (px) of the button centre is a tap: the pointer never left a 64 px button. */
export const POINT_AIM_TAP_PX = 32;
/**
 * Drag length (px from the button centre) that aims at the ability's full range; longer drags clamp. It must
 * fit the room around every point-capable button on the smallest landscape screen (640×360): the Q button's
 * centre is 64 px from the bottom edge and E's 64 px from the right edge, so full range has to be reachable
 * within 64 px in every direction (the layout test checks it).
 */
export const POINT_AIM_FULL_PX = 60;

/**
 * Mobile aim for a `point` ability (controls-ux.md): the drag from the button centre, in screen pixels,
 * becomes the cast point's offset from the hero in sim units. The direction maps straight to the sim
 * (fixed camera yaw: screen right = sim +x, screen down = sim +y) and the drag length to the distance,
 * linearly, so `POINT_AIM_FULL_PX` is the full `range` and longer drags clamp to it. A tap (the pointer
 * never left the button) returns null: the caller uses aim assist instead (Review Focus 5), so a tap
 * never asks for a zero-length cast. Writes into `out` when given.
 */
export function pointAim(drag: Vec2, range: number, out: Vec2 = { x: 0, y: 0 }): Vec2 | null {
  const len = Math.hypot(drag.x, drag.y);
  if (!(len > POINT_AIM_TAP_PX)) return null;
  const dist = Math.max(0, range) * Math.min(1, len / POINT_AIM_FULL_PX);
  out.x = (drag.x / len) * dist;
  out.y = (drag.y / len) * dist;
  return out;
}
