import type { ZoneId } from '../../../data/maps/types';
import type { Vec2 } from '../../../math/vec2';
import { clampToZone, insideShape } from '../zoneClamp';
import { createNeighbourBuf, type MovementEnv, type NeighbourBuf } from './env';
import { OVERLAP_EPS, overlapsAny, QUERY_PAD } from './resolve';

const SEARCH_STEP = 0.25;
const SEARCH_RINGS = 60;
const SEARCH_ANGLES = 16;
/** Bodies in a row a preferred direction may carry the unit past before the ring search takes over. */
const MAX_PASSED_BODIES = 4;
const PASS_CAPACITY = 64;

/** Shared scratch (the sim is single-threaded and these calls never nest). */
const passBuf: NeighbourBuf = createNeighbourBuf(PASS_CAPACITY);

/**
 * Nearest point where a unit of `radius` overlaps nothing (units, pillars, the zone edge), by a deterministic
 * search over `env` (movement.md, free spots). Pure over the MovementEnv, so the server (spawns, revives,
 * phasing end, dash end) and the client's own-hero prediction (dash end) place a unit the same way.
 * - A free start (clamped into the zone) is kept.
 * - With a preferred direction `dir` (a dash's heading): the unit first continues along it past the bodies it
 *   overlaps, to where it touches the far surface of the last one (at most MAX_PASSED_BODIES in a row). If that
 *   spot is free and inside the zone, it wins: a dash onto a unit ends beyond it, never back where it came from.
 * - Otherwise rings of growing radius, each searched from `dir` outward (alternating sides, + first); without
 *   `dir`, from angle 0 (+x) counter-clockwise. The first free candidate wins; none: the clamped start.
 */
export function freeSpot(env: MovementEnv, at: Vec2, radius: number, zone: ZoneId, self: number | null = null, dir: Vec2 | null = null): Vec2 {
  const shape = env.zoneShape(zone);
  const start = { x: at.x, y: at.y };
  if (shape) clampToZone(start, radius, shape);
  if (!overlapsAny(env, self, zone, radius, start)) return start;
  const len = dir ? Math.hypot(dir.x, dir.y) : 0;
  const preferred = dir !== null && len > 0 && Number.isFinite(len);
  const ux = preferred ? dir.x / len : 1;
  const uy = preferred ? dir.y / len : 0;
  if (preferred) {
    const p = passBodies(env, self, zone, radius, start, ux, uy);
    if ((!shape || insideShape(p.x, p.y, shape, radius)) && !overlapsAny(env, self, zone, radius, p)) return p;
  }
  const base = Math.atan2(uy, ux);
  for (let ring = 1; ring <= SEARCH_RINGS; ring++) {
    for (let k = 0; k < SEARCH_ANGLES; k++) {
      // From `dir`: offsets 0, +1, −1, +2, −2, … +8 steps. Without it: k steps from +x (the original order).
      const a = preferred ? base + ((k % 2 === 1 ? (k + 1) / 2 : -k / 2) / SEARCH_ANGLES) * Math.PI * 2 : (k / SEARCH_ANGLES) * Math.PI * 2;
      const p = { x: start.x + Math.cos(a) * ring * SEARCH_STEP, y: start.y + Math.sin(a) * ring * SEARCH_STEP };
      if (shape && !insideShape(p.x, p.y, shape, radius)) continue;
      if (!overlapsAny(env, self, zone, radius, p)) return p;
    }
  }
  return start;
}

/**
 * From `from`, moves along the unit direction (ux, uy) until the unit no longer overlaps a body: each pass jumps
 * to where it leaves the farthest body it overlaps (touching its far surface), which may overlap the next one.
 */
function passBodies(env: MovementEnv, self: number | null, zone: ZoneId, radius: number, from: Vec2, ux: number, uy: number): Vec2 {
  const p = { x: from.x, y: from.y };
  for (let n = 0; n < MAX_PASSED_BODIES; n++) {
    env.neighbours(p.x, p.y, radius + QUERY_PAD, zone, self ?? -1, passBuf);
    let t = 0;
    for (let i = 0; i < passBuf.count; i++) {
      const min = radius + passBuf.r[i]!;
      const wx = passBuf.x[i]! - p.x;
      const wy = passBuf.y[i]! - p.y;
      const d2 = wx * wx + wy * wy;
      if (d2 >= (min - OVERLAP_EPS) ** 2) continue; // touching or apart
      const along = wx * ux + wy * uy;
      // Overlapping (d < min), so min² − across² > along² and the exit lies ahead (> 0).
      const exit = along + Math.sqrt(Math.max(0, min * min - (d2 - along * along)));
      if (exit > t) t = exit;
    }
    if (t === 0) break;
    p.x += ux * t;
    p.y += uy * t;
  }
  return p;
}
