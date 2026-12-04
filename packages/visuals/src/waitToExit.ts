/** An exit time this close behind the clip time (seconds) counts as exactly now (float noise from the mixer's wrap). */
const NOW_EPSILON = 1e-6;

/**
 * Seconds of real time until a looping clip, at clip time `time` and tempo `timeScale`, reaches its next exit
 * time (the clip wraps at `duration`), capped at half a cycle (`duration / 2 / timeScale`). 0 when an exit time
 * is exactly now, when there are no exit times, or when the clock is degenerate (no tempo, no length).
 */
export function waitToExit(time: number, timeScale: number, exitTimes: readonly number[], duration: number): number {
  if (exitTimes.length === 0 || !(timeScale > 0) || !(duration > 0)) return 0;
  const now = ((time % duration) + duration) % duration;
  let ahead = Infinity;
  for (const exit of exitTimes) {
    let d = (exit % duration) - now;
    if (d < -NOW_EPSILON) d += duration;
    ahead = Math.min(ahead, Math.max(d, 0));
  }
  return Math.min(ahead, duration / 2) / timeScale;
}
