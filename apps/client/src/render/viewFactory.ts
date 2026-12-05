import type { Scene } from 'three';
import { DEFAULT_TURN_TIME, visualDef, type ActionKey, type ClipRole, type SkinnedVisual, type VisualDef } from '@arena/shared';
import type { AnimInput, UnitModelTemplate } from '@arena/visuals';
import type { BodyViews } from './bodyViews';
import { FacingSmoother } from './facingSmoother';
import { PlaceholderBodies } from './PlaceholderBodies';
import { RingBatch, type UnitStyle } from './RingBatch';
import { SkinnedBodies, WARM_TIMEOUT_MS, type SkinnedBodiesOptions } from './SkinnedBodies';

export type BodyKind = 'placeholder' | 'skinned';

/** What `__debug.unitAnim(id)` reports: the body kind, and for a skinned body its current clip role, base clip, tempo and action. */
export interface UnitAnimDebug {
  readonly kind: BodyKind;
  readonly role?: ClipRole | null;
  readonly action?: ActionKey | null;
  /** The base clip (GLB clip name) and its playback speed multiplier. */
  readonly clip?: string | null;
  readonly timeScale?: number | null;
  /** The playing action's clip (GLB name) and tempo, null with no action (M8.2). */
  readonly actionClip?: string | null;
  readonly actionTimeScale?: number | null;
  /** The dead blend's progress 0..1, null when none runs (M8.3). */
  readonly blending?: number | null;
}

export interface UnitViewsOptions {
  /** Loads a skinned visual's template (`loadUnitModel` with the served URL). */
  load(def: SkinnedVisual): Promise<UnitModelTemplate>;
  /** Warms a loaded template's GPU program and texture before its first unit attaches (see `SkinnedBodiesOptions.warm`). */
  warm?: SkinnedBodiesOptions['warm'];
  controller?: SkinnedBodiesOptions['controller'];
  /** Where a failed model load is reported (once per visual id); default `console.warn`. */
  warn?(message: string, error: unknown): void;
}

/** Which body kind a visual id gets: its `VISUAL_DEFS` row decides, never the unit or hero id. */
export function bodyKindOf(visualId: string | undefined): BodyKind {
  return visualId !== undefined && visualDef(visualId)?.kind === 'skinned' ? 'skinned' : 'placeholder';
}

/** Seconds a 180 degree turn of the unit's model takes: its visual's `turnTime`, else `DEFAULT_TURN_TIME`. */
export function turnTimeOf(def: VisualDef | undefined): number {
  return def?.turnTime ?? DEFAULT_TURN_TIME;
}

/**
 * Every unit's view (client.md "Unit views"): a ground ring in the shared `RingBatch`, plus a body chosen by
 * its visual's kind (`bodyKindOf`). A skinned unit shows the placeholder figurine until its model has
 * loaded and been warmed (GPU program + texture, `warm`), then the skinned body alone; `preload` does both
 * before any unit exists; a failed load keeps the placeholder (logged once per visual id, not
 * retried this session). Draw calls: 1 ring batch + 3 placeholder parts for any number of units, + 1 per
 * visible skinned unit. Calls are forwarded to every body kind; each ignores the ids it does not hold.
 */
export class UnitViews implements BodyViews {
  readonly rings: RingBatch;
  readonly placeholders: PlaceholderBodies;
  readonly skinned: SkinnedBodies;
  private readonly failed = new Set<string>();
  private readonly facings = new FacingSmoother();
  private readonly turnTimes = new Map<string, number>();
  private readonly warn: (message: string, error: unknown) => void;

  constructor(scene: Scene, capacity: number, opts: UnitViewsOptions) {
    this.warn = opts.warn ?? ((message, error) => console.warn(message, error));
    this.rings = new RingBatch(scene, capacity);
    this.placeholders = new PlaceholderBodies(scene, capacity);
    this.skinned = new SkinnedBodies(scene, {
      load: opts.load,
      ...(opts.warm ? { warm: opts.warm } : {}),
      ...(opts.controller ? { controller: opts.controller } : {}),
      onAttach: (id) => this.placeholders.remove(id),
      onFail: (_id, def, error) => this.loadFailed(def, error),
      // Once per visual: prepare() warms each visual once, so the timeout fires at most once.
      onWarmTimeout: (def) => this.warn(`model '${def.id}' GPU warm-up timed out after ${WARM_TIMEOUT_MS} ms; its units attach without it`, null),
    });
  }

