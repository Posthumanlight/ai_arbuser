import { AnimationClip, Bone, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three';
import { describe, expect, it } from 'vitest';
import { upperBodyClip, UPPER_BODY_ROOT } from './upperBody';

function skeleton(): Bone {
  const bone = (name: string, parent?: Bone) => {
    const b = new Bone();
    b.name = name;
    parent?.add(b);
    return b;
  };
  const hips = bone('Hips');
  const spine = bone('Spine', hips);
  const spine1 = bone('Spine1', spine);
  bone('Head', bone('Neck', spine1));
  bone('LeftArm', spine1);
  bone('LeftLeg', bone('LeftUpLeg', hips));
  return hips;
}

const q = (name: string) => new QuaternionKeyframeTrack(`${name}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]);

describe('upperBodyClip', () => {
  it('keeps only the tracks of the Spine bone and its descendants, with the source duration', () => {
    const clip = new AnimationClip('Cast', 2.4, [
      new VectorKeyframeTrack('Hips.position', [0, 1], [0, 0, 0, 0, 1, 0]),
      q('Hips'),
      q('Spine'),
      q('Spine1'),
      q('Head'),
      q('LeftArm'),
      q('LeftUpLeg'),
      q('LeftLeg'),
    ]);
    const upper = upperBodyClip(clip, skeleton());
    expect(UPPER_BODY_ROOT).toBe('Spine');
    expect(upper).not.toBeNull();
    expect(upper!.name).toBe('Cast.upper');
    expect(upper!.duration).toBe(2.4);
    expect(upper!.tracks.map((t) => t.name)).toEqual(['Spine.quaternion', 'Spine1.quaternion', 'Head.quaternion', 'LeftArm.quaternion']);
    expect(clip.tracks).toHaveLength(8); // the source clip is untouched
  });

  it('is null for a skeleton without the upper-body root bone', () => {
    const b = new Bone();
    b.name = 'Root';
    expect(upperBodyClip(new AnimationClip('Cast', 1, [q('Root')]), b)).toBeNull();
  });
});
