import { TICK_RATE, type ActionKey, type AttackStyle, type CastableSlot, type ClipMeta, type ClipRole, type SkinnedVisual } from '@arena/shared';

/**
 * Fade in/out of the upper-body action layer (rendering-animation.md, *draft*). Full-body switches do not fade: they
 * dead-blend (`DeadBlender`, params from `blendFor`).
 */
export const UPPER_FADE_SECONDS = 0.1;
/** Interpolated speeds at or below this (units/s) count as standing: snapshot jitter never twitches the legs. */
export const STANDING_SPEED = 0.05;

/**
 * What the controller reads each frame; every tick is a (fractional) sim tick on the same timeline as the
 * synced `ActionView` (the client's render tick).
 */
export interface AnimInput {
  readonly nowTick: number;
  /** Interpolated ground speed (units/s). */
  readonly speed: number;
  /** The unit's current move speed stat (the optional walk threshold is `walkBelow × moveSpeed`). */
  readonly moveSpeed: number;
  readonly dead: boolean;
  /** Tick of the death, if known: the death clip seeks to it (a reconnect shows the fallen pose). */
  readonly deadSinceTick?: number;
  /** The synced `ActionView` (null for `action: none`); `slot` is `CASTABLE_SLOTS[view.slot]` for a cast. */
  readonly action: {
    readonly kind: 'attack' | 'cast';
    readonly slot?: CastableSlot;
    /** Attacks only: the swing's style (`ActionView.style` through `ATTACK_STYLES`); absent = `default`. */
    readonly style?: AttackStyle;
    readonly seq: number;
    readonly startTick: number;
    readonly hitTick: number;
  } | null;
  /** The synced `DashView` while it exists: first moving tick and its length in ticks. */
  readonly dash: { readonly startTick: number; readonly durationTicks: number } | null;
  /** The unit lost hp this frame. */
  readonly hurt: boolean;
}

export interface AnimDecision {
  /**
   * The state clip: locomotion, the dash's run, a hit flinch or death. `time` (seconds of the source clip) is
   * set for the one-shots that seek (hit, death with a known tick); otherwise the controller's own clock runs.
   */
  readonly base: { readonly role: ClipRole; readonly clip: string; readonly timeScale: number; readonly time?: number };
  /**
   * The action clip active at `nowTick`: `clip` is the variant played, `time` the second of the source clip at
   * `nowTick`, `layer` full body (standing, dashing, or a `layer: 'full'` clip) or upper body (while moving).
   */
  readonly action: {
    readonly key: ActionKey;
    readonly seq: number;
    readonly clip: string;
    readonly time: number;
    readonly timeScale: number;
    readonly layer: 'full' | 'upper';
    /** The action's data row (its `blend` override, if any, is resolved by `blendFor`). */
    readonly meta: ClipMeta;
  } | null;
}

const END_EPSILON_TICKS = 1e-6;

/** Locomotion fallbacks when a visual lacks a role's clip. */
const ROLE_FALLBACK: Partial<Record<ClipRole, ClipRole>> = { walk: 'run', run: 'walk', hit: 'idle', stun: 'idle', death: 'idle' };

/**
 * Picks the clips for one frame from sim state (pure). Priority: death > action > dash > hit > locomotion.
 *
 * Timing conventions (all clip times are seconds of the SOURCE clip, measured from its start):
 * - a clip plays `[range.start, range.end]` (default: the whole clip), so its play length is
 *   `end − start` and an action's time is `range.start + elapsed × timeScale`;
 * - `hitTime` / `variantHitTimes` are measured from the clip start, so the windup fit is
 *   `timeScale = (hitTime − range.start) / windupSeconds` and the clip is at `hitTime` on `hitTick`;
 * - an action is active on `[startTick, startTick + playLength / timeScale × TICK_RATE)`; outside it
 *   (stale, or not started on this clock yet) the base clip shows.
 */
export function decide(def: SkinnedVisual, clipDurations: ReadonlyMap<string, number>, input: AnimInput): AnimDecision {
  if (input.dead) {
    const death = baseClip(def, clipDurations, 'death');
    if (death) {
      const meta = death.meta;
      const ts = meta.speed ?? 1;
      const span = playSpan(meta, meta.clip, clipDurations);
      const time =
        input.deadSinceTick === undefined || !span
          ? undefined
          : Math.min(span[1], Math.max(span[0], span[0] + ((input.nowTick - input.deadSinceTick) / TICK_RATE) * ts));
      return { base: { role: death.role, clip: meta.clip, timeScale: ts, ...(time === undefined ? {} : { time }) }, action: null };
    }
  }
  const moving = input.speed > STANDING_SPEED;
  const action = input.dead ? null : activeAction(def, clipDurations, input, moving);
  const base = input.dash ? dashBase(def, clipDurations, input) : locomotion(def, clipDurations, input, moving);
  if (!action && !input.dash && !moving && input.hurt) {
    const hit = baseClip(def, clipDurations, 'hit');
    if (hit && hit.role === 'hit') {
      const span = playSpan(hit.meta, hit.meta.clip, clipDurations);
      return { base: { role: 'hit', clip: hit.meta.clip, timeScale: hit.meta.speed ?? 1, time: span ? span[0] : 0 }, action: null };
    }
  }
  return { base, action };
}

