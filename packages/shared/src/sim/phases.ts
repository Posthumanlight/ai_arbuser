/** Fixed tick phases, run in this order every step (docs/architecture/tick-pipeline.md). */
export const SIM_PHASES = [
  'intents',
  'ai',
  'casting',
  'movement',
  'combat',
  'status',
  'effects',
  'stats',
  'death',
  'director',
  'score',
] as const;

export type SimPhase = (typeof SIM_PHASES)[number];

export const TICK_RATE = 20;
/** Seconds per tick. Physics integration only; all sim time is measured in integer ticks. */
export const DT = 1 / TICK_RATE;

/** Converts a data duration in seconds to ticks (rounded, at least 1 for positive durations). */
export function secondsToTicks(s: number): number {
  if (s <= 0) return 0;
  return Math.max(1, Math.round(s * TICK_RATE));
}
