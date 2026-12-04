/** Skeleton families: every skinned visual declares one (ADR 0012). Bone names are the processed (prefix-stripped) ones. */
export type SkeletonFamily = 'humanoid';

export interface SkeletonFamilyDef {
  /** The two foot bones used to measure a locomotion clip's ground speed (stride). */
  readonly feet: readonly string[];
  /** The bone whose subtree is the upper body (actions play on it over locomotion). */
  readonly upperBodyRoot: string;
}

/** Mixamo humanoid: feet for stride measurement, Spine → chest, arms, neck, head as the upper body. */
export const SKELETON_FAMILIES: Readonly<Record<SkeletonFamily, SkeletonFamilyDef>> = {
  humanoid: { feet: ['LeftFoot', 'RightFoot'], upperBodyRoot: 'Spine' },
};
