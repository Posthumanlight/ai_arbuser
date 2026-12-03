import type { Scene } from 'three';
import { visualDef, type ActionKey, type ClipRole, type SkinnedVisual } from '@arena/shared';
import type { AnimInput, UnitModelTemplate } from '@arena/visuals';
import type { BodyViews } from './bodyViews';
import { PlaceholderBodies } from './PlaceholderBodies';
import { RingBatch, type UnitStyle } from './RingBatch';
import { SkinnedBodies, WARM_TIMEOUT_MS, type SkinnedBodiesOptions } from './SkinnedBodies';

export type BodyKind = 'placeholder' | 'skinned';

/** What `__debug.unitAnim(id)` reports: the body kind, and for a skinned body its current clip role and action. */
export interface UnitAnimDebug {
  readonly kind: BodyKind;
  readonly role?: ClipRole | null;
  readonly action?: ActionKey | null;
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
    this.rings.add(id, style);
    this.placeholders.add(id, visualId, style);
    if (bodyKindOf(visualId) === 'skinned' && visualId !== undefined && !this.failed.has(visualId)) this.skinned.add(id, visualId, style);
  }

  setStyle(id: string, style: UnitStyle): void {
    this.rings.setStyle(id, style);
  }

  remove(id: string): void {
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
    return { kind, role: d?.role ?? null, action: d?.action ?? null };
  }

  setPose(id: string, x: number, y: number, facing: number): void {
    this.rings.setPose(id, x, y);
    this.placeholders.setPose(id, x, y, facing);
    this.skinned.setPose(id, x, y, facing);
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
