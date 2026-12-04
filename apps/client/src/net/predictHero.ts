import {
  AVOIDANCE_TUNING,
  avoidance,
  avoidReach,
  createHeading,
  createNeighbourBuf,
  createStepResult,
  freeSpot,
  integrateStep,
  moveDirection,
  moveTarget,
  planPath,
  readMoveFrame,
  steerToPoint,
  type DashViewData,
  type MoveFrameTrack,
  type MoveInputLike,
  type MovementEnv,
  type NavGrid,
  type ProgressTrack,
  type Vec2,
  type ZoneId,
} from '@arena/shared';
import { predictDashTick, type DashTrack } from './predictDash';

/** Same capacity as the server's SteeringSystem neighbour buffer. */
const NEIGHBOUR_CAPACITY = 64;
const NO_POINTS: readonly Vec2[] = [];

export type HeroGoal = 'none' | 'dir' | 'point' | 'attack';

/**
 * Input-derived movement state of the predicted hero: what the server keeps in its InputAdapter,
 * `Motion` (goal, progress) and `PathState`. Snapshotted per input seq so a reconcile can restore it.
 */
export interface HeroControl extends MoveFrameTrack, ProgressTrack {
  goal: HeroGoal;
  dirX: number;
  dirY: number;
  goalX: number;
  goalY: number;
  /** Planned waypoints (immutable once planned; a new click plans a new array). */
  path: readonly Vec2[];
  pathIndex: number;
  /** `attack` goal: the focused unit (followed at its live mirrored position, like the server). */
  attackTarget: number;
  /** The point goal is an attack-move: hold while an enemy is within attack range (the server stops to fight). */
  attackMoving: boolean;
  /** Server tick of the frame that set the current goal (a goal-changing order); tells orders before a dash from ones after it. */
  orderTick: number;
  /** The latest synced `orderView.droppedAt` this hero has applied (input-derived, so it is snapshotted per seq). */
  droppedSeen: number;
}

/** The predicted own hero (the SimReconciler world): pose + control + dash tracking + the unit's static facts. */
export interface PredictedHero extends HeroControl, DashTrack {
  x: number;
  y: number;
  facing: number;
  /** Server entity id (neighbour queries exclude it), zone, body radius and move speed. */
  self: number;
  zone: ZoneId;
  radius: number;
  speed: number;
  /** Synced attack range (attack commands stop when the target is this close, surface to surface). */
  attackRange: number;
  /** The server says this hero is dead: frames are read (to stay in step) but nothing moves. */
  dead: boolean;
}

export function createHeroControl(): HeroControl {
  return { stickHeld: false, lastClickSeq: 0, lastDist: Infinity, stuckTicks: 0, goal: 'none', dirX: 0, dirY: 0, goalX: 0, goalY: 0, path: NO_POINTS, pathIndex: 0, attackTarget: -1, attackMoving: false, orderTick: -1, droppedSeen: 0 };
}

export function createPredictedHero(): PredictedHero {
  return { ...createHeroControl(), x: 0, y: 0, facing: 0, self: -1, zone: 'arena', radius: 0, speed: 0, attackRange: 0, dead: false, dashStart: -1, dashDone: false };
}

export function copyHeroControl(from: HeroControl, to: HeroControl): void {
  to.stickHeld = from.stickHeld;
  to.lastClickSeq = from.lastClickSeq;
  to.lastDist = from.lastDist;
  to.stuckTicks = from.stuckTicks;
  to.goal = from.goal;
  to.dirX = from.dirX;
  to.dirY = from.dirY;
  to.goalX = from.goalX;
  to.goalY = from.goalY;
  to.path = from.path;
  to.pathIndex = from.pathIndex;
  to.attackTarget = from.attackTarget;
  to.attackMoving = from.attackMoving;
  to.orderTick = from.orderTick;
  to.droppedSeen = from.droppedSeen;
}

/** Where a mirrored unit is (latest server position) and its body radius; false when unknown. */
export type UnitLookup = (id: number, out: { x: number; y: number; r: number }) => boolean;

/** The part of the SDK's StepContext the step needs: freeze a value on the live step, replay it verbatim. */
export interface StepMemo {
  memo<T>(compute: () => T): T | undefined;
}

/**
 * One server tick of the own hero for one MoveInput frame — the same rules and the same shared kernel
 * as the server (InputAdapter → IntentIngest → Path/Steering/Integrate systems):
 * frame → command (`readMoveFrame`), goal update, then point/dir steering, TTC avoidance against the
 * mirrored neighbours and MOBA-style resolution (slide or stay). A synced dash (`dashView`) takes over
 * from steering for the ticks the server's ForcedMotionSystem moves the unit (predictDash); where it ends
 * inside units, the hero is placed past them along the dash with the server's `freeSpot` (mirrored units).
 * Not modelled (the server corrects them through reconciliation): occupancy-aware path costs, crowd replans,
 * the path budget, the free-spot check when a phasing status ends.
 */
