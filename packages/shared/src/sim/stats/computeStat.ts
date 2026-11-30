import type { StatClamp } from '../../data/stats';

/**
 * The single stat formula (stats-modifiers.md, owner rule 2026-11-30):
 * `final = clamp((base + Σflat) × (1 + Σ%add) × Π(1 + %mul))`.
 * %add sources sum (2 × 20 % → ×1.4); %mul sources compound (2 × 20 % → ×1.44) and apply after %add.
 */
export function computeStat(base: number, flat: number, addSum: number, mulProd: number, clamp: StatClamp): number {
  return Math.min(clamp.max, Math.max(clamp.min, (base + flat) * (1 + addSum) * mulProd));
}
