import { createRng } from '../../sim/rng';
import type { CircleObstacle } from './types';

export interface PillarLayout {
  readonly seed: number;
  readonly count: number;
  /** Pillar radius. */
  readonly radius: number;
  /** Arena circle the pillars are scattered in. */
  readonly arena: { readonly cx: number; readonly cy: number; readonly r: number };
  /** No pillar surface closer than this to the arena centre (keeps the spawn ring open). */
  readonly clearRadius: number;
  /** Free walkway between the outermost pillar surface and the arena edge. */
  readonly edgeWalkway: number;
  /** Minimum free gap between any two pillar surfaces (a unit must fit through). */
  readonly minGap: number;
}

const MAX_ATTEMPTS = 20_000;

/**
 * Deterministic (seeded) rejection sampling of pillars in an annulus. Same layout → same seed,
 * so server, client and tests all agree without syncing anything.
 */
export function scatterPillars(l: PillarLayout): CircleObstacle[] {
  const rng = createRng(l.seed);
  const rMin = l.clearRadius + l.radius;
  const rMax = l.arena.r - l.edgeWalkway - l.radius;
  const minCentreDist = 2 * l.radius + l.minGap;
  const out: CircleObstacle[] = [];
  for (let attempt = 0; attempt < MAX_ATTEMPTS && out.length < l.count; attempt++) {
    // Uniform over the annulus area.
    const d = Math.sqrt(rMin * rMin + rng.next() * (rMax * rMax - rMin * rMin));
    const a = rng.next() * Math.PI * 2;
    const x = Math.round((l.arena.cx + Math.cos(a) * d) * 1000) / 1000;
    const y = Math.round((l.arena.cy + Math.sin(a) * d) * 1000) / 1000;
    if (out.every((o) => Math.hypot(o.x - x, o.y - y) >= minCentreDist)) out.push({ x, y, r: l.radius });
  }
  if (out.length < l.count) throw new Error(`scatterPillars: placed only ${out.length}/${l.count} pillars`);
  return out;
}
