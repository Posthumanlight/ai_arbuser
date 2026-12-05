import { AnimationMixer, LoopOnce, LoopRepeat, type AnimationActionLoopStyles, type AnimationClip, type Object3D } from 'three';
import { blendFor, type ActionKey, type BlendParams, type ClipMeta, type ClipRole, type SkinnedVisual } from '@arena/shared';
import { UPPER_FADE_SECONDS, decide, playSpan, type AnimDecision, type AnimInput } from './animationCore';
import { DeadBlender } from './deadBlend';

/**
 * Weight of an upper-body action over the locomotion under it. three's mixer averages the weights per bone,
 * so a weight ≫ 1 makes the upper clip own the spine and arms (≈ 98 %) while the legs, absent from the
 * upper clip, keep the run at full weight.
 */
export const UPPER_LAYER_WEIGHT = 50;
/** An action track further than this (real seconds) from the sim clock is re-seeked. */
export const SEEK_TOLERANCE_SECONDS = 0.05;
const HIT_DONE_EPSILON = 1e-9;

/** The part of three's `AnimationAction` the controller drives (a fake in tests). */
export interface ActionLike {
  time: number;
  timeScale: number;
  clampWhenFinished: boolean;
  getClip(): AnimationClip;
  reset(): unknown;
  play(): unknown;
  stop(): unknown;
  setLoop(mode: AnimationActionLoopStyles, repetitions: number): unknown;
  setEffectiveWeight(weight: number): unknown;
  fadeIn(duration: number): unknown;
  fadeOut(duration: number): unknown;
}

/** The part of three's `AnimationMixer` the controller drives. */
export interface MixerLike {
  clipAction(clip: AnimationClip): ActionLike;
  update(deltaSeconds: number): unknown;
  stopAllAction(): unknown;
  uncacheRoot(root: Object3D): unknown;
}

/** The part of `DeadBlender` the controller drives (a spy in tests). */
export interface BlenderLike {
  readonly progress: number | null;
  begin(p: BlendParams): void;
  apply(dt: number): void;
  capture(dt: number): void;
  restore(): void;
  reset(): void;
}

/** What the controller animates: a root to bind to and the template's clips (a `UnitModel` is one). */
export interface AnimatedModel {
  readonly root: Object3D;
  readonly template: {
    readonly clips: ReadonlyMap<string, AnimationClip>;
    readonly upperClips: ReadonlyMap<string, AnimationClip>;
    readonly clipDurations: ReadonlyMap<string, number>;
  };
}

interface Track {
  readonly id: string;
  readonly action: ActionLike;
}

/**
 * Plays one skinned unit from sim state (rendering-animation.md "Animation"): each frame `decide` picks the
 * clips, and the controller turns changes into mixer calls.
 * - **Full-body track:** one clip at a time (base role or full-body action). A change (a new action is identified by
 *   its `seq`) starts the next clip at weight 1 and stops the previous one in the same frame, then DEAD-BLENDS
 *   (`DeadBlender`, M8.3) from the last shown pose into it with `blendFor(def, meta of the next clip)`. No crossfade,
 *   no deferral: locomotion → idle happens in the frame `decide` says idle.
 * - **Upper-body track:** an action while moving (not `layer: 'full'`) fades in over the base at `UPPER_LAYER_WEIGHT`
 *   and fades out (`UPPER_FADE_SECONDS`); it never dead-blends.
 * - **Seeking:** actions, hit and death (with a known tick) start at the decided time, and are re-seeked
 *   when they drift past `SEEK_TOLERANCE_SECONDS` (that re-pose resets the blender: no velocity across the jump);
 *   loops run on the mixer clock. One-shots clamp on their last frame (death holds it).
 * - **Hit:** a flinch, once started, plays its range to the end while the unit stays idle.
 * - **Frame order:** `blender.restore` → decide → set the layers (`begin` on a switch) → `mixer.update` →
 *   `blender.apply` → `blender.capture`.
 * - **Bones:** the blender takes every `Bone` under `model.root`. A bone the new clip does not animate eases to what
 *   the mixer leaves it at (the value three restores when the last action animating it stops: its bind pose on a fresh
 *   unit), because `restore` undoes the blender's own writes each frame.
 */
