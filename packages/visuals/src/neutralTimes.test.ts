import { AnimationClip, Bone, Group, VectorKeyframeTrack } from 'three';
import { describe, expect, it } from 'vitest';
import { findNeutralTimes } from './neutralTimes';
import { STRIDE_SAMPLE_HZ } from './strideSpeed';

const PERIOD = 1.2;

/** A foot swinging sinusoidally along z with the given phase; the feet cross where sin(a) = sin(b). */
function foot(name: string, phase: number, k = 1): VectorKeyframeTrack {
  const times: number[] = [];
  const values: number[] = [];
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * PERIOD;
    times.push(t);
    values.push(0, 0.05, 0.3 * k * Math.sin(2 * Math.PI * (t / PERIOD + phase)));
  }
  return new VectorKeyframeTrack(`${name}.position`, times, values);
}

function rig(withFeet = true, armatureScale = 1): Group {
  const root = new Group();
  const armature = new Group();
  armature.scale.setScalar(armatureScale);
  const hips = new Bone();
  hips.name = 'Hips';
  armature.add(hips);
  root.add(armature);
  if (withFeet) {
    for (const n of ['LeftFoot', 'RightFoot']) {
      const b = new Bone();
      b.name = n;
      hips.add(b);
    }
  }
  return root;
}

const FRAME = 1 / STRIDE_SAMPLE_HZ;

describe('findNeutralTimes', () => {
  // Left sin(2 pi t/T), right the same shifted half a cycle: they cross at t = 0, T/2 (z = 0, moving apart both ways).
  const clip = new AnimationClip('Walk', PERIOD, [foot('LeftFoot', 0), foot('RightFoot', 0.5)]);

  it('returns the two passing times of a cycle, ascending, within one frame', () => {
    const times = findNeutralTimes(rig(), clip, ['LeftFoot', 'RightFoot']);
    expect(times).toHaveLength(2);
    const expected = [0, PERIOD / 2];
    times.forEach((t, i) => expect(Math.abs(t - expected[i]!)).toBeLessThanOrEqual(FRAME));
  });

  it('finds shifted crossings: a phase offset moves the times with it', () => {
    const shifted = new AnimationClip('Walk', PERIOD, [foot('LeftFoot', 0.1), foot('RightFoot', 0.6)]);
    const times = findNeutralTimes(rig(), shifted, ['LeftFoot', 'RightFoot']);
    expect(times).toHaveLength(2);
    // sin(2 pi (t/T + 0.1)) crosses zero when t/T + 0.1 = 0.5 or 1.0
    const expected = [0.4 * PERIOD, 0.9 * PERIOD];
    times.forEach((t, i) => expect(Math.abs(t - expected[i]!)).toBeLessThanOrEqual(FRAME));
  });

  it('is independent of the parent scale', () => {
    const big = new AnimationClip('Walk', PERIOD, [foot('LeftFoot', 0.1, 100), foot('RightFoot', 0.6, 100)]);
    expect(findNeutralTimes(rig(true, 0.01), big, ['LeftFoot', 'RightFoot'])).toHaveLength(2);
  });

  it('is empty when a foot bone is missing or there are fewer than two feet', () => {
    expect(findNeutralTimes(rig(false), clip, ['LeftFoot', 'RightFoot'])).toEqual([]);
    expect(findNeutralTimes(rig(), clip, ['LeftFoot'])).toEqual([]);
    expect(findNeutralTimes(rig(), clip, [])).toEqual([]);
  });

  it('is empty when the feet never move apart (no gait)', () => {
    const still = new AnimationClip('Idle', PERIOD, [foot('LeftFoot', 0, 0), foot('RightFoot', 0.5, 0)]);
    expect(findNeutralTimes(rig(), still, ['LeftFoot', 'RightFoot'])).toEqual([]);
  });
});