export class HeroStepper {
  private readonly nb = createNeighbourBuf(NEIGHBOUR_CAPACITY);
  private readonly heading = createHeading();
  private readonly vel: Vec2 = { x: 0, y: 0 };
  private readonly goal: Vec2 = { x: 0, y: 0 };
  private readonly result = createStepResult();
  /** Bound once: plans for the hero currently being stepped (no closure per step). */
  private planning: PredictedHero | null = null;
  private readonly plan = (): readonly Vec2[] | null => this.planPath(this.planning!);
  private readonly target = { x: 0, y: 0, r: 0 };
  private readonly dashDir: Vec2 = { x: 0, y: 0 };

  constructor(
    private readonly env: MovementEnv,
    private readonly nav: NavGrid,
    /** Fastest unit speed right now: bounds how fast a neighbour can close in (avoidance reach). */
    private maxNeighbourSpeed: number,
    /** Mirrored unit positions, for predicting attack commands. */
    private readonly lookup: UnitLookup = () => false,
    /** Whether an active enemy is within the hero's attack range (attack-move holds to fight). */
    private readonly enemyInRange: (h: PredictedHero) => boolean = () => false,
    /** Env for the dash-end placement: sees the solid units around the hero although its synced flags say it phases. */
    private readonly placeEnv: MovementEnv = env,
  ) {}

  /** The fastest synced moveSpeed among mirrored units (the server uses its live max the same way). */
  setMaxNeighbourSpeed(v: number): void {
    this.maxNeighbourSpeed = v;
  }

  /**
   * One step. `dash` is the own hero's synced dash (null: none) and `serverTick` the server tick this
   * input frame is simulated in, which places the step relative to the dash's `startTick`.
   */
  step(h: PredictedHero, frame: MoveInputLike, dt: number, ctx: StepMemo, dash: DashViewData | null = null, serverTick = 0, ordersDroppedAt = 0): void {
    if (h.dead) {
      // The server drops a dead hero's commands and cleared its goal (DeathSystem): read frames to stay in
      // step (clickSeq), but keep no goal, so nothing resumes after respawn.
      readMoveFrame(frame, h);
      h.goal = 'none';
      h.attackTarget = -1;
      h.attackMoving = false;
      h.path = NO_POINTS;
      return;
    }
    this.applyOrderDrop(h, ordersDroppedAt, serverTick);
    this.applyFrame(h, frame, ctx, serverTick);
    // A dash suspends steering (the goal is kept) and moves the hero itself, as the server's ForcedMotionSystem.
    const d = predictDashTick(h, dash, serverTick, dt, this.env);
    if (d === 'hold' || d === 'dash') return;
    if (d === 'ended') {
      this.placeAfterDash(h);
      this.afterDash(h);
    }
    let dx = 0;
    let dy = 0;
    let speed = 0;
    if (h.goal === 'dir') {
      dx = h.dirX;
      dy = h.dirY;
      speed = h.speed;
    } else if (h.goal === 'attack') {
      // Follow the target's live position; hold still (keeping the focus) while in attack range.
      if (!this.lookup(h.attackTarget, this.target)) h.goal = 'none';
      else {
        const tx = this.target.x - h.x;
        const ty = this.target.y - h.y;
        const d = Math.hypot(tx, ty);
        const gap = d - (h.attackRange + h.radius + this.target.r);
        if (gap > 0 && d > 0) {
          dx = tx / d;
          dy = ty / d;
          speed = Math.min(h.speed, gap / dt);
        }
      }
    } else if (h.goal === 'point' && h.attackMoving && this.enemyInRange(h)) {
      // Attack-move engaged: the server stops to fight (and walks on once the target is gone).
    } else if (h.goal === 'point') {
      const v = steerToPoint(h.path, h.pathIndex, h.x, h.y, h.goalX, h.goalY, h.speed, dt, h, this.heading);
      h.pathIndex = this.heading.index;
      if (v < 0) {
        h.goal = 'none';
        h.attackMoving = false;
      }
      else {
        dx = this.heading.dx;
        dy = this.heading.dy;
        speed = v;
      }
    }
    if (speed <= 0) return;
    this.nb.count = 0;
    this.env.neighbours(h.x, h.y, avoidReach(h.radius, speed, this.maxNeighbourSpeed, AVOIDANCE_TUNING), h.zone, h.self, this.nb);
    avoidance(h.x, h.y, h.radius, dx, dy, speed, this.nb, this.vel, AVOIDANCE_TUNING);
    if (this.vel.x === 0 && this.vel.y === 0) return;
    integrateStep(this.env, h.self, h.zone, h.radius, h, this.vel.x, this.vel.y, dt, this.result);
    h.x = this.result.x;
    h.y = this.result.y;
    if (this.result.faced) h.facing = this.result.facing;
  }

