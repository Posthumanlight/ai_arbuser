import { ACTION_ATTACK, ACTION_CAST, ATTACK_STYLES, CASTABLE_SLOTS, TICK_RATE, type AttackStyle, type CastableSlot, type Vec2 } from '@arena/shared';
import { STANDING_SPEED, type AnimInput } from '@arena/visuals';
import type { PoseEvents } from './poseEvents';

const TICK_MS = 1000 / TICK_RATE;
/** Time constant (s) of the light smoothing of the own hero's per-frame predicted speed. */
export const OWN_SPEED_SMOOTH_SECONDS = 0.06;
/** Consecutive standing frames after which the own hero's animation speed drops to its raw value (see `build`). */
export const STAND_FRAMES = 2;
/** A per-frame jump longer than this (units) is a teleport or a snap correction, not a speed. */
export const TELEPORT_DISTANCE = 3;
/** A unit already dead when first seen died this long ago: its death clip shows the last frame (no replay). */
export const LATE_DEATH_TICKS = 60 * TICK_RATE;

/** The slice of a mirror entity the animation inputs read (`MirrorEntity` is one). */
export interface AnimUnit {
  readonly id: string;
  readonly components: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>;
  readonly interp: { velocity(out: Vec2): void };
}

/** The animation clock of one frame, in fractional sim ticks (the timeline of the synced ActionView/DashView). */
export interface AnimTicks {
  /** The own (predicted) hero: the latest server tick plus the time since it, i.e. "now" on the server. */
  own: number;
  /** Every other unit: the interpolation render time, the same instant their position is drawn at. */
  remote: number;
}

/**
 * Converts the frame's interpolation render time (tick-time ms, `StateMirror.renderTime(renderNow, delay)`)
 * into the animation clocks. Remote units render `delayMs` in the past, so their clips do too; the own hero
 * is drawn at its predicted present, so its clock is `delayMs` later. Before the mirror is calibrated the
 * latest patch tick stands in for "now".
 */
export function animTicks(renderAtMs: number, delayMs: number, calibrated: boolean, latestTick: number, out: AnimTicks): AnimTicks {
  if (calibrated) {
    out.remote = renderAtMs / TICK_MS;
    out.own = (renderAtMs + delayMs) / TICK_MS;
  } else {
    out.own = latestTick;
    out.remote = latestTick - delayMs / TICK_MS;
  }
  return out;
}

interface MutableAction {
  kind: 'attack' | 'cast';
  slot: CastableSlot | undefined;
  style: AttackStyle | undefined;
  seq: number;
  startTick: number;
  hitTick: number;
}

interface MutableInput {
  nowTick: number;
  speed: number;
  moveSpeed: number;
  dead: boolean;
  deadSinceTick: number | undefined;
  action: MutableAction | null;
  dash: { startTick: number; durationTicks: number } | null;
  hurt: boolean;
}

/** Per-unit memory across frames (reused objects: no allocation per frame once a unit is known). */
interface UnitState {
  readonly input: MutableInput;
  readonly actionBuf: MutableAction;
  readonly dashBuf: { startTick: number; durationTicks: number };
  /** `startTick` of the DashView whose duration is in `dashBuf`, or NaN. */
  dashKey: number;
  lastHp: number | undefined;
  /** Seen at least one frame (so a death seen now happened now, not before the client knew the unit). */
  seen: boolean;
  lastX: number;
  lastY: number;
  speed: number;
  /** Own hero: consecutive frames whose pose delta was at or below the standing speed. */
  standingFrames: number;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/**
 * Builds each skinned unit's `AnimInput` from the mirror, once per frame (rendering-animation.md, runtime
 * wiring). The client-side parts it remembers per unit:
 * - **speed:** the own hero's from its predicted pose delta per frame (smoothed while moving; two consecutive standing frames drop it to the raw speed at once; teleports ignored),
 *   every other unit's from `InterpolationBuffer.velocity()`;
 * - **deadSinceTick:** the clock when `dead` first appears; a unit already dead on its first frame (late
 *   join, reconnect) died `LATE_DEATH_TICKS` ago, so its death clip holds its last frame;
 * - **dash:** `durationTicks = |pose when the DashView first appears → (toX, toY)| / speed × TICK_RATE`,
 *   kept for that dash (`startTick`); `startTick` is the dash's first moving tick;
 * - **hurt:** the hp dropped since the unit's previous frame.
 * The returned object is reused for the unit: read it before the next `build` of the same unit.
 */
export class AnimInputs {
  private readonly units = new Map<string, UnitState>();
  private readonly v: Vec2 = { x: 0, y: 0 };

