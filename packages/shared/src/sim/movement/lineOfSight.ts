import type { Vec2 } from '../../math/vec2';
import type { NavGrid } from './navGrid';

/** True when planning should avoid the cell (crowded). Optional extra blocker for line of sight. */
export type CongestedFn = (cx: number, cy: number) => boolean;

/**
 * Supercover traversal (Amanatides–Woo): every cell the segment touches must be walkable.
 * When the segment crosses a cell corner exactly, both side cells must be walkable, so paths
 * can never squeeze diagonally between two blocked cells.
 */
function segmentClear(grid: NavGrid, ax: number, ay: number, bx: number, by: number, congested?: CongestedFn): boolean {
  const cs = grid.cellSize;
  const x0 = (ax - grid.originX) / cs;
  const y0 = (ay - grid.originY) / cs;
  const x1 = (bx - grid.originX) / cs;
  const y1 = (by - grid.originY) / cs;
  let cx = Math.floor(x0);
  let cy = Math.floor(y0);
  const ex = Math.floor(x1);
  const ey = Math.floor(y1);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const stepX = Math.sign(dx);
  const stepY = Math.sign(dy);
  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  let tMaxX = dx > 0 ? (cx + 1 - x0) / dx : dx < 0 ? (x0 - cx) / -dx : Infinity;
  let tMaxY = dy > 0 ? (cy + 1 - y0) / dy : dy < 0 ? (y0 - cy) / -dy : Infinity;

  if (!grid.walkable(cx, cy) || (congested && congested(cx, cy))) return false;
  let guard = grid.cols + grid.rows + 4;
  while ((cx !== ex || cy !== ey) && guard-- > 0) {
    // No further cell boundary before the segment ends (floating-point drift near the end cell).
    if (Math.min(tMaxX, tMaxY) > 1 + 1e-12) break;
    if (Math.abs(tMaxX - tMaxY) < 1e-12) {
      if (!grid.walkable(cx + stepX, cy) || !grid.walkable(cx, cy + stepY)) return false;
      if (congested && (congested(cx + stepX, cy) || congested(cx, cy + stepY))) return false;
      cx += stepX;
      cy += stepY;
      tMaxX += tDeltaX;
      tMaxY += tDeltaY;
    } else if (tMaxX < tMaxY) {
      cx += stepX;
      tMaxX += tDeltaX;
    } else {
      cy += stepY;
      tMaxY += tDeltaY;
    }
    if (!grid.walkable(cx, cy) || (congested && congested(cx, cy))) return false;
  }
  return grid.walkable(ex, ey) && !(congested && congested(ex, ey));
}

/**
 * True when a disc of radius `clearance` can travel from a to b over walkable cells.
 * Clearance is approximated by also testing the two parallel edge segments. With `congested`,
 * the centre line must also avoid congested cells (the edge segments are not tested for it).
 */
export function hasLineOfSight(grid: NavGrid, a: Vec2, b: Vec2, clearance: number, congested?: CongestedFn): boolean {
  if (!segmentClear(grid, a.x, a.y, b.x, b.y, congested)) return false;
  if (clearance <= 0) return true;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len === 0) return true;
  const nx = (-(b.y - a.y) / len) * clearance;
  const ny = ((b.x - a.x) / len) * clearance;
  return segmentClear(grid, a.x + nx, a.y + ny, b.x + nx, b.y + ny) && segmentClear(grid, a.x - nx, a.y - ny, b.x - nx, b.y - ny);
}