  /**
   * Loads and warms the skinned visuals among `visualIds` before any unit wears them (at startup, while the
   * client connects), so a model's first-load hitch is not in the middle of play. Other ids are ignored.
   */
  preload(visualIds: Iterable<string>): void {
    for (const id of visualIds) {
      const def = visualDef(id);
      if (def?.kind !== 'skinned' || this.failed.has(def.id)) continue;
      this.skinned.prepare(def).catch((error: unknown) => this.loadFailed(def, error));
    }
  }

  /** A visual's model failed: warned once, never retried this session (its units keep the placeholder). */
  private loadFailed(def: SkinnedVisual, error: unknown): void {
    if (this.failed.has(def.id)) return;
    this.failed.add(def.id);
    this.warn(`model '${def.id}' failed to load; its units keep the placeholder body`, error);
  }

  add(id: string, visualId: string | undefined, style: UnitStyle): void {
    this.remove(id);
    this.turnTimes.set(id, turnTimeOf(visualId === undefined ? undefined : visualDef(visualId)));
    this.rings.add(id, style);
    this.placeholders.add(id, visualId, style);
    if (bodyKindOf(visualId) === 'skinned' && visualId !== undefined && !this.failed.has(visualId)) this.skinned.add(id, visualId, style);
  }

  setStyle(id: string, style: UnitStyle): void {
    this.rings.setStyle(id, style);
  }

  remove(id: string): void {
    this.facings.remove(id);
    this.turnTimes.delete(id);
    this.rings.remove(id);
    this.placeholders.remove(id);
    this.skinned.remove(id);
  }

  has(id: string): boolean {
    return this.rings.has(id);
  }

  /** The body that renders the unit now, or null for an unknown id. */
  kindOf(id: string): BodyKind | null {
    if (this.skinned.isAttached(id)) return 'skinned';
    return this.placeholders.has(id) ? 'placeholder' : null;
  }

  /** True when the unit's body animates (and so plays its death instead of hiding). */
  animates(id: string): boolean {
    return this.skinned.isAttached(id);
  }

  debugOf(id: string): UnitAnimDebug | null {
    const kind = this.kindOf(id);
    if (kind !== 'skinned') return kind ? { kind } : null;
    const d = this.skinned.debugOf(id);
    return { kind, role: d?.role ?? null, action: d?.action ?? null, clip: d?.clip ?? null, timeScale: d?.timeScale ?? null, actionClip: d?.actionClip ?? null, actionTimeScale: d?.actionTimeScale ?? null, blending: d?.blending ?? null };
  }

  /** Call once per frame before the poses: the frame time the facing smoothing steps by. */
  beginFrame(dt: number): void {
    this.facings.beginFrame(dt);
  }

  /**
   * `facing` is the sim facing; the bodies get the smoothed one (`FacingSmoother`). `snap` shows it at once
   * (a dash start, a respawn); a position jump beyond `SNAP_DISTANCE` does too.
   */
  setPose(id: string, x: number, y: number, facing: number, snap = false): void {
    const shown = this.facings.facing(id, x, y, facing, this.turnTimes.get(id) ?? DEFAULT_TURN_TIME, snap);
    this.rings.setPose(id, x, y);
    this.placeholders.setPose(id, x, y, shown);
    this.skinned.setPose(id, x, y, shown);
  }

  /** DEV debug: the unit's shown and target facing, or null for an unknown id. */
  yawOf(id: string): { shown: number; target: number } | null {
    return this.facings.debugOf(id);
  }

  hide(id: string): void {
    this.rings.hide(id);
    this.placeholders.hide(id);
    this.skinned.hide(id);
  }

  setOpacity(id: string, opacity: number): void {
    this.placeholders.setOpacity(id, opacity);
    this.skinned.setOpacity(id, opacity);
  }

  /** Call after `setPose`: a dead unit's ring is hidden while its skinned body plays the death. */
  setAnim(id: string, input: AnimInput): void {
    this.skinned.setAnim(id, input);
    if (input.dead) this.rings.hide(id);
  }

  update(dt: number): void {
    this.rings.commit();
    this.placeholders.update();
    this.skinned.update(dt);
  }

  drawCalls(): number {
    return this.rings.drawCalls + this.placeholders.drawCalls + this.skinned.drawCalls;
  }

  contextLost(): void {
    this.skinned.contextLost();
  }

  contextRestored(): void {
    this.skinned.contextRestored();
  }

  dispose(): void {
    this.rings.dispose();
    this.placeholders.dispose();
    this.skinned.dispose();
  }
}

/** The view factory: unit views for a scene (the body kind per unit comes from its visual's data row). */
export function createUnitViews(scene: Scene, capacity: number, opts: UnitViewsOptions): UnitViews {
  return new UnitViews(scene, capacity, opts);
}
