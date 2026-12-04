import type { AbilitySlot } from '../../sim/abilities/types';
import type { AttackStyle } from '../combat';
import type { SkeletonFamily } from './families';

/** A hero slot that can be cast (every ability slot but the passive P). */
export type CastableSlot = Exclude<AbilitySlot, 'P'>;

/** The state clips an animation controller picks from sim state (ADR 0012). */
export type ClipRole = 'idle' | 'run' | 'walk' | 'attack' | 'hit' | 'death' | 'victory' | 'stun' | 'spawn';

/**
 * The action clips an ability or attack event can ask for: the basic attack, one attack style's swing
 * (`attack.<style>`, falls back to `attack`), a generic cast, or one slot's cast.
 */
export type ActionKey = 'attack' | `attack.${AttackStyle}` | 'cast' | `cast.${CastableSlot}`;

/** How a clip is played; every time is in seconds of the source clip. All values are data (balance of the look). */
export interface ClipMeta {
  /** Clip name inside the shared clip pack / model GLB. */
  readonly clip: string;
  readonly loop: boolean;
  /** Second of the clip where the blow lands; the controller fits it to the sim windup (`fit: 'windup'`). Required for attacks. */
  readonly hitTime?: number;
  /** Sub-range of the clip that plays (`0 <= start < end`); applied at runtime, validated against the clip length by the asset pipeline. */
  readonly range?: readonly [number, number];
  /** What the sim timing stretches the clip to: the windup, a dash's duration, or nothing (plays at `speed`). */
  readonly fit?: 'windup' | 'dash' | 'none';
  /**
   * Actions only. By default (or `upper`) an action plays full body when standing or dashing and over the
   * upper body only while moving, so the legs keep running; `full` keeps it full body even while moving.
   */
  readonly layer?: 'full' | 'upper';
  /** Keep the clip's root motion (death falls); otherwise root translation is stripped. */
  readonly keepRoot?: boolean;
  /**
   * Playback speed multiplier when no `fit` applies. For the locomotion roles (`run`, `walk`) it is instead the
   * clip's natural ground speed in units/s: the controller plays them at `timeScale = speed / this`.
   */
  readonly speed?: number;
  /** Locomotion roles only: cap on the `speed / clip speed` time scale (>= 1), so a fast unit never plays a blur. */
  readonly maxTimeScale?: number;
  /**
   * Loop clips only: seconds of the source clip where the pose is neutral (legs passing). A stopping unit keeps playing
   * the clip to the next of these (at most half a cycle) before crossfading to idle. Omitted: detected from the feet.
   * Ascending, each inside the clip (checked by the asset pipeline, which knows the length).
   */
  readonly exitTimes?: readonly number[];
  /** Alternative clips cycled per use (basic attacks); `clip` is the first. */
  readonly variants?: readonly string[];
  /** `hitTime` per variant clip name, for variants whose blow lands at another second than `hitTime`. */
  readonly variantHitTimes?: Readonly<Record<string, number>>;
}

/** Grey-box look: the instanced figurine tinted `body` (sRGB hex). */
export interface PlaceholderVisual {
  readonly id: string;
  readonly kind: 'placeholder';
  readonly body: number;
  /** Seconds a 180 degree turn of the model takes to settle; absent = `DEFAULT_TURN_TIME`. */
  readonly turnTime?: number;
}

/** Visual yaw smoothing: seconds for a 180 degree turn to settle (snappy; the sim facing itself is unchanged). */
export const DEFAULT_TURN_TIME = 0.15;

/** A skinned GLB (`models/characters/<id>.glb`) animated with library clips chosen by code. */
export interface SkinnedVisual {
  readonly id: string;
  readonly kind: 'skinned';
  /** Served model path, `characterModelPath(id)`. */
  readonly model: string;
  readonly family: SkeletonFamily;
  /** Uniform scale from model units to world units. */
  readonly scale: number;
  /** Extra yaw (radians) so the model's forward axis follows the sim facing. */
  readonly yawOffset: number;
  /** Seconds a 180 degree turn of the model takes to settle; absent = `DEFAULT_TURN_TIME`. */
  readonly turnTime?: number;
  /** Tint of the placeholder shown until the model loads. */
  readonly placeholderBody: number;
  /** Optional: fraction of the unit's moveSpeed below which `walk` replaces `run` (e.g. 0.4 = 40%). Absent = one locomotion clip (`run`) scaled to the ground speed. */
  readonly walkBelow?: number;
  readonly clips: Partial<Record<ClipRole, ClipMeta>>;
  readonly actions: Partial<Record<ActionKey, ClipMeta>>;
}

export type VisualDef = PlaceholderVisual | SkinnedVisual;

/** Skinned character ids are the asset folder name: c<N>_<slug>. */
export const CHARACTER_VISUAL_ID = /^c\d+_[a-z0-9]+$/;

/** Served path of a character's model. */
export function characterModelPath(id: string): string {
  return `models/characters/${id}.glb`;
}
