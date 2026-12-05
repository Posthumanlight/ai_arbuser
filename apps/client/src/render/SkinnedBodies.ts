import type { Object3D, Scene } from 'three';
import { visualDef, type ActionKey, type ClipRole, type SkinnedVisual } from '@arena/shared';
import { AnimationController, applyFade, instantiate, type AnimatedModel, type AnimInput, type UnitModel, type UnitModelTemplate } from '@arena/visuals';
import type { BodyViews } from './bodyViews';
import { facingToRotationY } from './coords';
import type { UnitStyle } from './RingBatch';

/**
 * How long a unit waits for its template's GPU warm-up before attaching anyway (the warm-up keeps running in the
 * background). A warm-up awaits `compileAsync` and animation frames, which can stall indefinitely (context lost
 * mid-way, a throttled or stopped rAF loop); without this bound such a visual would stay a placeholder forever.
 */
export const WARM_TIMEOUT_MS = 4000;

/** What a skinned body drives per frame (an `AnimationController`, or a fake in tests). */
export interface SkinnedController {
  readonly debug: { readonly role: ClipRole | null; readonly action: ActionKey | null; readonly clip?: string | null; readonly timeScale?: number | null; readonly actionClip?: string | null; readonly actionTimeScale?: number | null; readonly blending?: number | null };
  update(input: AnimInput, dt: number): void;
  dispose(): void;
}

export interface SkinnedBodiesOptions {
  /** Loads (once per visual id, cached) the visual's model template. */
  load(def: SkinnedVisual): Promise<UnitModelTemplate>;
  /**
   * Prepares a loaded template's GPU resources (shader program, texture) before its first unit attaches, so the
   * first draw does not compile in a game frame. Runs once per visual; a rejection is ignored (attach anyway).
   */
  warm?(template: UnitModelTemplate): Promise<void>;
  /** The warm-up of `def` took longer than `WARM_TIMEOUT_MS`: its units attach without waiting for it. */
  onWarmTimeout?(def: SkinnedVisual): void;
  /** Builds a unit's animation controller; default `new AnimationController(model, def)`. */
  controller?(model: AnimatedModel, def: SkinnedVisual): SkinnedController;
  /** The unit's model is in the scene (the caller drops its placeholder). */
  onAttach?(id: string): void;
  /** The load failed; the unit is dropped from this body kind (the caller keeps its placeholder). */
  onFail?(id: string, def: SkinnedVisual, error: unknown): void;
}

interface Entry {
  readonly def: SkinnedVisual;
  template: UnitModelTemplate | null;
  model: UnitModel | null;
  ctl: SkinnedController | null;
  x: number;
  y: number;
  facing: number;
  /** Posed since the last hide (an unposed body stays hidden). */
  visible: boolean;
  opacity: number;
  anim: AnimInput | null;
}

/**
 * Units whose visual is a skinned model (ADR 0012): one `UnitModel` per unit (cloned skeleton, its own
 * material, 1 draw call) and one `AnimationController`. A unit is held from `add`; its model attaches when
 * the template has loaded, with the last pose, opacity and animation state it was given meanwhile. A unit
 * removed before its load resolves never attaches. `contextLost` disposes every model and controller (the
 * templates stay cached); `contextRestored` instantiates them again, and the controllers resume from state.
 */
export class SkinnedBodies implements BodyViews {
  private readonly entries = new Map<string, Entry>();
  /** Loaded and warmed templates per visual id (a failed one is forgotten). */
  private readonly prepared = new Map<string, Promise<UnitModelTemplate>>();
  private suspended = false;

  constructor(
    private readonly scene: Scene,
    private readonly opts: SkinnedBodiesOptions,
  ) {}

  /** Units held (attached or loading). */
  get count(): number {
    return this.entries.size;
  }