  /**
   * `x`, `y`: where the unit is drawn this frame; `own`: it is the predicted own hero; `dt`: frame seconds;
   * `events`: this frame's pose events for the unit (`PoseEventTracker.observe`, shared with the facing snap).
   */
  build(u: AnimUnit, nowTick: number, x: number, y: number, own: boolean, dt: number, events: PoseEvents): AnimInput {
    const s = this.stateOf(u.id);
    const c = u.components;
    const input = s.input;
    input.nowTick = nowTick;
    input.moveSpeed = num(c.unitStats?.moveSpeed) ?? 0;

    // Speed.
    if (own) {
      if (s.seen && dt > 0) {
        const step = Math.hypot(x - s.lastX, y - s.lastY);
        if (step <= TELEPORT_DISTANCE) {
          const raw = step / dt;
          // Smooth the ramp up and a slowdown. After STAND_FRAMES frames in a row at the standing speed she stands at once
          // (the controller dead-blends the stop, so a smoothed tail would only keep the run clip playing after she has
          // stopped); one stalled frame (prediction jitter at the start of a walk) stays smoothed, so she never flickers to idle.
          s.standingFrames = raw <= STANDING_SPEED ? s.standingFrames + 1 : 0;
          s.speed = s.standingFrames >= STAND_FRAMES ? raw : s.speed + (raw - s.speed) * (1 - Math.exp(-dt / OWN_SPEED_SMOOTH_SECONDS));
        }
      }
      input.speed = s.speed;
    } else {
      u.interp.velocity(this.v);
      input.speed = Math.hypot(this.v.x, this.v.y);
    }

    // Death.
    const dead = c.dead !== undefined;
    if (dead && !input.dead) input.deadSinceTick = s.seen ? nowTick : nowTick - LATE_DEATH_TICKS;
    else if (!dead) input.deadSinceTick = undefined;
    input.dead = dead;

    // Hit.
    const hp = num(c.health?.hp);
    input.hurt = s.seen && hp !== undefined && s.lastHp !== undefined && hp < s.lastHp;
    s.lastHp = hp;

    // Action (the synced ActionView).
    const view = c.actionView;
    const kind = num(view?.action);
    if (view && (kind === ACTION_ATTACK || kind === ACTION_CAST)) {
      const a = s.actionBuf;
      a.kind = kind === ACTION_ATTACK ? 'attack' : 'cast';
      const slot = kind === ACTION_CAST ? CASTABLE_SLOTS[num(view.slot) ?? 0] : undefined;
      a.slot = slot !== undefined && slot !== 'P' ? slot : undefined; // CASTABLE_SLOTS never holds P
      a.style = kind === ACTION_ATTACK ? ATTACK_STYLES[num(view.style) ?? 0] : undefined; // an unknown index falls back to the plain attack
      a.seq = num(view.seq) ?? 0;
      a.startTick = num(view.startTick) ?? 0;
      a.hitTick = num(view.hitTick) ?? a.startTick;
      input.action = a;
    } else input.action = null;

    // Dash (the synced DashView).
    const dash = c.dashView;
    const toX = num(dash?.toX);
    const toY = num(dash?.toY);
    const speed = num(dash?.speed);
    const startTick = num(dash?.startTick);
    if (toX !== undefined && toY !== undefined && speed !== undefined && startTick !== undefined) {
      // `dashKey` too: a unit whose skinned body attached mid-dash was not observed by this builder at the start.
      if (events.dashStarted || s.dashKey !== startTick) {
        s.dashKey = startTick;
        s.dashBuf.startTick = startTick;
        // Elapsed ticks since the dash started (a late-seen DashView: the pose is already part-way) plus the
        // remainder, so the clip still spans the whole dash.
        s.dashBuf.durationTicks = speed > 0 ? Math.max(0, nowTick - startTick) + (Math.hypot(toX - x, toY - y) / speed) * TICK_RATE : 0;
      }
      input.dash = s.dashBuf;
    } else {
      s.dashKey = Number.NaN;
      input.dash = null;
    }

    s.lastX = x;
    s.lastY = y;
    s.seen = true;
    return input;
  }

  forget(id: string): void {
    this.units.delete(id);
  }

  private stateOf(id: string): UnitState {
    let s = this.units.get(id);
    if (!s) {
      s = {
        input: { nowTick: 0, speed: 0, moveSpeed: 0, dead: false, deadSinceTick: undefined, action: null, dash: null, hurt: false },
        actionBuf: { kind: 'attack', slot: undefined, style: undefined, seq: 0, startTick: 0, hitTick: 0 },
        dashBuf: { startTick: 0, durationTicks: 0 },
        dashKey: Number.NaN,
        lastHp: undefined,
        seen: false,
        lastX: 0,
        lastY: 0,
        speed: 0,
        standingFrames: 0,
      };
      this.units.set(id, s);
    }
    return s;
  }
}
