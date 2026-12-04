import { SKELETON_FAMILIES, type SkinnedVisual } from '@arena/shared';
import { AnimationMixer, LoopOnce, Vector3, type AnimationClip, type Object3D, type Quaternion } from 'three';

/** Sampling rate of the measurement (Hz): feet move a few cm per sample at walking speed. */
export const STRIDE_SAMPLE_HZ = 60;
/** A foot counts as planted while within this fraction of its own height range above its lowest point. */
export const PLANTED_BAND = 0.1;
/** A foot that never rises by at least this (units) has no gait to measure. */
const MIN_LIFT = 1e-3;

interface Pose {
  readonly node: Object3D;
  readonly position: Vector3;
  readonly quaternion: Quaternion;
  readonly scale: Vector3;
}

/** A clip sampled over one cycle: per foot the root-space height (y) and forward position (z) at `steps + 1` evenly spaced times `i * dt`. */
export interface FootSamples {
  readonly steps: number;
  readonly dt: number;
  readonly height: readonly (readonly number[])[];
  readonly depth: readonly (readonly number[])[];
}

/**
 * Samples the feet's root-space positions over one cycle of `clip` at `STRIDE_SAMPLE_HZ` (the one FK sampler of
 * the stride measurement and the neutral-time detection), through a temporary mixer; the nodes' transforms are
 * restored afterwards, so a template's bind pose is untouched. Null when there are no feet or a foot bone is missing.
 */
export function sampleFeet(root: Object3D, clip: AnimationClip, feet: readonly string[]): FootSamples | null {
  const bones = feet.map((n) => root.getObjectByName(n));
  if (bones.length === 0 || bones.some((b) => b === undefined)) return null;
  const foot = bones as Object3D[];

  const saved: Pose[] = [];
  root.traverse((node) => {
    saved.push({ node, position: node.position.clone(), quaternion: node.quaternion.clone(), scale: node.scale.clone() });
  });
  const mixer = new AnimationMixer(root);
  try {
    const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();

    const steps = Math.max(2, Math.ceil(clip.duration * STRIDE_SAMPLE_HZ));
    const dt = clip.duration / steps;
    const height: number[][] = foot.map(() => []);
    const depth: number[][] = foot.map(() => []);
    const local = new Vector3();
    for (let i = 0; i <= steps; i++) {
      mixer.setTime(i * dt);
      root.updateMatrixWorld(true);
      foot.forEach((f, k) => {
        root.worldToLocal(f.getWorldPosition(local));
        height[k]!.push(local.y);
        depth[k]!.push(local.z);
      });
    }
    return { steps, dt, height, depth };
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    for (const p of saved) {
      p.node.position.copy(p.position);
      p.node.quaternion.copy(p.quaternion);
      p.node.scale.copy(p.scale);
    }
    root.updateMatrixWorld(true);
  }
}

/**
 * The ground speed (units/s along the model's forward axis +Z, in `root`'s space) a locomotion clip covers at
 * its natural pace, i.e. the clip's `speed` for the controller's `timeScale = speed / clipSpeed`.
 *
 * Locomotion clips are in place (root motion stripped by the pipeline), so the stride is read off the feet: the
 * clip is sampled (`sampleFeet`); per foot, the planted samples are those within `PLANTED_BAND` of the
 * foot's height range above its lowest point; the speed is the planted feet's total backward travel (-dz)
 * divided by their total planted time. Null when a foot bone is missing, a foot never lifts, or nothing sweeps.
 */
export function measureStrideSpeed(root: Object3D, clip: AnimationClip, feet: readonly string[]): number | null {
  const samples = sampleFeet(root, clip, feet);
  if (!samples) return null;
  const { steps, dt, height, depth } = samples;
  let distance = 0;
  let time = 0;
  height.forEach((ys, k) => {
    const zs = depth[k]!;
    const low = Math.min(...ys);
    const range = Math.max(...ys) - low;
    if (range < MIN_LIFT) return;
    const limit = low + range * PLANTED_BAND;
    for (let i = 0; i < steps; i++) {
      if (ys[i]! > limit || ys[i + 1]! > limit) continue;
      distance += zs[i]! - zs[i + 1]!;
      time += dt;
    }
  });
  return time > 0 && distance > 0 ? distance / time : null;
}

/**
 * The world ground speed (u/s) of a visual's locomotion clip at its natural pace: `measureStrideSpeed` in the
 * template's space times `def.scale` (the model is drawn at that scale, and `ClipMeta.speed` is in world units).
 * The one place the data guard and the dev gallery measure through.
 */
export function naturalGroundSpeed(def: Pick<SkinnedVisual, 'family' | 'scale'>, root: Object3D, clip: AnimationClip): number | null {
  const speed = measureStrideSpeed(root, clip, SKELETON_FAMILIES[def.family].feet);
  return speed === null ? null : speed * def.scale;
}
