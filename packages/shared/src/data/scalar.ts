import type { StatKey } from '../sim/stats/stats';

/** The holder's own state a Scalar may scale with (`selfRatios`), each in [0, 1]. */
export const SELF_RATIO_KEYS = ['hpFrac', 'missingHpFrac'] as const;
export type SelfRatioKey = (typeof SELF_RATIO_KEYS)[number];
export type SelfState = Readonly<Record<SelfRatioKey, number>>;

/**
 * A number that scales (ADR 0008, abilities.md):
 * `clamp(base + perLevel × level + Σ ratio × casterStat + Σ targetRatio × targetStat + Σ selfRatio × holderState, min, max)`.
 * - The owner's example `damage = 5 × level + attack damage` is `{ perLevel: 5, ratios: { attackDamage: 1 } }`.
 * - `targetRatios` read the target's live final stats when the effect resolves ("10% of the target's max HP"
 *   is `{ targetRatios: { maxHp: 0.1 } }`). Only damage amounts may use them (registry rule); without a
 *   target they contribute 0.
 * - `selfRatios` read the HP state of the unit holding a status (`{ base: 0.1, selfRatios: { missingHpFrac: 0.3 } }`
 *   is 10% at full HP, 40% at 0 HP). Only status modifiers may use them (registry rule), and they are
 *   re-evaluated when the holder's HP fraction changes (status-effects.md); without a holder they contribute 0.
 * Missing fields are 0 (or unbounded for min/max). A decreasing Scalar must set `min` (registry rule: levels are uncapped).
 */
export interface Scalar {
  readonly base?: number;
  readonly perLevel?: number;
  readonly ratios?: Partial<Record<StatKey, number>>;
  readonly targetRatios?: Partial<Record<StatKey, number>>;
  readonly selfRatios?: Partial<Record<SelfRatioKey, number>>;
  readonly min?: number;
  readonly max?: number;
}

export function evaluateScalar(
  s: Scalar,
  level: number,
  stat: (k: StatKey) => number,
  targetStat?: (k: StatKey) => number,
  self?: SelfState,
): number {
  let v = (s.base ?? 0) + (s.perLevel ?? 0) * level;
  if (s.ratios) for (const k in s.ratios) v += (s.ratios[k as StatKey] ?? 0) * stat(k as StatKey);
  if (s.targetRatios && targetStat) for (const k in s.targetRatios) v += (s.targetRatios[k as StatKey] ?? 0) * targetStat(k as StatKey);
  if (s.selfRatios && self) for (const k in s.selfRatios) v += (s.selfRatios[k as SelfRatioKey] ?? 0) * self[k as SelfRatioKey];
  if (s.min !== undefined && v < s.min) v = s.min;
  if (s.max !== undefined && v > s.max) v = s.max;
  return v;
}

/** True when the value can shrink as level or stats grow (then it needs a `min`). `selfRatios` are bounded, so they never count. */
export function isDecreasing(s: Scalar): boolean {
  if ((s.perLevel ?? 0) < 0) return true;
  for (const r of [s.ratios, s.targetRatios]) {
    if (r) for (const k in r) if ((r[k as StatKey] ?? 0) < 0) return true;
  }
  return false;
}