export class AnimationController {
  /** DEV/e2e: what the last `update` decided: the base role and its clip and tempo, the action, and the dead blend's progress (0..1, null when none). */
  readonly debug: { role: ClipRole | null; action: ActionKey | null; clip: string | null; timeScale: number | null; actionClip: string | null; actionTimeScale: number | null; blending: number | null } = { role: null, action: null, clip: null, timeScale: null, actionClip: null, actionTimeScale: null, blending: null };
  private readonly mixer: MixerLike;
  /** Null once disposed: no update, no bone write, and the per-bone buffers are released. */
  private blender: BlenderLike | null;
  private full: Track | null = null;
  private upper: Track | null = null;
  /** Upper-body actions fading out, with the seconds left before they are stopped. */
  private readonly retiring = new Map<ActionLike, number>();
  /** The latched hit flinch and the seconds it has left. */
  private hit: { base: AnimDecision['base']; left: number } | null = null;

  constructor(
    private readonly model: AnimatedModel,
    private readonly def: SkinnedVisual,
    mixer?: MixerLike,
    blender?: BlenderLike,
  ) {
    this.mixer = mixer ?? new AnimationMixer(model.root);
    // A fresh blender has no pose and no velocity: the first frame never blends (nothing to blend from).
    this.blender = blender ?? new DeadBlender(bonesOf(model.root));
  }

  update(input: AnimInput, dt: number): void {
    const blender = this.blender;
    if (!blender) return;
    blender.restore();
    const { clips, upperClips, clipDurations } = this.model.template;
    const d = decide(this.def, clipDurations, input);
    const act = d.action;
    const base = this.latchHit(d, clipDurations);
    const upperClip = act?.layer === 'upper' ? upperClips.get(act.clip) : undefined;
    const fullAction = act && !upperClip ? act : null;

    if (fullAction) {
      const clip = clips.get(fullAction.clip);
      if (clip) this.setFull(`action:${fullAction.key}:${fullAction.seq}:${fullAction.clip}`, clip, false, fullAction.time, fullAction.timeScale, fullAction.meta);
    } else {
      const clip = clips.get(base.clip);
      const meta = this.def.clips[base.role];
      if (clip) this.setFull(`role:${base.role}:${base.clip}`, clip, meta?.loop ?? true, base.time, base.timeScale, meta);
    }
    if (act && upperClip) this.setUpper(`upper:${act.key}:${act.seq}:${act.clip}`, upperClip, act.time, act.timeScale);
    else this.setUpper(null);

    this.debug.role = base.role;
    this.debug.clip = base.clip;
    this.debug.timeScale = base.timeScale;
    this.debug.action = act?.key ?? null;
    this.debug.actionClip = act?.clip ?? null;
    this.debug.actionTimeScale = act?.timeScale ?? null;
    // Retire before the mixer runs: a stop after `mixer.update` leaves that action's last pose on the bones, which the
    // next frame's `restore` would write back as if it were the mixer's value.
    this.retire(dt);
    this.mixer.update(dt);
    blender.apply(dt);
    blender.capture(dt);
    this.debug.blending = blender.progress;
    if (this.hit) this.hit.left -= dt;
  }

