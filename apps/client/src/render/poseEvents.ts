/** The slice of a mirror entity the tracker reads (`MirrorEntity` is one). */
export interface PoseEventUnit {
  readonly id: string;
  readonly components: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>;
}

/** What happened to one unit this frame. Reused per unit: read it before the next `observe` of the same unit. */
export interface PoseEvents {
  /** A DashView with a new `startTick` appeared. */
  dashStarted: boolean;
  /** The unit was dead on its previous frame and is alive now. */
  respawned: boolean;
  /** The model should face its target at once (a dash start or a respawn), not ease there. */
  snap: boolean;
}

interface UnitMemory {
  readonly events: PoseEvents;
  /** `startTick` of the dash seen last frame, or NaN. */
  dashKey: number;
  wasDead: boolean;
}

/**
 * Per-unit "pose events" derived from the mirror, once per frame for EVERY unit (any body kind): the facing
 * smoothing snaps on them (`UnitViews.setPose`), and the animation inputs of skinned units read `dashStarted`.
 * Events live only in the object `observe` returns, so each one is true for the frame it happens, never longer.
 */
export class PoseEventTracker {
  private readonly units = new Map<string, UnitMemory>();

  observe(u: PoseEventUnit): PoseEvents {
    const m = this.memoryOf(u.id);
    const dead = u.components.dead !== undefined;
    const startTick = u.components.dashView?.startTick;
    const dash = typeof startTick === 'number' ? startTick : Number.NaN;
    const e = m.events;
    e.dashStarted = !Number.isNaN(dash) && dash !== m.dashKey;
    e.respawned = m.wasDead && !dead;
    e.snap = e.dashStarted || e.respawned;
    m.dashKey = dash;
    m.wasDead = dead;
    return e;
  }

  forget(id: string): void {
    this.units.delete(id);
  }

  private memoryOf(id: string): UnitMemory {
    let m = this.units.get(id);
    if (!m) {
      m = { events: { dashStarted: false, respawned: false, snap: false }, dashKey: Number.NaN, wasDead: false };
      this.units.set(id, m);
    }
    return m;
  }
}
