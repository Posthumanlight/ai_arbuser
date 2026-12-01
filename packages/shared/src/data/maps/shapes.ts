import type { ZoneShape } from './types';

/** Axis-aligned bounds of a zone shape. */
export function shapeBounds(s: ZoneShape): { x0: number; y0: number; x1: number; y1: number } {
  return s.kind === 'circle' ? { x0: s.cx - s.r, y0: s.cy - s.r, x1: s.cx + s.r, y1: s.cy + s.r } : { x0: s.x, y0: s.y, x1: s.x + s.w, y1: s.y + s.h };
}

/** True when two zone shapes share area (touching edges don't count). Exact for circles and rects. */
export function shapesOverlap(a: ZoneShape, b: ZoneShape): boolean {
  if (a.kind === 'circle' && b.kind === 'circle') return Math.hypot(a.cx - b.cx, a.cy - b.cy) < a.r + b.r;
  if (a.kind === 'rect' && b.kind === 'rect') return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const c = a.kind === 'circle' ? a : (b as Extract<ZoneShape, { kind: 'circle' }>);
  const r = a.kind === 'rect' ? a : (b as Extract<ZoneShape, { kind: 'rect' }>);
  const nx = Math.max(r.x, Math.min(c.cx, r.x + r.w));
  const ny = Math.max(r.y, Math.min(c.cy, r.y + r.h));
  return Math.hypot(c.cx - nx, c.cy - ny) < c.r;
}