  /** One draw call per attached, visible model. */
  get drawCalls(): number {
    let n = 0;
    for (const e of this.entries.values()) if (e.model && e.visible) n++;
    return n;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  /** The unit's template has loaded (its model is in the scene unless the GL context is lost). */
  isAttached(id: string): boolean {
    return (this.entries.get(id)?.template ?? null) !== null;
  }

  rootOf(id: string): Object3D | null {
    return this.entries.get(id)?.model?.root ?? null;
  }

  modelOf(id: string): UnitModel | null {
    return this.entries.get(id)?.model ?? null;
  }

  debugOf(id: string): { role: ClipRole | null; action: ActionKey | null; clip: string | null; timeScale: number | null; actionClip: string | null; actionTimeScale: number | null; blending: number | null } | null {
    const ctl = this.entries.get(id)?.ctl;
    return ctl ? { role: ctl.debug.role, action: ctl.debug.action, clip: ctl.debug.clip ?? null, timeScale: ctl.debug.timeScale ?? null, actionClip: ctl.debug.actionClip ?? null, actionTimeScale: ctl.debug.actionTimeScale ?? null, blending: ctl.debug.blending ?? null } : null;
  }

  /** Holds the unit if its visual is skinned (others are ignored) and starts loading its template. */
  add(id: string, visualId: string | undefined, _style: UnitStyle): void {
    const def = visualId !== undefined ? visualDef(visualId) : undefined;
    if (def?.kind !== 'skinned') return;
    this.remove(id);
    const entry: Entry = { def, template: null, model: null, ctl: null, x: 0, y: 0, facing: 0, visible: false, opacity: 1, anim: null };
    this.entries.set(id, entry);
    this.prepare(def).then(
      (template) => {
        if (this.entries.get(id) !== entry) return; // removed (or re-added) while loading
        entry.template = template;
        if (!this.suspended) this.attach(entry);
        this.opts.onAttach?.(id);
      },
      (error: unknown) => {
        if (this.entries.get(id) !== entry) return;
        this.entries.delete(id);
        this.opts.onFail?.(id, def, error);
      },
    );
  }

  /**
   * Loads and warms a skinned visual's template once (shared by every unit wearing it and by `preload` before
   * any unit does). A failed load is forgotten, so the caller decides whether to retry.
   */
  prepare(def: SkinnedVisual): Promise<UnitModelTemplate> {
    let p = this.prepared.get(def.id);
    if (!p) {
      const warm = this.opts.warm;
      p = this.opts.load(def).then((t) => (warm ? this.warmed(def, t, warm) : t));
      this.prepared.set(def.id, p);
      const pending = p;
      p.catch(() => {
        if (this.prepared.get(def.id) === pending) this.prepared.delete(def.id);
      });
    }
    return p;
  }

  /**
   * Resolves with the template once its warm-up settles (a rejection counts: the warm-up is only an
   * optimisation) or after `WARM_TIMEOUT_MS`, whichever comes first; a timed-out warm-up continues on its own.
   */
  private warmed(def: SkinnedVisual, template: UnitModelTemplate, warm: (t: UnitModelTemplate) => Promise<void>): Promise<UnitModelTemplate> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(template);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        this.opts.onWarmTimeout?.(def);
        done();
      }, WARM_TIMEOUT_MS);
      warm(template).then(done, done);
    });
  }

  remove(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.entries.delete(id);
    this.detach(e);
  }

  setPose(id: string, x: number, y: number, facing: number): void {
    const e = this.entries.get(id);
    if (!e) return;
    e.x = x;
    e.y = y;
    e.facing = facing;
    e.visible = true;
    if (e.model) this.applyPose(e, e.model);
  }

  hide(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    e.visible = false;
    if (e.model) e.model.root.visible = false;
  }

  setOpacity(id: string, opacity: number): void {
    const e = this.entries.get(id);
    if (!e || e.opacity === opacity) return;
    e.opacity = opacity;
    if (e.model) applyFade(e.model.material, opacity);
  }

  setAnim(id: string, input: AnimInput): void {
    const e = this.entries.get(id);
    if (e) e.anim = input;
  }

  update(dt: number): void {
    for (const e of this.entries.values()) if (e.ctl && e.anim) e.ctl.update(e.anim, dt);
  }

  /** WebGL context lost: frees every model and controller (templates stay cached for the restore). */
  contextLost(): void {
    this.suspended = true;
    for (const e of this.entries.values()) this.detach(e);
  }

  /** WebGL context restored: every loaded unit is instantiated again at its last pose. */
  contextRestored(): void {
    this.suspended = false;
    for (const e of this.entries.values()) if (e.template && !e.model) this.attach(e);
  }

  dispose(): void {
    for (const e of this.entries.values()) this.detach(e);
    this.entries.clear();
  }

  private attach(e: Entry): void {
    const template = e.template;
    if (!template) return;
    const model = instantiate(template);
    e.model = model;
    e.ctl = this.opts.controller ? this.opts.controller(model, e.def) : new AnimationController(model, e.def);
    if (e.opacity !== 1) applyFade(model.material, e.opacity);
    this.applyPose(e, model);
    this.scene.add(model.root);
    if (e.anim) e.ctl.update(e.anim, 0); // no bind pose for a frame
  }

  private detach(e: Entry): void {
    e.ctl?.dispose();
    e.ctl = null;
    if (e.model) {
      this.scene.remove(e.model.root);
      e.model.dispose();
      e.model = null;
    }
  }

  private applyPose(e: Entry, model: UnitModel): void {
    model.root.position.set(e.x, 0, e.y);
    model.root.rotation.set(0, facingToRotationY(e.facing), 0);
    model.root.visible = e.visible;
  }
}
