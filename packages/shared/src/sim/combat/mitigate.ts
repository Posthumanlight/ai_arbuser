/**
 * Damage multiplier for a resist value (armor or magic resist), combat.md:
 * r ≥ 0 → 100 / (100 + r) (diminishing returns); r < 0 → 2 − 100 / (100 − r) (amplifies, below ×2).
 */
export function mitigate(resist: number): number {
  return resist >= 0 ? 100 / (100 + resist) : 2 - 100 / (100 - resist);
}
