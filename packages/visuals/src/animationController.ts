import { AnimationMixer, LoopOnce, LoopRepeat, type AnimationActionLoopStyles, type AnimationClip, type Object3D } from 'three';
import type { ActionKey, ClipRole, SkinnedVisual } from '@arena/shared';
import { CROSSFADE_SECONDS, decide, playSpan, type AnimDecision, type AnimInput } from './animationCore';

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
  crossFadeTo(fadeInAction: ActionLike, duration: number, warp: boolean): unknown;
}

/** The part of three's `AnimationMixer` the controller drives. */
export interface MixerLike {
  clipAction(clip: AnimationClip): ActionLike;
  update(deltaSeconds: number): unknown;
  stopAllAction(): unknown;
  uncacheRoot(root: Object3D): unknown;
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
 * - **Full-body track:** one clip at a time (base role or full-body action); any change crossfades
 *   (`CROSSFADE_SECONDS`). A new action is identified by its `seq`.
 * - **Upper-body track:** an action while moving (not `layer: 'full'`) fades in over the base at `UPPER_LAYER_WEIGHT`.
 * - **Seeking:** actions, hit and death (with a known tick) start at the decided time, and are re-seeked
 *   when they drift past `SEEK_TOLERANCE_SECONDS`; loops run on the mixer clock. One-shots clamp on their
 *   last frame (death holds it).
 * - **Hit:** a flinch, once started, plays its range to the end while the unit stays idle.
 */
export class AnimationController {
  /** DEV/e2e: what the last `update` decided: the base role and its clip and tempo, and the action. */
  readonly debug: { role: ClipRole | null; action: ActionKey | null; clip: string | null; timeScale: number | null } = { role: null, action: null, clip: null, timeScale: null };
  private readonly mixer: MixerLike;
  private full: Track | null = null;
  private upper: Track | null = null;
  /** Actions fading out, with the seconds left before they are stopped. */
  private readonly retiring = new Map<ActionLike, number>();
  /** The latched hit flinch and the seconds it has left. */
  private hit: { base: AnimDecision['base']; left: number } | null = null;

  constructor(
    private readonly model: AnimatedModel,
    private readonly def: SkinnedVisual,
    mixer?: MixerLike,
  ) {
    this.mixer = mixer ?? new AnimationMixer(model.root);
  }

  update(input: AnimInput, dt: number): void {
    const { clips, upperClips, clipDurations } = this.model.template;
    const d = decide(this.def, clipDurations, input);
    const base = this.latchHit(d, clipDurations);
    const act = d.action;
    const upperClip = act?.layer === 'upper' ? upperClips.get(act.clip) : undefined;
    const fullAction = act && !upperClip ? act : null;

    if (fullAction) {
      const clip = clips.get(fullAction.clip);
      if (clip) this.setFull(`action:${fullAction.key}:${fullAction.seq}:${fullAction.clip}`, clip, false, fullAction.time, fullAction.timeScale);
    } else {
      const clip = clips.get(base.clip);
      const loop = this.def.clips[base.role]?.loop ?? true;
      if (clip) this.setFull(`role:${base.role}:${base.clip}`, clip, loop, base.time, base.timeScale);
    }
    if (act && upperClip) this.setUpper(`upper:${act.key}:${act.seq}:${act.clip}`, upperClip, act.time, act.timeScale);
    else this.setUpper(null);

    this.debug.role = base.role;
    this.debug.clip = base.clip;
    this.debug.timeScale = base.timeScale;
    this.debug.action = act?.key ?? null;
    this.mixer.update(dt);
    if (this.hit) this.hit.left -= dt;
    this.retire(dt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model.root);
    this.retiring.clear();
    this.full = null;
    this.upper = null;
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

  private setFull(id: string, clip: AnimationClip, loop: boolean, time: number | undefined, timeScale: number): void {
    if (this.full?.id === id) {
      this.follow(this.full.action, time, timeScale);
      return;
    }
    const next = this.mixer.clipAction(clip);
    const prev = this.full;
    this.start(next, loop, time, timeScale, 1);
    if (prev && prev.action !== next) {
      prev.action.crossFadeTo(next, CROSSFADE_SECONDS, false);
      this.retiring.set(prev.action, CROSSFADE_SECONDS);
    }
    this.full = { id, action: next };
  }

  private setUpper(id: string | null, clip?: AnimationClip, time?: number, timeScale = 1): void {
    if (this.upper && this.upper.id === id) {
      this.follow(this.upper.action, time, timeScale);
      return;
    }
    if (this.upper) {
      this.upper.action.fadeOut(CROSSFADE_SECONDS);
      this.retiring.set(this.upper.action, CROSSFADE_SECONDS);
      this.upper = null;
    }
    if (id === null || !clip) return;
    const next = this.mixer.clipAction(clip);
    this.start(next, false, time, timeScale, UPPER_LAYER_WEIGHT);
    next.fadeIn(CROSSFADE_SECONDS);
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

  /** Follows the decided speed, and re-seeks a seeking track that drifted from the sim clock. */
  private follow(a: ActionLike, time: number | undefined, timeScale: number): void {
    a.timeScale = timeScale;
    if (time !== undefined && Math.abs(a.time - time) > SEEK_TOLERANCE_SECONDS * Math.max(1, timeScale)) a.time = time;
  }

  /** Stops faded-out actions once their fade is over (unless they became current again). */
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
