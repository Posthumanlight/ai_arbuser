import type { EntityId } from '../../ecs';
import type { ZoneShape } from '../../data/maps/types';
import { canInteract } from './canInteract';
import type { Seeker, TargetEnv } from './targetEnv';
import type { TargetFilter } from './types';

/** A circle of `radius` swept from (x, y) along the unit vector `dir` for `length`. */
export interface RayQuery {
  readonly seeker: Seeker;
  readonly filter: TargetFilter;
  readonly x: number;
  readonly y: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly length: number;
  readonly radius: number;
}

/**
 * `target`: the first unit touched (null when none). `distance`: how far the sweep got (to the touch, to a
 * blocker, or the full length). `blocked`: a pillar or the zone edge stopped it before any unit.
 */
export interface RayHit {
  target: EntityId | null;
  distance: number;
  blocked: boolean;
}

const candidates: EntityId[] = [];

/** Smallest t ≥ 0 where the swept centre comes within `reach` of (cx, cy); 0 when already within; Infinity if never. */
function entryT(q: RayQuery, cx: number, cy: number, reach: number): number {
  const ox = q.x - cx;
  const oy = q.y - cy;
  const c = ox * ox + oy * oy - reach * reach;
  if (c <= 0) return 0;
  const b = ox * q.dirX + oy * q.dirY;
  if (b >= 0) return Infinity; // moving away
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  return -b - Math.sqrt(disc);
}

/** Distance along the ray at which the swept circle reaches the zone boundary. */
function zoneExitT(q: RayQuery, s: ZoneShape): number {
  if (s.kind === 'circle') {
    const r = s.r - q.radius;
    if (r <= 0) return 0;
    const ox = q.x - s.cx;
    const oy = q.y - s.cy;
    const b = ox * q.dirX + oy * q.dirY;
    const c = ox * ox + oy * oy - r * r;
    if (c >= 0) return 0; // starts outside
    return -b + Math.sqrt(b * b - c);
  }
  let t = Infinity;
  const axis = (o: number, d: number, lo: number, hi: number): void => {
    if (d > 0) t = Math.min(t, (hi - q.radius - o) / d);
    else if (d < 0) t = Math.min(t, (lo + q.radius - o) / d);
  };
  axis(q.x, q.dirX, s.x, s.x + s.w);
  axis(q.y, q.dirY, s.y, s.y + s.h);
  return Math.max(0, t);
}

/**
 * Sweeps a circle along a segment and reports the first interacting unit it touches, unless a static
 * obstacle (pillar) or the zone edge comes first. Used by skillshot projectiles and line aim checks.
 * Ties between units at the same distance go to the lower id. Allocation-free.
 */
export function firstOnRay(env: TargetEnv, q: RayQuery, out: RayHit): void {
  const half = q.length / 2;
  env.candidates(q.x + q.dirX * half, q.y + q.dirY * half, half + q.radius, candidates);
  let bestT = Infinity;
  let best: EntityId | null = null;
  for (const e of candidates) {
    if (!canInteract(env, q.seeker, e, q.filter)) continue;
    const p = env.pos(e);
    if (!p) continue;
    const t = entryT(q, p.x, p.y, q.radius + env.radius(e));
    if (t < bestT || (t === bestT && best !== null && e < best)) {
      bestT = t;
      best = e;
    }
  }
  let blockT = Infinity;
  for (const o of env.obstacles) blockT = Math.min(blockT, entryT(q, o.x, o.y, o.r + q.radius));
  const shape = env.zoneShape(q.seeker.zone);
  if (shape) blockT = Math.min(blockT, zoneExitT(q, shape));

  if (best !== null && bestT <= q.length && bestT <= blockT) {
    out.target = best;
    out.distance = bestT;
    out.blocked = false;
  } else if (blockT <= q.length) {
    out.target = null;
    out.distance = blockT;
    out.blocked = true;
  } else {
    out.target = null;
    out.distance = q.length;
    out.blocked = false;
  }
}
