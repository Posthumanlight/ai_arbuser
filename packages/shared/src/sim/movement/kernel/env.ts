import type { CircleObstacle, ZoneId, ZoneShape } from '../../../data/maps/types';

/** Preallocated, reusable list of nearby units (structure-of-arrays; no per-query allocation). */
export interface NeighbourBuf {
  count: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly r: Float64Array;
  /** Current velocity of each neighbour (for time-to-collision avoidance). */
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  /** Entity ids of the neighbours. */
  readonly id: Int32Array;
}

export function createNeighbourBuf(capacity: number): NeighbourBuf {
  return {
    count: 0,
    x: new Float64Array(capacity),
    y: new Float64Array(capacity),
    r: new Float64Array(capacity),
    vx: new Float64Array(capacity),
    vy: new Float64Array(capacity),
    id: new Int32Array(capacity),
  };
}

/**
 * What the movement kernel needs to know about the world (DIP). The server implements it over
 * the ECS; the client can implement it over its replicated snapshot for prediction.
 */
export interface MovementEnv {
  zoneShape(zone: ZoneId): ZoneShape | undefined;
  readonly obstacles: readonly CircleObstacle[];
  /**
   * Fills `out` with units in `zone` (excluding `self`) whose SURFACE may lie within `reach` of
   * (x, y). Implementations may over-include (the kernel does exact tests) and must stop at
   * `out.id.length` entries.
   */
  neighbours(x: number, y: number, reach: number, zone: ZoneId, self: number, out: NeighbourBuf): void;
}

/**
 * Fills a NeighbourBuf for one query, keeping the NEAREST units when there are more than it holds: a
 * nearer unit replaces the current farthest (no sort, no allocation), so the units that matter most
 * (the touching ones) are never the ones dropped. Shared by the server's worldEnv and the client's
 * prediction env.
 *
 *     fill.begin(out, x, y);
 *     for (each candidate) { const slot = fill.claim(qx, qy); if (slot < 0) continue; out.x[slot] = …; fill.placed(slot); }
 *     fill.end();
 */
export class NeighbourFill {
  private out: NeighbourBuf | null = null;
  private x = 0;
  private y = 0;
  private n = 0;
  private far = -1;
  private farD2 = -1;

  begin(out: NeighbourBuf, x: number, y: number): void {
    this.out = out;
    this.x = x;
    this.y = y;
    this.n = 0;
    this.far = -1;
    this.farD2 = -1;
  }

  /** Slot to write a unit at (qx, qy) into, or -1 when the buffer is full and it is not nearer than the farthest. */
  claim(qx: number, qy: number): number {
    if (this.n < this.out!.id.length) return this.n++;
    const d2 = (qx - this.x) * (qx - this.x) + (qy - this.y) * (qy - this.y);
    return d2 >= this.farD2 ? -1 : this.far;
  }

  /** Call after writing `slot`: once the buffer is full, re-finds the farthest entry when needed. */
  placed(slot: number): void {
    const out = this.out!;
    const cap = out.id.length;
    if (this.n < cap || (slot !== this.far && this.far >= 0)) return;
    this.far = 0;
    this.farD2 = -1;
    for (let i = 0; i < cap; i++) {
      const d2 = (out.x[i]! - this.x) * (out.x[i]! - this.x) + (out.y[i]! - this.y) * (out.y[i]! - this.y);
      if (d2 > this.farD2) {
        this.farD2 = d2;
        this.far = i;
      }
    }
  }

  /** Ends the query: sets `out.count`. */
  end(): void {
    this.out!.count = this.n;
    this.out = null;
  }
}