  /** Stops everything and drops the blender (mid-blend too): later `update`s do nothing and write no bone. Idempotent. */
  dispose(): void {
    if (!this.blender) return;
    this.blender.reset();
    this.blender = null;
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model.root);
    this.retiring.clear();
    this.full = null;
    this.upper = null;
    this.hit = null;
    this.debug.blending = null;
  }

  /** Keeps a started flinch while the unit stays idle and nothing acts; anything else ends it. */
  private latchHit(d: AnimDecision, durations: ReadonlyMap<string, number>): AnimDecision['base'] {
    if (d.base.role === 'hit') {
      if (this.hit && this.hit.left > HIT_DONE_EPSILON) return this.hit.base;
      const meta = this.def.clips.hit;
      const span = meta ? playSpan(meta, d.base.clip, durations) : null;
      const left = span ? (span[1] - span[0]) / d.base.timeScale : 0;
      const { time: _seekOnce, ...continuing } = d.base;
      this.hit = { base: continuing, left };
      return d.base;
    }
    if (this.hit && this.hit.left > HIT_DONE_EPSILON && !d.action && d.base.role === 'idle') return this.hit.base;
    this.hit = null;
    return d.base;
  }

  /**
   * The full-body track: the same id follows (tempo, re-seek); a new id starts its clip at weight 1, stops the previous
   * one at once and dead-blends into the new clip (`blendFor`: the clip's override, else the visual's, else the default).
   */
  private setFull(id: string, clip: AnimationClip, loop: boolean, time: number | undefined, timeScale: number, meta: ClipMeta | undefined): void {
    if (this.full?.id === id) {
      this.follow(this.full.action, time, timeScale);
      return;
    }
    const next = this.mixer.clipAction(clip);
    const prev = this.full;
    // Start before stopping: bones both clips animate stay bound, so three restores nothing in between.
    this.start(next, loop, time, timeScale, 1);
    if (prev && prev.action !== next) prev.action.stop();
    this.full = { id, action: next };
    if (prev) this.blender?.begin(blendFor(this.def, meta));
  }

  private setUpper(id: string | null, clip?: AnimationClip, time?: number, timeScale = 1): void {
    if (this.upper && this.upper.id === id) {
      this.follow(this.upper.action, time, timeScale);
      return;
    }
    if (this.upper) {
      this.upper.action.fadeOut(UPPER_FADE_SECONDS);
      this.retiring.set(this.upper.action, UPPER_FADE_SECONDS);
      this.upper = null;
    }
    if (id === null || !clip) return;
    const next = this.mixer.clipAction(clip);
    this.start(next, false, time, timeScale, UPPER_LAYER_WEIGHT);
    next.fadeIn(UPPER_FADE_SECONDS);
    this.upper = { id, action: next };
  }

  private start(a: ActionLike, loop: boolean, time: number | undefined, timeScale: number, weight: number): void {
    this.retiring.delete(a);
    a.reset();
    a.setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
    a.clampWhenFinished = !loop;
    a.setEffectiveWeight(weight);
    a.timeScale = timeScale;
    if (time !== undefined) a.time = time;
    a.play();
  }

  /**
   * Follows the decided speed, and re-seeks a seeking track that drifted from the sim clock (a reconnect, a clock
   * correction). The re-seek re-poses the unit, so the blender is reset: no pose velocity across the jump.
   */
  private follow(a: ActionLike, time: number | undefined, timeScale: number): void {
    a.timeScale = timeScale;
    if (time !== undefined && Math.abs(a.time - time) > SEEK_TOLERANCE_SECONDS * Math.max(1, timeScale)) {
      a.time = time;
      this.blender?.reset();
    }
  }

  /** Stops faded-out upper-body actions once their fade is over (unless they became current again). */
  private retire(dt: number): void {
    for (const [a, left] of this.retiring) {
      if (left - dt > 0) this.retiring.set(a, left - dt);
      else {
        this.retiring.delete(a);
        if (a !== this.full?.action && a !== this.upper?.action) a.stop();
      }
    }
  }
}

/** Every bone under `root` (a unit's cloned skeleton): what the dead blend acts on. */
function bonesOf(root: Object3D): Object3D[] {
  const bones: Object3D[] = [];
  root.traverse((o) => {
    if ((o as { isBone?: boolean }).isBone === true) bones.push(o);
  });
  return bones;
}
