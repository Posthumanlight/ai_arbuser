import type { ZoneId } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';
import type { NavGrid } from './navGrid';
import type { OccupancyGrid } from './occupancy';

/** Integer edge costs (x10 of the step length) so a bucket queue (Dial) can replace the heap. */
const ORTHO = 10;
const DIAG = 14;
/** Occupancy is scaled to integers and capped so the largest edge stays below BUCKETS. */
const OCC_SCALE = 10;
const OCC_CAP = 20;
const BUCKETS = 256;
const NDX: readonly number[] = [1, -1, 0, 0, 1, 1, -1, -1];
const NDY: readonly number[] = [0, 0, 1, -1, 1, -1, 1, -1];

/**
 * Multi-source shortest paths over one zone of the nav grid, from the cells of the source units
 * (heroes). Entering a cell costs its step length plus its occupancy (integers), so crowded cells
 * repel and followers fan out around a target. Dial's bucket queue (intrusive doubly linked
 * lists, one entry per cell) over the zone's bounding box; each reached cell stores a unit
 * direction toward its cheapest neighbour, and `sample` blends the four nearest cells'
 * directions. Scratch is generation-stamped: nothing grid-sized is cleared or allocated per rebuild.
 */
export class FlowField {
  private readonly dist: Int32Array;
  private readonly dirX: Float32Array;
  private readonly dirY: Float32Array;
  /** Stamp == gen: the cell has a direction. */
  private readonly dirGen: Uint32Array;
  private readonly seen: Uint32Array;
  private readonly closed: Uint32Array;
  private readonly order: Int32Array;
  private readonly next: Int32Array;
  private readonly prev: Int32Array;
  private readonly head = new Int32Array(BUCKETS).fill(-1);
  /** 1 where the cell is walkable and in `maskZone`. */
  private readonly mask: Uint8Array;
  private maskZone: ZoneId | null = null;
  private minCx = 0;
  private maxCx = -1;
  private minCy = 0;
  private maxCy = -1;
  private gen = 0;
  private sources = 0;
  private queued = 0;
  private rebuilds = 0;

  constructor(private readonly grid: NavGrid) {
    const n = grid.cols * grid.rows;
    this.dist = new Int32Array(n);
    this.dirX = new Float32Array(n);
    this.dirY = new Float32Array(n);
    this.dirGen = new Uint32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.order = new Int32Array(n);
    this.next = new Int32Array(n);
    this.prev = new Int32Array(n);
    this.mask = new Uint8Array(n);
  }

  /** How many times `rebuild` ran (test seam for cadence checks). */
  get rebuildCount(): number {
    return this.rebuilds;
  }

  /** Number of source cells of the last rebuild (0: the field is empty). */
  get sourceCount(): number {
    return this.sources;
  }

  private prepareZone(zone: ZoneId): void {
    if (this.maskZone === zone) return;
    const g = this.grid;
    this.mask.fill(0);
    this.minCx = g.cols;
    this.minCy = g.rows;
    this.maxCx = -1;
    this.maxCy = -1;
    for (let cy = 0; cy < g.rows; cy++) {
      for (let cx = 0; cx < g.cols; cx++) {
        if (!g.walkable(cx, cy) || g.zoneAt(cx, cy) !== zone) continue;
        this.mask[cy * g.cols + cx] = 1;
        if (cx < this.minCx) this.minCx = cx;
        if (cx > this.maxCx) this.maxCx = cx;
        if (cy < this.minCy) this.minCy = cy;
        if (cy > this.maxCy) this.maxCy = cy;
      }
    }
    this.maskZone = zone;
  }

  private link(cell: number, d: number): void {
    const b = d % BUCKETS;
    const h = this.head[b]!;
    this.next[cell] = h;
    this.prev[cell] = -1;
    if (h !== -1) this.prev[h] = cell;
    this.head[b] = cell;
  }

  private unlink(cell: number): void {
    const p = this.prev[cell]!;
    const n = this.next[cell]!;
    if (p === -1) this.head[this.dist[cell]! % BUCKETS] = n;
    else this.next[p] = n;
    if (n !== -1) this.prev[n] = p;
  }

  private seed(cx: number, cy: number): void {
    const g = this.grid;
    if (!g.inBounds(cx, cy)) return;
    const i = cy * g.cols + cx;
    if (this.mask[i] === 0 || this.seen[i] === this.gen) return;
    this.seen[i] = this.gen;
    this.dist[i] = 0;
    this.sources++;
    this.link(i, 0);
    this.queued++;
  }

