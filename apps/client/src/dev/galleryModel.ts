import { VISUAL_DEFS, type ClipMeta, type SkinnedVisual } from '@arena/shared';

/** One playable button of the dev model gallery: a clip role, an action, or one variant of an attack. */
export interface GalleryEntry {
  /** `role:<role>`, `action:<key>` or `<…>:attack:<n>` for variants. */
  readonly id: string;
  readonly label: string;
  readonly clip: string;
  readonly loop: boolean;
  readonly range?: readonly [number, number];
  /** Second of the blow (attacks); the gallery draws it as a marker on the scrubber. */
  readonly hitTime?: number;
  readonly fit?: ClipMeta['fit'];
  readonly layer?: ClipMeta['layer'];
  readonly keepRoot: boolean;
  readonly speed?: number;
}

export function skinnedVisuals(): SkinnedVisual[] {
  return VISUAL_DEFS.filter((v): v is SkinnedVisual => v.kind === 'skinned');
}

function fromMeta(id: string, label: string, meta: ClipMeta, clip: string, hitTime: number | undefined): GalleryEntry {
  return {
    id,
    label,
    clip,
    loop: meta.loop,
    ...(meta.range ? { range: meta.range } : {}),
    ...(hitTime !== undefined ? { hitTime } : {}),
    ...(meta.fit ? { fit: meta.fit } : {}),
    ...(meta.layer ? { layer: meta.layer } : {}),
    keepRoot: meta.keepRoot === true,
    ...(meta.speed !== undefined ? { speed: meta.speed } : {}),
  };
}

function expand(prefix: string, name: string, meta: ClipMeta): GalleryEntry[] {
  const variants = meta.variants;
  if (!variants || variants.length === 0) return [fromMeta(`${prefix}:${name}`, name, meta, meta.clip, meta.hitTime)];
  return variants.map((clip, i) =>
    fromMeta(`${prefix}:${name}:${i}`, `${name} ${i + 1}`, meta, clip, meta.variantHitTimes?.[clip] ?? meta.hitTime),
  );
}

/** Every clip role and every action (attack variants expanded) of a skinned visual, in data order. */
export function galleryEntries(def: SkinnedVisual): GalleryEntry[] {
  const out: GalleryEntry[] = [];
  for (const [role, meta] of Object.entries(def.clips)) out.push(...expand('role', role, meta));
  for (const [key, meta] of Object.entries(def.actions)) out.push(...expand('action', key, meta));
  return out;
}

/** The [start, end] seconds a clip plays: its `range` clamped to the clip, else the whole clip. */
export function playWindow(range: readonly [number, number] | undefined, duration: number): [number, number] {
  if (!range) return [0, duration];
  return [Math.min(range[0], duration), Math.min(range[1], duration)];
}

export interface WindowStep {
  /** The clip time to show after the step (always inside the window). */
  readonly time: number;
  /** One-shot reached the window end (`time` is the end): the gallery holds, then restarts at the start. */
  readonly ended: boolean;
  /** `time + dt x timeScale` before any wrap or clamp, for hit-marker crossing tests. */
  readonly unwrapped: number;
}

/**
 * One step of gallery playback inside a window. The gallery computes the time itself (three's LoopRepeat wraps at
 * the clip duration inside `mixer.update`, which loses the window end whenever it equals the duration): a loop wraps
 * back to `start`, a one-shot stops at `end`.
 */
export function advanceWindow(time: number, dt: number, timeScale: number, window: readonly [number, number], loop: boolean): WindowStep {
  const [start, end] = window;
  const unwrapped = time + dt * timeScale;
  if (unwrapped < end) return { time: unwrapped, ended: false, unwrapped };
  if (loop) return { time: start + ((unwrapped - start) % Math.max(end - start, 1e-3)), ended: false, unwrapped };
  return { time: end, ended: true, unwrapped };
}

/** True when a step from `before` to `unwrapped` (see `WindowStep`) passed the hit second. */
export function crossedHit(before: number, unwrapped: number, hitTime: number | undefined): boolean {
  return hitTime !== undefined && before < hitTime && unwrapped >= hitTime;
}

/** One frame of the dev gallery's pause/step controls (seconds of clip time). */
export const GALLERY_STEP_SECONDS = 1 / 60;

/** `time + delta` (either sign) inside a window: a loop wraps around it, a one-shot clamps at its ends. */
export function stepWindow(time: number, delta: number, window: readonly [number, number], loop: boolean): number {
  const [start, end] = window;
  const t = time + delta;
  if (!loop) return Math.min(Math.max(t, start), end);
  const span = Math.max(end - start, 1e-3);
  return start + ((((t - start) % span) + span) % span);
}

/** The neutral times to mark on a clip's timeline: those detected from the feet, and the data ones when set (both only inside the clip). */
export function exitMarks(detected: readonly number[], data: readonly number[] | undefined, duration: number): { detected: number[]; data: number[] } {
  const inside = (ts: readonly number[]): number[] => ts.filter((t) => t >= 0 && t <= duration);
  return { detected: inside(detected), data: inside(data ?? []) };
}
