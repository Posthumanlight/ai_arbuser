import type { AnimationClip, Object3D } from 'three';
import { sampleFeet } from './strideSpeed';

/** Feet whose forward positions never differ by more than this (units) have no gait: nothing is neutral. */
const MIN_SWING = 1e-3;

/**
 * The neutral moments of a locomotion cycle: the clip times (seconds, ascending, in `[0, duration)`) where the two
 * feet pass each other along the model's forward axis (+Z, root space), i.e. their forward positions cross. A
 * biped's walk has two per cycle (each leg passing the other). Found by forward kinematics (`sampleFeet`, the
 * stride measurement's sampler) with the crossing interpolated linearly between samples, so accurate to well under a
 * frame. Uses the first two feet. Empty when a foot bone is missing, fewer than two feet are given, or the feet
 * never move apart.
 */
export function findNeutralTimes(root: Object3D, clip: AnimationClip, feet: readonly string[]): number[] {
  if (feet.length < 2) return [];
  const samples = sampleFeet(root, clip, feet.slice(0, 2));
  if (!samples) return [];
  const [a, b] = samples.depth as [readonly number[], readonly number[]];
  const { steps, dt } = samples;
  // The last sample repeats the first (one full cycle), so the cycle is the first `steps` samples, wrapping around.
  const gap = a.slice(0, steps).map((z, k) => z - b[k]!);
  if (Math.max(...gap.map(Math.abs)) < MIN_SWING) return [];
  const duration = steps * dt;
  const times: number[] = [];
  for (let k = 0; k < steps; k++) {
    const g0 = gap[k]!;
    const g1 = gap[(k + 1) % steps]!;
    // Zero counts as the non-negative side, so a crossing through exactly 0 is found once.
    if ((g0 < 0) !== (g1 < 0)) times.push(((k + g0 / (g0 - g1)) * dt) % duration);
  }
  return times.sort((x, y) => x - y);
}
