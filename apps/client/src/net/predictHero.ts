import {
  AVOIDANCE_TUNING,
  avoidance,
  avoidReach,
  createHeading,
  createNeighbourBuf,
  createStepResult,
  integrateStep,
  moveDirection,
  moveTarget,
  planPath,
  readMoveFrame,
  steerToPoint,
  type MoveFrameTrack,
  type MoveInputLike,
  type MovementEnv,
  type NavGrid,
  type ProgressTrack,
  type Vec2,
  type ZoneId,
} from '@arena/shared';

/** Same capacity as the server's SteeringSystem neighbour buffer. */
const NEIGHBOUR_CAPACITY = 64;
const NO_POINTS: readonly Vec2[] = [];

export type HeroGoal = 'none' | 'dir' | 'point';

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
}

/** The predicted own hero (the SimReconciler world): pose + control + the unit's static facts. */
export interface PredictedHero extends HeroControl {
  x: number;
  y: number;
  facing: number;
  /** Server entity id (neighbour queries exclude it), zone, body radius and move speed. */
  self: number;
  zone: ZoneId;
  radius: number;
  speed: number;
}

export function createHeroControl(): HeroControl {
  return { stickHeld: false, lastClickSeq: 0, lastDist: Infinity, stuckTicks: 0, goal: 'none', dirX: 0, dirY: 0, goalX: 0, goalY: 0, path: NO_POINTS, pathIndex: 0 };
}

export function createPredictedHero(): PredictedHero {
  return { ...createHeroControl(), x: 0, y: 0, facing: 0, self: -1, zone: 'arena', radius: 0, speed: 0 };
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
}

/** The part of the SDK's StepContext the step needs: freeze a value on the live step, replay it verbatim. */
export interface StepMemo {
  memo<T>(compute: () => T): T | undefined;
}

/**
 * One server tick of the own hero for one MoveInput frame — the same rules and the same shared kernel
 * as the server (InputAdapter → IntentIngest → Path/Steering/Integrate systems):
 * frame → command (`readMoveFrame`), goal update, then point/dir steering, TTC avoidance against the
 * mirrored neighbours and MOBA-style resolution (slide or stay). Not modelled (the server corrects
 * them through reconciliation): occupancy-aware path costs, crowd replans, the path budget.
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

  constructor(
    private readonly env: MovementEnv,
    private readonly nav: NavGrid,
    /** Fastest unit speed in the game: bounds how fast a neighbour can close in (avoidance reach). */
    private readonly maxNeighbourSpeed: number,
  ) {}

  step(h: PredictedHero, frame: MoveInputLike, dt: number, ctx: StepMemo): void {
    this.applyFrame(h, frame, ctx);
    let dx = 0;
    let dy = 0;
    let speed = 0;
    if (h.goal === 'dir') {
      dx = h.dirX;
      dy = h.dirY;
      speed = h.speed;
    } else if (h.goal === 'point') {
      const v = steerToPoint(h.path, h.pathIndex, h.x, h.y, h.goalX, h.goalY, h.speed, dt, h, this.heading);
      h.pathIndex = this.heading.index;
      if (v < 0) h.goal = 'none';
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

  /** The server's intent ingest for one frame. */
  private applyFrame(h: PredictedHero, frame: MoveInputLike, ctx: StepMemo): void {
    const action = readMoveFrame(frame, h);
    if (action === 'none') return;
    h.lastDist = Infinity;
    h.stuckTicks = 0;
    if (action === 'moveTo' && !moveTarget(frame.tx, frame.ty, h.radius, this.env.zoneShape(h.zone), this.goal)) return; // ignored, as on the server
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
