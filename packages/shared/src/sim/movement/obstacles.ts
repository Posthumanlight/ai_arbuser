import type { CircleObstacle } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';

/** Pushes a disc of `radius` at `p` fully out of every static obstacle it overlaps (mutates `p`). */
export function pushOutOfObstacles(p: Vec2, radius: number, obstacles: readonly CircleObstacle[]): void {
  for (const o of obstacles) {
    const min = o.r + radius;
    let dx = p.x - o.x;
    let dy = p.y - o.y;
    const d2 = dx * dx + dy * dy;
    if (d2 >= min * min) continue;
    let d = Math.sqrt(d2);
    if (d < 1e-9) {
      dx = 1;
      dy = 0;
      d = 1;
    }
    p.x = o.x + (dx / d) * min;
    p.y = o.y + (dy / d) * min;
  }
}

/** True when a disc of `radius` at `p` overlaps any obstacle by more than `eps`. */
export function overlapsObstacle(p: Vec2, radius: number, obstacles: readonly CircleObstacle[], eps = 1e-6): boolean {
  for (const o of obstacles) {
    const min = o.r + radius - eps;
    if ((p.x - o.x) ** 2 + (p.y - o.y) ** 2 < min * min) return true;
  }
  return false;
}
