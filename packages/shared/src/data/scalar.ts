import type { StatKey } from '../sim/stats/stats';

/**
 * A number that scales (ADR 0008, abilities.md): `clamp(base + perLevel × level + Σ ratio × casterStat, min, max)`.
 * The owner's example `damage = 5 × level + attack damage` is `{ perLevel: 5, ratios: { attackDamage: 1 } }`.
 * Missing fields are 0 (or unbounded for min/max). A decreasing Scalar must set `min` (registry rule: levels are uncapped).
 */
export interface Scalar {
  readonly base?: number;
  readonly perLevel?: number;
  readonly ratios?: Partial<Record<StatKey, number>>;
  readonly min?: number;
  readonly max?: number;
}

export function evaluateScalar(s: Scalar, level: number, stat: (k: StatKey) => number): number {
  let v = (s.base ?? 0) + (s.perLevel ?? 0) * level;
  if (s.ratios) for (const k in s.ratios) v += (s.ratios[k as StatKey] ?? 0) * stat(k as StatKey);
  if (s.min !== undefined && v < s.min) v = s.min;
  if (s.max !== undefined && v > s.max) v = s.max;
  return v;
}

/** True when the value can shrink as level or stats grow (then it needs a `min`). */
export function isDecreasing(s: Scalar): boolean {
  if ((s.perLevel ?? 0) < 0) return true;
  if (s.ratios) for (const k in s.ratios) if ((s.ratios[k as StatKey] ?? 0) < 0) return true;
  return false;
}
