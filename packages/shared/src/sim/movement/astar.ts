import { isFiniteVec, type Vec2 } from '../../math/vec2';
import { hasLineOfSight, type CongestedFn } from './lineOfSight';
import type { NavGrid } from './navGrid';

const SQRT2 = Math.SQRT2;
const NEIGHBOURS: readonly (readonly [number, number, number])[] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, SQRT2],
  [1, -1, SQRT2],
  [-1, 1, SQRT2],
  [-1, -1, SQRT2],
];

const octile = (ax: number, ay: number, bx: number, by: number): number => {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return dx + dy + (SQRT2 - 2) * Math.min(dx, dy);
};

/** Min-heap of cell indices ordered by (f, h, index) — fully deterministic tie-breaking. */
class OpenHeap {
  private readonly items: number[] = [];
  constructor(
    private readonly f: Float64Array,
    private readonly h: Float64Array,
  ) {}
  get size(): number {
    return this.items.length;
  }
  clear(): void {
    this.items.length = 0;
  }
  private less(a: number, b: number): boolean {
    const fa = this.f[a]!;
    const fb = this.f[b]!;
    if (fa !== fb) return fa < fb;
    const ha = this.h[a]!;
    const hb = this.h[b]!;
    if (ha !== hb) return ha < hb;
    return a < b;
  }
  push(i: number): void {
    const it = this.items;
    it.push(i);
    let k = it.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (!this.less(it[k]!, it[p]!)) break;
      [it[k], it[p]] = [it[p]!, it[k]!];
      k = p;
    }
  }
  pop(): number {
    const it = this.items;
    const top = it[0]!;
    const last = it.pop()!;
    if (it.length > 0) {
      it[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < it.length && this.less(it[l]!, it[m]!)) m = l;
        if (r < it.length && this.less(it[r]!, it[m]!)) m = r;
        if (m === k) break;
        [it[k], it[m]] = [it[m]!, it[k]!];
        k = m;
      }
    }
    return top;
  }
}

/**
 * Per-grid A* buffers, reused across calls (hot-path rule: no per-call allocation of grid-sized
 * arrays). A cell's g/f/h/came are valid only when its `seen` stamp equals the current generation;
 * `closed` uses the same stamping, so nothing is ever cleared with fill().
 */
interface Scratch {
  readonly g: Float64Array;
  readonly f: Float64Array;
  readonly h: Float64Array;
  readonly came: Int32Array;
  readonly seen: Uint32Array;
  readonly closed: Uint32Array;
  readonly open: OpenHeap;
  gen: number;
}

const scratchByGrid = new WeakMap<NavGrid, Scratch>();

function scratchFor(grid: NavGrid): Scratch {
  let s = scratchByGrid.get(grid);
  if (!s) {
    const n = grid.cols * grid.rows;
    const f = new Float64Array(n);
    const h = new Float64Array(n);
    s = { g: new Float64Array(n), f, h, came: new Int32Array(n), seen: new Uint32Array(n), closed: new Uint32Array(n), open: new OpenHeap(f, h), gen: 0 };
    scratchByGrid.set(grid, s);
  }
  s.gen++;
  if (s.gen === 0xffffffff) {
    s.seen.fill(0);
    s.closed.fill(0);
    s.gen = 1;
  }
  s.open.clear();
  return s;
}

export interface FindPathOptions {
  /** Expansion cap; returns null when exceeded. Default 20000. */
  readonly maxExpanded?: number;
  /** Agent radius used by line-of-sight smoothing. Default 0. */
  readonly clearance?: number;
  /** Extra cost of entering a cell (crowds). Absent: plain distance. Callers pass a reused closure. */
  readonly cost?: (cx: number, cy: number) => number;
  /** Cells that line-of-sight shortcuts must not cross. Callers pass a reused closure. */
  readonly congested?: CongestedFn;
}

