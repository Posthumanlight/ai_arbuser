import { ARENA_MAP, DT, type ArenaMapDef, TICK_RATE, canFollow, countTargets, type DashViewData, type EntityId, type MoveInputLike, type MovementEnv, type NavGrid, type TargetQuery, type TeamId, type Vec2, type ZoneId } from '@arena/shared';
import { createClientEnv } from './clientEnv';
import { createMirrorTargetEnv } from './mirrorTargetEnv';
import { SimReconciler, type InputHandle } from '@colyseus/sdk';
import { MoveInputSender } from './MoveInputSender';
import { copyHeroControl, createHeroControl, createPredictedHero, HeroStepper, type HeroControl, type PredictedHero } from './predictHero';
import { readDashView, readOrdersDroppedAt, resetDashTrack } from './predictDash';
import type { MirrorEntity, StateMirror } from './StateMirror';

/** One fixed sim step; given to SimReconciler explicitly (the handle advertises no patchRate). */
export const STEP_MS = 1000 / TICK_RATE;
/** Correction blend: ~63 % of a misprediction is gone per this many ms (networking.md: ~100 ms). */
export const PREDICTION_SMOOTH_MS = 50;
/** Corrections larger than this are a teleport and snap (well above speed × round trip, review focus 4). */
export const PREDICTION_SNAP_DISTANCE = 3;
/** After a frame hitch, at most this many steps are sent at once; the rest is dropped (like the SDK's Predict). */
const MAX_STEPS_PER_FRAME = 5;
/**
 * An input edge may pull the next step forward to "now" at most this often. A pulled step is borrowed
 * from the next interval (the step accumulator goes negative), so the long-run send rate stays exactly
 * one per step (20/s) and the server, consuming one per tick, never has to collapse a backlog.
 */
const MIN_EARLY_SEND_INTERVAL_MS = 100;
/** Per-seq control snapshots kept for reconciliation (6.4 s of inputs; in-flight inputs are far fewer). */
const CONTROL_RING = 128;

/** The slice of the Colyseus Room the prediction needs. */
export interface PredictionRoom {
  readonly sessionId: string;
  /** Server clock (`room.clock`); resolves the SDK step context's reckon time. */
  readonly clock?: { serverNow(): number };
  input(): InputHandle<MoveInputLike>;
}

interface HeroWorld {
  hero: PredictedHero;
}
interface Pose extends Record<string, number> {
  x: number;
  y: number;
}

/**
 * Own-hero client prediction over the Colyseus input channel, using the SDK's SimReconciler
 * (`@colyseus/sdk` 0.18): every fixed step the pacer sends exactly one MoveInput frame, and the
 * reconciler, observing the handle's `onSend`, steps the predicted hero with the shared movement
 * kernel at once. When a patch acks input N, it adopts the server position (the mirror), restores the
 * hero's input-derived control state as it was after N, replays the unacked frames, and blends the
 * difference out over PREDICTION_SMOOTH_MS (no pop).
 *
 * Frame order (SDK contract): reconcile (`tick`) → send the due steps → read `ownPose()`. A fresh
 * input edge (stick pressed/released, a click) is sent before the tick instead, so its motion shows on
 * the very next rendered frame rather than up to one step later.
 */
export class Prediction {
  readonly sender: MoveInputSender;
  private readonly input: InputHandle<MoveInputLike>;
  private readonly stepper: HeroStepper;
  private recon: SimReconciler<MoveInputLike, Pose, HeroWorld> | null = null;
  private world: HeroWorld = { hero: createPredictedHero() };
  private ownId: string | null = null;
  private readonly ring: HeroControl[] = Array.from({ length: CONTROL_RING }, createHeroControl);
  private readonly ringSeq = new Int32Array(CONTROL_RING).fill(-1);
  private readonly pose: Pose = { x: 0, y: 0 };
  private readonly out: Vec2 = { x: 0, y: 0 };
  private readonly dash: DashViewData = { toX: 0, toY: 0, speed: 0, startTick: 0 };
  private acc = 0;
  private lastFrame = -1;
  private lastEarlyAt = -Infinity;
  /**
   * Mirror of the reconciler's render accumulator (RollbackController.renderAcc in @colyseus/sdk
   * 0.18.10, rollback.mjs): + frame time per `tick`, − one step per stepped send (clamped at 0,
   * wrapped below one step), 0 on an input-epoch reset. Used only to pick the frame order on edges.
   */
  private renderAcc = 0;
  private lastTickAt = -1;
  private epoch = 0;

