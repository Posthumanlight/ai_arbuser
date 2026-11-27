import type { ArenaMapDef, ZoneId } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';
import { insideShape } from './zoneClamp';

const NO_ZONE = 255;

/**
 * Static navigation grid built from map data: a cell is walkable iff its centre lies inside a
 * zone and outside every blocked rect. Shared by server sim and client predictor.
 */
export class NavGrid {
  readonly cellSize: number;
  /** Agent radius the grid was built for (cell centres are valid centres for units of this radius). */
  readonly clearance: number;
  readonly originX: number;
  readonly originY: number;
  readonly cols: number;
  readonly rows: number;
  private readonly zoneIds: readonly ZoneId[];
  /** Per cell: index into zoneIds, or NO_ZONE when not walkable. */
  private readonly cells: Uint8Array;

  constructor(map: ArenaMapDef) {
    const cs = map.cellSize;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const z of map.zones) {
      const s = z.shape;
      const [x0, y0, x1, y1] = s.kind === 'circle' ? [s.cx - s.r, s.cy - s.r, s.cx + s.r, s.cy + s.r] : [s.x, s.y, s.x + s.w, s.y + s.h];
      minX = Math.min(minX, x0);
      minY = Math.min(minY, y0);
      maxX = Math.max(maxX, x1);
      maxY = Math.max(maxY, y1);
    }
    this.cellSize = cs;
    this.clearance = map.navClearance;
    this.originX = Math.floor(minX / cs) * cs - cs;
    this.originY = Math.floor(minY / cs) * cs - cs;
    this.cols = Math.ceil((maxX - this.originX) / cs) + 1;
    this.rows = Math.ceil((maxY - this.originY) / cs) + 1;
    this.zoneIds = map.zones.map((z) => z.id);
    this.cells = new Uint8Array(this.cols * this.rows).fill(NO_ZONE);

    // Built for an agent of radius `navClearance`: walls, rects and pillars are inflated by it, so a
    // walkable cell centre is a place the unit's body can actually stand.
    const c = map.navClearance;
    for (let cy = 0; cy < this.rows; cy++) {
      for (let cx = 0; cx < this.cols; cx++) {
        const { x, y } = this.cellCenter(cx, cy);
        const blocked =
          map.blocked.some((b) => x > b.x - c && x < b.x + b.w + c && y > b.y - c && y < b.y + b.h + c) ||
          map.obstacles.some((o) => (x - o.x) ** 2 + (y - o.y) ** 2 < (o.r + c) ** 2);
        if (blocked) continue;
        const zi = map.zones.findIndex((z) => insideShape(x, y, z.shape, c));
        if (zi >= 0) this.cells[cy * this.cols + cx] = zi;
      }
    }
  }

  /** Allocation-free cell column of a world x (hot paths; `worldToCell` allocates). */
  cellX(x: number): number {
    return Math.floor((x - this.originX) / this.cellSize);
  }

  cellY(y: number): number {
    return Math.floor((y - this.originY) / this.cellSize);
  }

  worldToCell(x: number, y: number): { cx: number; cy: number } {
    return { cx: Math.floor((x - this.originX) / this.cellSize), cy: Math.floor((y - this.originY) / this.cellSize) };
  }

  cellCenter(cx: number, cy: number): Vec2 {
    return { x: this.originX + (cx + 0.5) * this.cellSize, y: this.originY + (cy + 0.5) * this.cellSize };
  }

  inBounds(cx: number, cy: number): boolean {
    return cx >= 0 && cy >= 0 && cx < this.cols && cy < this.rows;
  }

  walkable(cx: number, cy: number): boolean {
    return this.inBounds(cx, cy) && this.cells[cy * this.cols + cx] !== NO_ZONE;
  }

  zoneAt(cx: number, cy: number): ZoneId | null {
    if (!this.inBounds(cx, cy)) return null;
    const z = this.cells[cy * this.cols + cx]!;
    return z === NO_ZONE ? null : (this.zoneIds[z] ?? null);
  }

  /** Centre of the walkable cell nearest to (x, y) in `zone` (any zone when null). Deterministic. */
  nearestWalkable(x: number, y: number, zone: ZoneId | null): Vec2 | null {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    let best = -1;
    let bestD = Infinity;
    const cs = this.cellSize;
    for (let i = 0; i < this.cells.length; i++) {
      const z = this.cells[i]!;
      if (z === NO_ZONE || (zone !== null && this.zoneIds[z] !== zone)) continue;
      // Inline cell centre: no per-cell allocation (hot path for click-outside goals).
      const cx = i % this.cols;
      const dx = this.originX + (cx + 0.5) * cs - x;
      const dy = this.originY + ((i - cx) / this.cols + 0.5) * cs - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best < 0 ? null : this.cellCenter(best % this.cols, Math.floor(best / this.cols));
  }
}
