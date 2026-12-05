export { STANDING_SPEED, UPPER_FADE_SECONDS, decide, groundTimeScale, playSpan, type AnimDecision, type AnimInput } from './animationCore';
export {
  AnimationController,
  SEEK_TOLERANCE_SECONDS,
  UPPER_LAYER_WEIGHT,
  type ActionLike,
  type AnimatedModel,
  type BlenderLike,
  type MixerLike,
} from './animationController';
export {
  DeadBlender,
  MAX_BONE_ANGULAR_SPEED,
  MAX_BONE_SPEED,
  MAX_CAPTURE_DT,
  blendWeight,
  decayedOffset,
  smoothstep,
} from './deadBlend';
export { INSTANCE_OPACITY_ATTR, applyFade, applyInstanceFade, fadeOpacity, makeInstanceFadeable } from './fade';
export {
  buildTemplate,
  clearUnitModelCache,
  instantiate,
  loadUnitModel,
  type GltfLike,
  type GltfLoad,
  type UnitModel,
  type UnitModelTemplate,
} from './loadUnitModel';
export { STRIDE_SAMPLE_HZ, PLANTED_BAND, measureStrideSpeed, naturalGroundSpeed, sampleFeet, type FootSamples } from './strideSpeed';
export { TURN_SETTLE_DEGREES, stepYaw, wrapAngle } from './yaw';
export { UPPER_BODY_ROOT, upperBodyClip } from './upperBody';
