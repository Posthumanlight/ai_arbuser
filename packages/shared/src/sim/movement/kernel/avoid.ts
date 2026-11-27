import type { AvoidanceTuning } from '../../../data/movement';
import type { Vec2 } from '../../../math/vec2';
import type { NeighbourBuf } from './env';

const EPS = 1e-9;
const SIDE_EPS = 1e-6;

/**
 * Surface reach for the neighbour query: far enough that anything we could touch within the horizon
 * (at our speed plus the fastest unit's) is in the buffer.
 */
export function avoidReach(radius: number, speed: number, maxNeighbourSpeed: number, tuning: AvoidanceTuning): number {
  return radius + tuning.horizon * (speed + maxNeighbourSpeed) + tuning.contactMargin;
}

/**
 * Velocity along unit direction (dirX, dirY) at `speed`, bent sideways around neighbours it would
 * touch within `tuning.horizon` seconds (time-to-collision against their current velocity). Ties go
 * to the right-hand side, so two units never dance. When boxed in by idle neighbours the unit only
 * stops pressing into them (no state, so nothing can hold forever). Writes the velocity into `out`.
 */
export function avoidance(
  px: number,
  py: number,
  radius: number,
  dirX: number,
  dirY: number,
  speed: number,
  nb: NeighbourBuf,
  out: Vec2,
  tuning: AvoidanceTuning,
): void {
  const mvx = dirX * speed;
  const mvy = dirY * speed;
  let ax = 0;
  let ay = 0;
  for (let i = 0; i < nb.count; i++) {
    const rsum = radius + nb.r[i]!;
    const rx = nb.x[i]! - px;
    const ry = nb.y[i]! - py;
    const c = rx * rx + ry * ry - rsum * rsum;
    if (c <= 0) continue; // already touching: handled by the boxed-in rule below
    const wx = mvx - nb.vx[i]!; // our velocity relative to the neighbour
    const wy = mvy - nb.vy[i]!;
    const a = wx * wx + wy * wy;
    if (a < EPS) continue;
    const b = rx * wx + ry * wy;
    if (b <= 0) continue; // not closing
    const disc = b * b - a * c;
    if (disc < 0) continue; // miss
    const ttc = (b - Math.sqrt(disc)) / a;
    if (ttc >= tuning.horizon) continue;
    const cross = wx * ry - wy * rx; // > 0: neighbour is on the left of the relative motion
    const side = cross > SIDE_EPS ? -1 : cross < -SIDE_EPS ? 1 : -1; // go right when ambiguous
    const w = (1 - ttc / tuning.horizon) * tuning.gain;
    ax += side * -dirY * w;
    ay += side * dirX * w;
  }
  let vx = dirX + ax;
  let vy = dirY + ay;
  const len = Math.hypot(vx, vy);
  if (len > EPS) {
    vx /= len;
    vy /= len;
  }
  vx *= speed;
  vy *= speed;

  // Boxed in (e.g. a hero inside a ring of attackers) a sidestep only makes the unit shuffle back and
  // forth every tick. With idle neighbours touching on several sides, one straight ahead, drop the part
  // of the velocity that presses into any touching neighbour and keep the rest (it can still slide out).
  const idle2 = tuning.idleSpeed * tuning.idleSpeed;
  let touching = 0;
  let blockedAhead = false;
  for (let i = 0; i < nb.count; i++) {
    const rx = nb.x[i]! - px;
    const ry = nb.y[i]! - py;
    const d2 = rx * rx + ry * ry;
    const reach = radius + nb.r[i]! + tuning.contactMargin;
    if (d2 >= reach * reach || d2 < EPS) continue;
    if (nb.vx[i]! * nb.vx[i]! + nb.vy[i]! * nb.vy[i]! > idle2) continue;
    touching++;
    if ((rx * dirX + ry * dirY) / Math.sqrt(d2) >= tuning.blockedCone) blockedAhead = true;
  }
  if (touching >= tuning.boxedInContacts && blockedAhead) {
    for (let pass = 0; pass < tuning.slidePasses; pass++)
      for (let i = 0; i < nb.count; i++) {
        const rx = nb.x[i]! - px;
        const ry = nb.y[i]! - py;
        const d2 = rx * rx + ry * ry;
        const reach = radius + nb.r[i]! + tuning.contactMargin;
        if (d2 >= reach * reach || d2 < EPS) continue;
        const d = Math.sqrt(d2);
        const closing = (vx * rx + vy * ry) / d;
        if (closing <= 0) continue;
        vx -= (closing * rx) / d;
        vy -= (closing * ry) / d;
      }
  }
  out.x = vx;
  out.y = vy;
}