function locomotion(def: SkinnedVisual, durations: ReadonlyMap<string, number>, input: AnimInput, moving: boolean): AnimDecision['base'] {
  const wanted: ClipRole = !moving ? 'idle' : def.walkBelow !== undefined && input.speed < def.walkBelow * input.moveSpeed ? 'walk' : 'run';
  const found = baseClip(def, durations, wanted) ?? baseClip(def, durations, 'idle');
  if (!found) return { role: 'idle', clip: '', timeScale: 1 };
  return { role: found.role, clip: found.meta.clip, timeScale: groundTimeScale(found.role, found.meta, input.speed) };
}

/** A dash (no action over it) runs, never idles or walks: the interpolated speed lags at its start. */
function dashBase(def: SkinnedVisual, durations: ReadonlyMap<string, number>, input: AnimInput): AnimDecision['base'] {
  const run = baseClip(def, durations, 'run');
  if (!run) return locomotion(def, durations, input, true);
  return { role: run.role, clip: run.meta.clip, timeScale: Math.max(1, groundTimeScale(run.role, run.meta, input.speed)) };
}

/** Locomotion clips with a `speed` are scaled to the ground speed (`speed` is the clip's natural speed, u/s), capped at `maxTimeScale`. */
export function groundTimeScale(role: ClipRole, meta: ClipMeta, speed: number): number {
  if ((role === 'run' || role === 'walk') && meta.speed !== undefined && meta.speed > 0) {
    const scale = speed / meta.speed;
    return meta.maxTimeScale === undefined ? scale : Math.min(scale, meta.maxTimeScale);
  }
  if (role === 'run' || role === 'walk') return 1;
  return meta.speed ?? 1;
}

function activeAction(def: SkinnedVisual, durations: ReadonlyMap<string, number>, input: AnimInput, moving: boolean): AnimDecision['action'] {
  const a = input.action;
  if (!a) return null;
  const found = actionMeta(def, a.kind, a.slot, a.style);
  if (!found) return null;
  const { key, meta } = found;
  const variants = meta.variants && meta.variants.length > 0 ? meta.variants : [meta.clip];
  const clip = variants[((a.seq % variants.length) + variants.length) % variants.length]!;
  const span = playSpan(meta, clip, durations);
  if (!span) return null;
  const playLength = span[1] - span[0];

  let timeScale = meta.speed ?? 1;
  if (meta.fit === 'dash') {
    // Fitted from the cast to the dash's end; the dash view is gone once the dash is over, and so is this clip.
    if (!input.dash) return null;
    const ticks = input.dash.startTick + input.dash.durationTicks - a.startTick;
    timeScale = finitePositive(playLength / (ticks / TICK_RATE), timeScale);
  } else if (meta.fit === 'windup') {
    const hitTime = meta.variantHitTimes?.[clip] ?? meta.hitTime;
    const windup = (a.hitTick - a.startTick) / TICK_RATE;
    // An instant action (hitTick === startTick) has no windup to fit: it plays at its own speed.
    if (hitTime !== undefined && windup > 0) timeScale = finitePositive((hitTime - span[0]) / windup, timeScale);
  }

  const elapsed = (input.nowTick - a.startTick) / TICK_RATE;
  // Over at its end tick (the epsilon absorbs float noise of range lengths such as 1.8 − 0.6).
  if (elapsed < 0 || input.nowTick >= a.startTick + (playLength / timeScale) * TICK_RATE - END_EPSILON_TICKS) return null;
  // Full body when standing or dashing; upper body over the locomotion while moving, unless the clip is `full`.
  const layer = moving && !input.dash && meta.layer !== 'full' ? 'upper' : 'full';
  return { key, seq: a.seq, clip, time: span[0] + elapsed * timeScale, timeScale, layer, meta };
}

/**
 * The action clip for an attack (its style's `attack.<style>`, else the `attack` action, else the attack role) or a
 * cast (its slot's, else `cast`).
 */
function actionMeta(def: SkinnedVisual, kind: 'attack' | 'cast', slot: CastableSlot | undefined, style: AttackStyle | undefined): { key: ActionKey; meta: ClipMeta } | null {
  if (kind === 'attack') {
    if (style && style !== 'default') {
      const styled = def.actions[`attack.${style}`];
      if (styled) return { key: `attack.${style}`, meta: styled };
    }
    const meta = def.actions.attack ?? def.clips.attack;
    return meta ? { key: 'attack', meta } : null;
  }
  const own = slot ? def.actions[`cast.${slot}`] : undefined;
  if (own && slot) return { key: `cast.${slot}`, meta: own };
  return def.actions.cast ? { key: 'cast', meta: def.actions.cast } : null;
}

/** The role's clip, or its fallback's; null when neither is mapped to a known clip. */
function baseClip(def: SkinnedVisual, durations: ReadonlyMap<string, number>, role: ClipRole): { role: ClipRole; meta: ClipMeta } | null {
  const meta = def.clips[role];
  if (meta && durations.has(meta.clip)) return { role, meta };
  const fallback = ROLE_FALLBACK[role];
  const second = fallback ? def.clips[fallback] : undefined;
  return fallback && second && durations.has(second.clip) ? { role: fallback, meta: second } : null;
}

/** `[start, end]` played of `clip` (seconds of the source clip), or null for an unknown clip. */
export function playSpan(meta: ClipMeta, clip: string, durations: ReadonlyMap<string, number>): readonly [number, number] | null {
  const duration = durations.get(clip);
  if (duration === undefined) return null;
  const start = meta.range ? Math.min(meta.range[0], duration) : 0;
  const end = meta.range ? Math.min(meta.range[1], duration) : duration;
  return end > start ? [start, end] : null;
}

function finitePositive(v: number, fallback: number): number {
  return Number.isFinite(v) && v > 0 ? v : fallback;
}