/**
 * A* over the nav grid (8-neighbour, octile heuristic, no corner cutting) followed by
 * line-of-sight smoothing. Returns waypoints excluding `from` and ending at `to` — or at the
 * nearest walkable point of `from`'s zone when `to` is not walkable. Null when unreachable,
 * when the goal lies in another zone, or when inputs are not finite.
 */
export function findPath(grid: NavGrid, from: Vec2, to: Vec2, opts: FindPathOptions = {}): Vec2[] | null {
  if (!isFiniteVec(from) || !isFiniteVec(to)) return null;
  const clearance = opts.clearance ?? 0;
  const maxExpanded = opts.maxExpanded ?? 20000;
  const extra = opts.cost;
  const congested = opts.congested;

  let start = grid.worldToCell(from.x, from.y);
  if (!grid.walkable(start.cx, start.cy)) {
    const near = grid.nearestWalkable(from.x, from.y, null);
    if (!near) return null;
    start = grid.worldToCell(near.x, near.y);
  }
  const zone = grid.zoneAt(start.cx, start.cy);

  let goal: Vec2 = { x: to.x, y: to.y };
  let goalCell = grid.worldToCell(goal.x, goal.y);
  if (!grid.walkable(goalCell.cx, goalCell.cy)) {
    const near = grid.nearestWalkable(goal.x, goal.y, zone);
    if (!near) return null;
    goal = near;
    goalCell = grid.worldToCell(near.x, near.y);
  } else if (grid.zoneAt(goalCell.cx, goalCell.cy) !== zone) {
    return null;
  }

  if (hasLineOfSight(grid, from, goal, clearance, congested)) return [goal];

  const { g, f, h, came, seen, closed, open, gen } = scratchFor(grid);
  const cols = grid.cols;
  const s = start.cy * cols + start.cx;
  const t = goalCell.cy * cols + goalCell.cx;
  seen[s] = gen;
  g[s] = 0;
  came[s] = -1;
  h[s] = octile(start.cx, start.cy, goalCell.cx, goalCell.cy);
  f[s] = h[s]!;
  open.push(s);

  let expanded = 0;
  let found = false;
  while (open.size > 0) {
    const cur = open.pop();
    if (closed[cur] === gen) continue;
    if (cur === t) {
      found = true;
      break;
    }
    closed[cur] = gen;
    if (++expanded > maxExpanded) return null;
    const cx = cur % cols;
    const cy = (cur - cx) / cols;
    for (const [dx, dy, step] of NEIGHBOURS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!grid.walkable(nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && (!grid.walkable(cx + dx, cy) || !grid.walkable(cx, cy + dy))) continue;
      const ni = ny * cols + nx;
      if (closed[ni] === gen) continue;
      const ng = g[cur]! + step + (extra ? extra(nx, ny) : 0);
      if (seen[ni] !== gen || ng < g[ni]!) {
        seen[ni] = gen;
        g[ni] = ng;
        h[ni] = octile(nx, ny, goalCell.cx, goalCell.cy);
        f[ni] = ng + h[ni]!;
        came[ni] = cur;
        open.push(ni);
      }
    }
  }
  if (!found) return null;

  const cells: Vec2[] = [];
  for (let c = came[t]!; c !== -1 && c !== s; c = came[c]!) {
    cells.push(grid.cellCenter(c % grid.cols, Math.floor(c / grid.cols)));
  }
  cells.reverse();
  cells.push(goal);
  return smooth(grid, from, cells, clearance, congested);
}

/** Greedy string-pull: from the current point, jump to the furthest waypoint in line of sight. */
function smooth(grid: NavGrid, from: Vec2, pts: readonly Vec2[], clearance: number, congested: CongestedFn | undefined): Vec2[] {
  const out: Vec2[] = [];
  let cur = from;
  let i = 0;
  while (i < pts.length) {
    let j = pts.length - 1;
    while (j > i && !hasLineOfSight(grid, cur, pts[j]!, clearance, congested)) j--;
    out.push(pts[j]!);
    cur = pts[j]!;
    i = j + 1;
  }
  return out;
}
