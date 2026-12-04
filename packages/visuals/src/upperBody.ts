import { AnimationClip, PropertyBinding, type Object3D } from 'three';
import { SKELETON_FAMILIES } from '@arena/shared';

/** The humanoid family's upper-body root bone (`SKELETON_FAMILIES`): Spine → chest, arms, neck, head. */
export const UPPER_BODY_ROOT = SKELETON_FAMILIES.humanoid.upperBodyRoot;

/**
 * An upper-body copy of `clip` (`<name>.upper`): only the tracks that animate `UPPER_BODY_ROOT` or one of its
 * descendants under `skeletonRoot`, so it can play over locomotion while the legs keep running. Same duration
 * as the source (times stay in source-clip seconds). Null when the skeleton has no such bone.
 */
export function upperBodyClip(clip: AnimationClip, skeletonRoot: Object3D, rootBone: string = UPPER_BODY_ROOT): AnimationClip | null {
  const bones = subtreeNames(skeletonRoot, rootBone);
  if (!bones) return null;
  const tracks = clip.tracks.filter((t) => bones.has(PropertyBinding.parseTrackName(t.name).nodeName));
  return new AnimationClip(`${clip.name}.upper`, clip.duration, tracks);
}

/** Sanitized names of `name` and every descendant (track names use the sanitized node name). */
function subtreeNames(root: Object3D, name: string): ReadonlySet<string> | null {
  const top = root.getObjectByName(name);
  if (!top) return null;
  const names = new Set<string>();
  top.traverse((o) => {
    names.add(PropertyBinding.sanitizeNodeName(o.name));
  });
  return names;
}