  /** The server's dash-end placement (ForcedMotionSystem): off the units it ended on, along the dash (it faces the dash). */
  private placeAfterDash(h: PredictedHero): void {
    this.dashDir.x = Math.cos(h.facing);
    this.dashDir.y = Math.sin(h.facing);
    const spot = freeSpot(this.placeEnv, h, h.radius, h.zone, h.self, this.dashDir);
    h.x = spot.x;
    h.y = spot.y;
  }

  /** The server's endForcedMotion: progress tracking resets and a kept point goal is planned from where the dash ended. */
  private afterDash(h: PredictedHero): void {
    h.lastDist = Infinity;
    h.stuckTicks = 0;
    h.path = NO_POINTS;
    h.pathIndex = 0;
    if (h.goal !== 'point') return;
    const path = this.planPath(h);
    if (path === null) h.goal = 'none';
    else h.path = path;
  }

  /**
   * The server's `dropOrders` (synced as `orderView.droppedAt`, durable, so it needs no dash to be visible):
   * the orders of frames up to tick `droppedAt` were dropped, the frames after it keep theirs. Applied once per
   * new value, before the first frame stepped past that tick, and only to a goal whose order (`orderTick`) is
   * at or before it. `droppedSeen` is part of the restored control, so a replay re-runs it.
   */
  private applyOrderDrop(h: PredictedHero, droppedAt: number, serverTick: number): void {
    if (droppedAt <= h.droppedSeen || serverTick <= droppedAt) return;
    h.droppedSeen = droppedAt;
    if (h.orderTick > droppedAt) return; // an order given after the cast stands
    h.goal = 'none';
    h.attackTarget = -1;
    h.attackMoving = false;
    h.path = NO_POINTS;
    h.pathIndex = 0;
    h.lastDist = Infinity;
    h.stuckTicks = 0;
  }

  /** The server's intent ingest for one frame. */
  private applyFrame(h: PredictedHero, frame: MoveInputLike, ctx: StepMemo, serverTick: number): void {
    const action = readMoveFrame(frame, h);
    if (action === 'none') return;
    if (h.dead) {
      h.goal = 'none'; // the server drops a dead hero's commands
      return;
    }
    h.lastDist = Infinity;
    h.stuckTicks = 0;
    h.attackTarget = -1;
    h.attackMoving = action === 'attackMove';
    if (action === 'attackUnit') {
      // Walks straight at the focused unit (the server paths around pillars; reconciliation smooths the rest).
      h.path = NO_POINTS;
      h.pathIndex = 0;
      h.goal = 'attack';
      h.attackTarget = frame.target;
      h.orderTick = serverTick;
      return;
    }
    if ((action === 'moveTo' || action === 'attackMove') && !moveTarget(frame.tx, frame.ty, h.radius, this.env.zoneShape(h.zone), this.goal)) return; // ignored, as on the server
    h.orderTick = serverTick;
    h.path = NO_POINTS;
    h.pathIndex = 0;
    if (action === 'stop') {
      h.goal = 'none';
      return;
    }
    if (action === 'moveDir') {
      h.goal = moveDirection(frame.dx, frame.dy, this.goal) ? 'dir' : 'none';
      h.dirX = h.goal === 'dir' ? this.goal.x : 0;
      h.dirY = h.goal === 'dir' ? this.goal.y : 0;
      return;
    }
    h.goal = 'point';
    h.goalX = this.goal.x;
    h.goalY = this.goal.y;
    // Plan on the live step only (from where the hero was then, like the server); replays reuse it.
    this.planning = h;
    let path = ctx.memo(this.plan);
    if (path === undefined) path = this.plan(); // not memoized (e.g. restored control differs): plan now
    this.planning = null;
    if (path === null) h.goal = 'none'; // unreachable: the move is dropped, as on the server
    else h.path = path;
  }

  private planPath(h: PredictedHero): readonly Vec2[] | null {
    return planPath(this.nav, h, { x: h.goalX, y: h.goalY }, h.radius, this.env.zoneShape(h.zone));
  }
}
