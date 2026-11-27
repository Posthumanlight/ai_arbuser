import type { ZoneShape } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';

/** Whether a point lies strictly inside a zone shape shrunk by `inset` on every side. */
export function insideShape(x: number, y: number, s: ZoneShape, inset = 0): boolean {
  if (s.kind === 'circle') {
    const r = s.r - inset;
    return r > 0 && (x - s.cx) ** 2 + (y - s.cy) ** 2 < r * r;
  }
  return x > s.x + inset && x < s.x + s.w - inset && y > s.y + inset && y < s.y + s.h - inset;
}

/** Mutates `p` so a circle of `radius` centred on it stays inside the zone shape. Idempotent. */
export function clampToZone(p: Vec2, radius: number, s: ZoneShape): void {
  if (s.kind === 'circle') {
    const dx = p.x - s.cx;
    const dy = p.y - s.cy;
    const max = Math.max(0, s.r - radius);
    const d2 = dx * dx + dy * dy;
    if (d2 > max * max && d2 > 0) {
      const k = max / Math.sqrt(d2);
      p.x = s.cx + dx * k;
      p.y = s.cy + dy * k;
    }
    return;
  }
  p.x = Math.min(Math.max(p.x, s.x + radius), s.x + s.w - radius);
  p.y = Math.min(Math.max(p.y, s.y + radius), s.y + s.h - radius);
}
