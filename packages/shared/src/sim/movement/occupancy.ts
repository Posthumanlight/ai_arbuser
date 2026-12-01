import type { EntityId, World } from '../../ecs';
import { Collider, Motion, Position } from '../components/core';
import { isActive } from '../combat/life';
import { isPhasing } from '../status/ccFlags';
import type { NavGrid } from './navGrid';

/** Engine tuning for path planning (not game balance). Draft values. */
export const OCC_STATIONARY_COST = 8;
export const OCC_MOVING_COST = 1;
/** A cell whose (self-excluded) cost reaches this counts as congested: paths avoid it, plans refresh. */
export const OCC_CONGESTION_THRESHOLD = 6;
/** Owners remembered per cell (so `self` can be excluded). Units beyond this still add cost but cannot be excluded. */
export const OCC_OWNERS_PER_CELL = 4;

/**
 * Per-tick footprint (collider radius + nav clearance) of every unit on the nav grid, used as extra A* cost and congestion test.
 * Stationary units weigh more than moving ones (movers clear out of the way). Rebuilt by
 * `stamp`; only cells touched last time are reset, and nothing allocates once warm.
 */
export class OccupancyGrid {
  private readonly total: Float32Array;
  private readonly ownerCount: Uint8Array;
  private readonly owners: Int32Array;
  private readonly ownerCost: Uint8Array;
  private readonly dirty: number[] = [];

  constructor(private readonly grid: NavGrid) {
    const n = grid.cols * grid.rows;
    this.total = new Float32Array(n);
    this.ownerCount = new Uint8Array(n);
    this.owners = new Int32Array(n * OCC_OWNERS_PER_CELL);
    this.ownerCost = new Uint8Array(n * OCC_OWNERS_PER_CELL);
  }

  /** `anyPhasing`: some unit may be phasing (CcFlagsSystem's count); false skips the per-unit phasing lookup. */
  stamp(world: World, anyPhasing = true): void {
    const { total, ownerCount, dirty } = this;
    for (let i = 0; i < dirty.length; i++) {
      const c = dirty[i]!;
      total[c] = 0;
      ownerCount[c] = 0;
    }
    dirty.length = 0;

    const g = this.grid;
    const cs = g.cellSize;
    for (const e of world.query(Position, Collider, Motion).entities) {
      if (!isActive(world, e) || (anyPhasing && isPhasing(world, e))) continue; // a phasing unit blocks no one, so it costs no one
      const p = world.getOrThrow(e, Position);
      // Inflated by the planning agent's radius: a cell centre inside this disc is a spot the agent cannot stand on.
      const r = world.getOrThrow(e, Collider).radius + g.clearance;
      const m = world.getOrThrow(e, Motion);
      const w = m.vx !== 0 || m.vy !== 0 ? OCC_MOVING_COST : OCC_STATIONARY_COST;
      const cx1 = g.cellX(p.x + r);
      const cy1 = g.cellY(p.y + r);
      for (let cy = g.cellY(p.y - r); cy <= cy1; cy++) {
        for (let cx = g.cellX(p.x - r); cx <= cx1; cx++) {
          if (!g.inBounds(cx, cy)) continue;
          // Closest point of the cell rectangle to the unit centre must lie inside its disc.
          const rx0 = g.originX + cx * cs;
          const ry0 = g.originY + cy * cs;
          const nx = Math.max(rx0, Math.min(p.x, rx0 + cs)) - p.x;
          const ny = Math.max(ry0, Math.min(p.y, ry0 + cs)) - p.y;
          if (nx * nx + ny * ny >= r * r) continue;
          this.add(cy * g.cols + cx, e, w);
        }
      }
    }
  }

  private add(cell: number, e: EntityId, w: number): void {
    const n = this.ownerCount[cell]!;
    if (this.total[cell] === 0) this.dirty.push(cell);
    this.total[cell] = this.total[cell]! + w;
    if (n < OCC_OWNERS_PER_CELL) {
      const slot = cell * OCC_OWNERS_PER_CELL + n;
      this.owners[slot] = e;
      this.ownerCost[slot] = w;
      this.ownerCount[cell] = n + 1;
    }
  }

  /**
   * Summed weight of all units on cell index `cell` (in bounds; nobody excluded) — `cost(cx, cy, -1)`
   * without the bounds check and owner scan, for the flow-field hot loop.
   */
  totalAt(cell: number): number {
    return this.total[cell]!;
  }

  /** Summed weight of units on the cell, excluding `self` (when among the first owners). */
  cost(cx: number, cy: number, self: number): number {
    if (!this.grid.inBounds(cx, cy)) return 0;
    const cell = cy * this.grid.cols + cx;
    let sum = this.total[cell]!;
    if (sum === 0) return 0;
    const base = cell * OCC_OWNERS_PER_CELL;
    const n = this.ownerCount[cell]!;
    for (let k = 0; k < n; k++) if (this.owners[base + k] === self) sum -= this.ownerCost[base + k]!;
    return sum;
  }
}
