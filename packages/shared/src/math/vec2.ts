/** Point/vector on the 2D simulation plane. Rendering maps (x, y) → Three.js (x, 0, y). */
export interface Vec2 {
  x: number;
  y: number;
}

export const isFiniteVec = (p: Vec2): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);