  constructor(
    private readonly room: PredictionRoom,
    private readonly mirror: StateMirror,
    env: MovementEnv,
    nav: NavGrid,
    /** The map the room plays on (the match map, or the sandbox arena). */
    map: ArenaMapDef = ARENA_MAP,
  ) {
    this.input = room.input();
    this.sender = new MoveInputSender(this.input);
    const targets = createMirrorTargetEnv(mirror, map);
    const seeker: { self: EntityId | null; team: TeamId; zone: ZoneId } = { self: null, team: 'team1', zone: 'arena' };
    const circle = { kind: 'circle' as const, x: 0, y: 0, r: 0 };
    const query: TargetQuery = { seeker, filter: { team: 'enemy' }, shape: circle };
    const enemyInRange = (h: PredictedHero): boolean => {
      const own = this.ownEntity();
      seeker.self = h.self as EntityId;
      seeker.team = ((own?.components.team as { team?: TeamId } | undefined)?.team ?? 'team1') as TeamId;
      seeker.zone = h.zone;
      circle.x = h.x;
      circle.y = h.y;
      circle.r = h.attackRange + h.radius;
      return countTargets(targets, query) > 0;
    };
    const follower: { self: EntityId | null; team: TeamId; zone: ZoneId } = { self: null, team: 'team1', zone: 'arena' };
    this.stepper = new HeroStepper(env, nav, 0, (id, out) => {
      const e = this.mirror.entities.get(String(id));
      const p = e?.components.position as { x?: number; y?: number } | undefined;
      if (!e || !p || typeof p.x !== 'number' || typeof p.y !== 'number') return false;
      // The chase ends on the server's rule (canFollow: dead, untargetable or out of the zone), so both stop together.
      const own = this.ownEntity();
      if (own) {
        follower.self = own.eid as EntityId;
        follower.team = ((own.components.team as { team?: TeamId } | undefined)?.team ?? 'team1') as TeamId;
        follower.zone = ((own.components.zone as { zone?: ZoneId } | undefined)?.zone ?? 'arena') as ZoneId;
        if (!canFollow(targets, follower, id as EntityId)) return false;
      }
      out.x = p.x;
      out.y = p.y;
      out.r = (e.components.collider as { radius?: number } | undefined)?.radius ?? 0;
      return true;
    }, enemyInRange, createClientEnv(mirror, map, { solidSelf: true }));
  }

  /** Call once per render frame with the rAF timestamp (ms). */
  frame(nowMs: number): void {
    const own = this.ownEntity();
    if (!own) {
      this.stop();
      return;
    }
    if (!this.recon || own.id !== this.ownId) this.start(own);
    const recon = this.recon!;
    const dt = this.lastFrame < 0 ? 0 : Math.max(0, nowMs - this.lastFrame);
    this.lastFrame = nowMs;
    this.acc += dt;
    let due = Math.max(0, Math.floor(this.acc / STEP_MS)); // acc < 0 while a pulled step is repaid
    if (due > MAX_STEPS_PER_FRAME) {
      due = MAX_STEPS_PER_FRAME;
      this.acc = 0;
    } else this.acc -= due * STEP_MS;
    const edge = this.sender.hasEdge;
    if (edge && due === 0 && this.acc >= 0 && nowMs - this.lastEarlyAt >= MIN_EARLY_SEND_INTERVAL_MS) {
      // Pull the next step forward to now, borrowed from the next interval: no extra sends overall.
      due = 1;
      this.acc -= STEP_MS;
      this.lastEarlyAt = nowMs;
    }
    // SDK frame order is tick → send → read. But a step sent after the tick renders at alpha
    // (render accumulator − one step), which is 0 right on a step boundary: the new step would only
    // show next frame. On an input edge, while the render accumulator is below one step, sending first
    // instead renders this frame's time into the new step at once. (At or above one step, tick-first
    // already does, and sending first would trip the SDK's read-before-pump check.)
    if (edge && due > 0 && this.renderAcc < STEP_MS) {
      this.sendSteps(due);
      this.tick(recon, nowMs);
      return;
    }
    this.tick(recon, nowMs);
    this.sendSteps(due);
  }

  private tick(recon: SimReconciler<MoveInputLike, Pose, HeroWorld>, nowMs: number): void {
    if (this.lastTickAt >= 0 && nowMs > this.lastTickAt) this.renderAcc += nowMs - this.lastTickAt;
    this.lastTickAt = nowMs;
    if (this.input.epoch !== this.epoch) {
      this.epoch = this.input.epoch;
      this.renderAcc = 0;
    }
    recon.tick(nowMs);
  }

  private sendSteps(n: number): void {
    for (let i = 0; i < n; i++) {
      if (this.sender.sendStep() === 0) continue;
      this.renderAcc -= STEP_MS;
      if (this.renderAcc < 0) this.renderAcc = 0;
      else if (this.renderAcc >= STEP_MS) this.renderAcc %= STEP_MS;
    }
  }

