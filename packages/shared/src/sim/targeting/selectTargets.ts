import type { EntityId } from '../../ecs';
import { canInteract } from './canInteract';
import type { Seeker, TargetEnv } from './targetEnv';
import type { TargetFilter, TargetSort } from './types';

/** Resolved (numeric) shape. A unit is inside when its body circle overlaps the shape. */
export type TargetShape =
  | { readonly kind: 'circle'; readonly x: number; readonly y: number; readonly r: number }
  /** `dir` is a unit vector; `halfAngle` in radians. */
  | { readonly kind: 'cone'; readonly x: number; readonly y: number; readonly dirX: number; readonly dirY: number; readonly halfAngle: number; readonly range: number }
  /** A `length` × `width` rectangle starting at (x, y) along the unit vector `dir`. */
  | { readonly kind: 'line'; readonly x: number; readonly y: number; readonly dirX: number; readonly dirY: number; readonly length: number; readonly width: number };

export interface TargetQuery {
  readonly seeker: Seeker;
  readonly filter: TargetFilter;
  readonly shape: TargetShape;
  /** `nearest` is measured from the shape's origin (circle centre, cone/line apex). Ties: lower entity id. */
  readonly sort?: TargetSort;
  readonly max?: number;
}

// Scratch (reused; selection runs synchronously, never re-entrantly).
const candidates: EntityId[] = [];
const picked: EntityId[] = [];
let keys = new Float64Array(64);

function inside(env: TargetEnv, e: EntityId, s: TargetShape): boolean {
  const p = env.pos(e);
  if (!p) return false;
  const r = env.radius(e);
  const dx = p.x - s.x;
  const dy = p.y - s.y;
  if (s.kind === 'circle') return dx * dx + dy * dy < (s.r + r) * (s.r + r);
  if (s.kind === 'cone') {
    const d = Math.hypot(dx, dy);
    if (d > s.range + r) return false;
    if (d <= r) return true; // the apex is inside the body
    const cos = (dx * s.dirX + dy * s.dirY) / d;
    const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
    return angle <= s.halfAngle + Math.asin(Math.min(1, r / d));
  }
  const along = dx * s.dirX + dy * s.dirY;
  const lateral = Math.abs(dx * s.dirY - dy * s.dirX);
  return along >= -r && along <= s.length + r && lateral <= s.width / 2 + r;
}

/** Centre and radius of a circle that contains the shape (broadphase query), written into `bound`. */
const bound = { x: 0, y: 0, r: 0 };
function bounds(s: TargetShape): void {
  if (s.kind === 'circle') {
    bound.x = s.x;
    bound.y = s.y;
    bound.r = s.r;
  } else if (s.kind === 'cone') {
    bound.x = s.x;
    bound.y = s.y;
    bound.r = s.range;
  } else {
    const h = s.length / 2;
    bound.x = s.x + s.dirX * h;
    bound.y = s.y + s.dirY * h;
    bound.r = Math.hypot(h, s.width / 2);
  }
}

const byId = (a: EntityId, b: EntityId): number => a - b;

function sortKey(env: TargetEnv, e: EntityId, q: TargetQuery): number {
  if (q.sort === 'lowestHp') return env.hp(e);
  const p = env.pos(e)!;
  return (p.x - q.shape.x) ** 2 + (p.y - q.shape.y) ** 2;
}

/**
 * Finds the units inside `q.shape` that `canInteract` with the seeker, optionally sorted and capped.
 * Writes them into `out` (cleared first) and returns the count. Deterministic: candidates are visited in
 * entity-id order and ties sort by id. Allocation-free after warm-up (module scratch).
 */
export function selectTargets(env: TargetEnv, q: TargetQuery, out: EntityId[]): number {
  out.length = 0;
  bounds(q.shape);
  env.candidates(bound.x, bound.y, bound.r, candidates);
  picked.length = 0;
  for (const e of candidates) if (canInteract(env, q.seeker, e, q.filter) && inside(env, e, q.shape)) picked.push(e);
  picked.sort(byId);
  if (q.sort) {
    if (keys.length < picked.length) keys = new Float64Array(picked.length * 2);
    // Insertion sort by (key, id): selections are small, and this avoids a comparator closure over a map.
    for (let i = 0; i < picked.length; i++) keys[i] = sortKey(env, picked[i]!, q);
    for (let i = 1; i < picked.length; i++) {
      const e = picked[i]!;
      const k = keys[i]!;
      let j = i - 1;
      while (j >= 0 && (keys[j]! > k || (keys[j] === k && picked[j]! > e))) {
        picked[j + 1] = picked[j]!;
        keys[j + 1] = keys[j]!;
        j--;
      }
      picked[j + 1] = e;
      keys[j + 1] = k;
    }
  }
  const n = q.max === undefined ? picked.length : Math.min(picked.length, q.max);
  for (let i = 0; i < n; i++) out.push(picked[i]!);
  return n;
}

const counted: EntityId[] = [];

/** How many units a selection would return (same rules as selectTargets, including `max`). */
export function countTargets(env: TargetEnv, q: TargetQuery): number {
  return selectTargets(env, q, counted);
}
