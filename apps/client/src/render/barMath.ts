/** Fill fraction of a resource bar: cur / max clamped to [0, 1]; 0 when either value is missing or max ≤ 0. */
export function barFill(cur: number | undefined, max: number | undefined): number {
  if (cur === undefined || max === undefined || !(max > 0)) return 0;
  return Math.min(1, Math.max(0, cur / max));
}
