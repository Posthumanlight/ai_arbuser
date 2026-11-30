/** Share of a cooldown still remaining at `tick` (1 just cast → 0 ready). 0 when there is no cooldown. */
export function cooldownFraction(readyAt: number, startedAt: number, tick: number): number {
  const total = readyAt - startedAt;
  if (!(total > 0) || tick >= readyAt) return 0;
  return Math.min(1, (readyAt - tick) / total);
}
