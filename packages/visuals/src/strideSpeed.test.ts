import { AnimationClip, Bone, Group, VectorKeyframeTrack } from 'three';
import { describe, expect, it } from 'vitest';
import { measureStrideSpeed, naturalGroundSpeed } from './strideSpeed';

const PERIOD = 1;
const STRIDE = 0.6; // length of the planted sweep, units
// 0.6, not 0.5: at 0.5 'total foot travel / period' coincides with the planted sweep speed and a wrong method passes.
const PLANTED_FRACTION = 0.6;

/** A foot track: planted (y = 0, z sweeping back at STRIDE / (PERIOD * PLANTED_FRACTION)) for PLANTED_FRACTION of the cycle, lifted and swung forward the rest. `k` scales the keys, `dir` -1 mirrors z. */
function footTrack(name: string, phase: number, k = 1, dir = 1): VectorKeyframeTrack {
  const times: number[] = [];
  const values: number[] = [];
  const n = 40;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * PERIOD;
    const u = (t / PERIOD + phase) % 1;
    let z: number;
    let y: number;
    if (u < PLANTED_FRACTION) {
      z = dir * (STRIDE / 2 - (u / PLANTED_FRACTION) * STRIDE);
      y = 0;
    } else {
      const v = (u - PLANTED_FRACTION) / (1 - PLANTED_FRACTION);
      z = dir * (-STRIDE / 2 + v * STRIDE);
      y = 0.2 * Math.sin(Math.PI * v);
    }
    times.push(t);
    values.push(0, y * k, z * k);
  }
  return new VectorKeyframeTrack(`${name}.position`, times, values);
}

function rig(withFeet = true, armatureScale = 1): Group {
  const root = new Group();
  const armature = new Group();
  armature.name = 'Armature';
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

describe('measureStrideSpeed', () => {
  const clip = new AnimationClip('Walk', PERIOD, [footTrack('LeftFoot', 0), footTrack('RightFoot', 0.5)]);
  const expected = STRIDE / (PERIOD * PLANTED_FRACTION); // 1.0 u/s

  it('measures the speed the planted foot sweeps back at (1.0 u/s), not total travel over the period (0.6)', () => {
    const v = measureStrideSpeed(rig(), clip, ['LeftFoot', 'RightFoot']);
    expect(v).not.toBeNull();
    expect(Math.abs(v! - expected)).toBeLessThan(0.05);
  });

  it('includes the parent scale: a 0.01-scaled Armature with keys x100 measures the same', () => {
    const big = new AnimationClip('Walk', PERIOD, [footTrack('LeftFoot', 0, 100), footTrack('RightFoot', 0.5, 100)]);
    const v = measureStrideSpeed(rig(true, 0.01), big, ['LeftFoot', 'RightFoot']);
    expect(Math.abs(v! - expected)).toBeLessThan(0.05);
  });

  it('is positive only for a foot sweeping back along -Z (a clip walking the other way gives null)', () => {
    const reversed = new AnimationClip('Back', PERIOD, [footTrack('LeftFoot', 0, 1, -1), footTrack('RightFoot', 0.5, 1, -1)]);
    expect(measureStrideSpeed(rig(), reversed, ['LeftFoot', 'RightFoot'])).toBeNull();
  });

  it('naturalGroundSpeed multiplies by the visual scale (world speed)', () => {
    const feet = { family: 'humanoid' } as const;
    const one = naturalGroundSpeed({ ...feet, scale: 1 } as never, rig(), clip);
    const two = naturalGroundSpeed({ ...feet, scale: 2 } as never, rig(), clip);
    expect(one).not.toBeNull();
    expect(two! / one!).toBeCloseTo(2, 6);
  });

  it('is null when a foot bone is missing', () => {
    expect(measureStrideSpeed(rig(false), clip, ['LeftFoot', 'RightFoot'])).toBeNull();
  });

  it('is null when no foot is ever planted (constant height drift: no clip without a floor)', () => {
    const flat = new AnimationClip('Flat', 1, []);
    expect(measureStrideSpeed(rig(), flat, ['LeftFoot', 'RightFoot'])).toBeNull();
  });
});