  rebuild(sources: readonly Vec2[], zone: ZoneId, occupancy: OccupancyGrid): void {
    const g = this.grid;
    const { dist, seen, closed, order, dirGen, dirX, dirY, mask, next, prev, head } = this;
    const cols = g.cols;
    this.prepareZone(zone);
    this.rebuilds++;
    if (++this.gen === 0xffffffff) {
      seen.fill(0);
      closed.fill(0);
      dirGen.fill(0);
      this.gen = 1;
    }
    const gen = this.gen;
    this.sources = 0;
    this.queued = 0;

    for (let k = 0; k < sources.length; k++) {
      const s = sources[k]!;
      const cx = g.cellX(s.x);
      const cy = g.cellY(s.y);
      if (g.inBounds(cx, cy) && mask[cy * cols + cx] === 1) this.seed(cx, cy);
      else for (let n = 0; n < 8; n++) this.seed(cx + NDX[n]!, cy + NDY[n]!); // body overlaps a blocked cell
    }

    const x0 = this.minCx;
    const x1 = this.maxCx;
    const y0 = this.minCy;
    const y1 = this.maxCy;
    let reached = 0;
    let queued = this.queued; // local in the hot loop
    for (let d = 0; queued > 0; d++) {
      const b = d % BUCKETS;
      for (let cur = head[b]!; cur !== -1; cur = head[b]!) {
        const nx0 = next[cur]!;
        head[b] = nx0;
        if (nx0 !== -1) prev[nx0] = -1;
        queued--;
        closed[cur] = gen;
        order[reached++] = cur;
        const cx = cur % cols;
        const cy = (cur - cx) / cols;
        for (let n = 0; n < 8; n++) {
          const dx = NDX[n]!;
          const dy = NDY[n]!;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;
          const ni = ny * cols + nx;
          if (mask[ni] === 0 || closed[ni] === gen) continue;
          if (n >= 4 && (mask[cur + dx] === 0 || mask[cur + dy * cols] === 0)) continue;
          const occ = occupancy.totalAt(ni); // in bounds (zone box); no unit is excluded
          const nd = d + (n < 4 ? ORTHO : DIAG) + (occ === 0 ? 0 : Math.round(Math.min(occ, OCC_CAP) * OCC_SCALE));
          if (seen[ni] !== gen) {
            seen[ni] = gen;
            dist[ni] = nd;
            this.link(ni, nd);
            queued++;
          } else if (nd < dist[ni]!) {
            this.unlink(ni);
            dist[ni] = nd;
            this.link(ni, nd);
          }
        }
      }
    }

    this.queued = queued;

    // Direction of each non-source reached cell: toward its cheapest reached neighbour.
    for (let k = 0; k < reached; k++) {
      const cell = order[k]!;
      if (dist[cell] === 0) continue;
      const cx = cell % cols;
      const cy = (cell - cx) / cols;
      let best = dist[cell]!;
      let bx = 0;
      let by = 0;
      for (let n = 0; n < 8; n++) {
        const dx = NDX[n]!;
        const dy = NDY[n]!;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;
        const ni = ny * cols + nx;
        if (closed[ni] !== gen || dist[ni]! >= best) continue;
        if (n >= 4 && (mask[cell + dx] === 0 || mask[cell + dy * cols] === 0)) continue;
        best = dist[ni]!;
        bx = dx;
        by = dy;
      }
      if (bx === 0 && by === 0) continue;
      const len = bx !== 0 && by !== 0 ? Math.SQRT2 : 1; // == Math.hypot(bx, by) for steps in {-1, 0, 1}
      dirX[cell] = bx / len;
      dirY[cell] = by / len;
      dirGen[cell] = gen;
    }
  }

  /**
   * Writes the unit direction toward the nearest source at (x, y) (bilinear blend of the four
   * surrounding cells' directions). False when nothing there leads to a source (unreachable,
   * unwalkable, or standing in a source cell).
   */
  sample(x: number, y: number, out: Vec2): boolean {
    const g = this.grid;
    const fx = (x - g.originX) / g.cellSize - 0.5;
    const fy = (y - g.originY) / g.cellSize - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    let sx = 0;
    let sy = 0;
    let wsum = 0;
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < 2; i++) {
        const cx = x0 + i;
        const cy = y0 + j;
        if (!g.inBounds(cx, cy)) continue;
        const c = cy * g.cols + cx;
        if (this.dirGen[c] !== this.gen) continue;
        const w = (i === 0 ? 1 - tx : tx) * (j === 0 ? 1 - ty : ty);
        sx += this.dirX[c]! * w;
        sy += this.dirY[c]! * w;
        wsum += w;
      }
    }
    const len = Math.hypot(sx, sy);
    if (wsum <= 1e-9 || len <= 1e-9) return false;
    // The containing cell itself must be reachable (blending must not leak through walls).
    const own = g.cellY(y) * g.cols + g.cellX(x);
    if (!g.inBounds(g.cellX(x), g.cellY(y)) || this.dirGen[own] !== this.gen) return false;
    out.x = sx / len;
    out.y = sy / len;
    return true;
  }
}

/** One field per zone, rebuilt by the FlowFieldSystem (a shared service so any system can sample it). */
export class FlowFields {
  private readonly fields = new Map<ZoneId, FlowField>();
  readonly zones: readonly ZoneId[];

  constructor(grid: NavGrid, zones: readonly ZoneId[]) {
    this.zones = zones;
    for (const z of zones) this.fields.set(z, new FlowField(grid));
  }

  field(zone: ZoneId): FlowField | undefined {
    return this.fields.get(zone);
  }
}