  /** Rendered own-hero position (interpolated between predicted steps, corrections blended); reused object. */
  ownPose(): Vec2 | null {
    if (!this.recon) return null;
    const p = this.recon.pose();
    this.out.x = p.x;
    this.out.y = p.y;
    return this.out;
  }

  /** Facing of the predicted hero (travel direction of its last move). */
  ownFacing(): number {
    return this.world.hero.facing;
  }

  /** Mirror id of the predicted unit, null until the own unit exists. */
  ownEntityId(): string | null {
    return this.recon ? this.ownId : null;
  }

  dispose(): void {
    this.stop();
    this.sender.dispose();
  }

  private start(own: MirrorEntity): void {
    this.stop();
    this.ownId = own.id;
    const hero = createPredictedHero();
    this.world = { hero };
    this.readTruth(own, hero);
    this.ringSeq.fill(-1);
    this.acc = 0;
    this.lastFrame = -1;
    this.renderAcc = 0;
    this.lastTickAt = -1;
    this.epoch = this.input.epoch;
    this.recon = new SimReconciler<MoveInputLike, Pose, HeroWorld>({
      input: this.input,
      clock: this.room.clock,
      world: this.world,
      stepMs: STEP_MS,
      stepSeconds: DT,
      smoothMs: PREDICTION_SMOOTH_MS,
      snap: PREDICTION_SNAP_DISTANCE,
      step: (ctx, w, frame) => {
        // Input seq → server tick: the latest patch's tick processed the acked seq, one frame per tick since.
        const serverTick = ctx.tick + this.mirror.tick - this.input.lastProcessed;
        this.stepper.step(w.hero, frame, ctx.dt, ctx, readDashView(this.ownEntity()?.components, this.dash), serverTick, readOrdersDroppedAt(this.ownEntity()?.components));
        const slot = ctx.tick % CONTROL_RING;
        copyHeroControl(w.hero, this.ring[slot]!);
        this.ringSeq[slot] = ctx.tick;
      },
      adopt: (w) => {
        const e = this.ownEntity();
        if (e) this.readTruth(e, w.hero);
        // The server's input-derived state after the acked frame = ours after that seq.
        const acked = this.input.lastProcessed;
        const slot = acked % CONTROL_RING;
        if (this.ringSeq[slot] === acked) copyHeroControl(this.ring[slot]!, w.hero);
      },
      pose: (w) => {
        this.pose.x = w.hero.x;
        this.pose.y = w.hero.y;
        return this.pose;
      },
    });
  }

  private stop(): void {
    this.recon?.dispose();
    this.recon = null;
    this.ownId = null;
  }

  /** Server truth from the mirror: position, facing and the unit's static facts. */
  private readTruth(e: MirrorEntity, h: PredictedHero): void {
    const c = e.components;
    const p = c.position as { x?: number; y?: number } | undefined;
    if (p && typeof p.x === 'number' && typeof p.y === 'number') {
      h.x = p.x;
      h.y = p.y;
    }
    const angle = (c.facing as { angle?: number } | undefined)?.angle;
    if (typeof angle === 'number') h.facing = angle;
    h.self = e.eid;
    h.zone = ((c.zone as { zone?: string } | undefined)?.zone as ZoneId | undefined) ?? h.zone;
    h.radius = (c.collider as { radius?: number } | undefined)?.radius ?? h.radius;
    // Speed is the server's computed moveSpeed (haste, slow, level); none synced yet → no local movement.
    h.speed = (c.unitStats as { moveSpeed?: number } | undefined)?.moveSpeed ?? 0;
    h.attackRange = (c.unitStats as { attackRange?: number } | undefined)?.attackRange ?? 0;
    h.dead = c.dead !== undefined;
    resetDashTrack(h); // the truth is from the latest patch: a dash still in its dashView is re-run by the replay
    this.stepper.setMaxNeighbourSpeed(this.maxMirroredSpeed());
  }

  /** Fastest synced moveSpeed among mirrored units (linear scan, no allocation). */
  private maxMirroredSpeed(): number {
    let max = 0;
    for (const e of this.mirror.entities.values()) {
      const s = (e.components.unitStats as { moveSpeed?: number } | undefined)?.moveSpeed;
      if (typeof s === 'number' && s > max) max = s;
    }
    return max;
  }

  private ownEntity(): MirrorEntity | undefined {
    if (this.ownId !== null) {
      const e = this.mirror.entities.get(this.ownId);
      if (e) return e;
    }
    return this.mirror.ownEntity(this.room.sessionId);
  }
}
