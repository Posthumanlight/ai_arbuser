import type { EntityId } from '../../../ecs';
import type { System } from '../../context';
import { Collider, Motion, PathState, Position, Zone } from '../../components/core';
import { planPath } from '../kernel/goals';
import { hasLineOfSight } from '../lineOfSight';
import type { NavGrid } from '../navGrid';
import { OCC_CONGESTION_THRESHOLD, type OccupancyGrid } from '../occupancy';
import { isPhasing } from '../../status/ccFlags';
import { ForcedMotion } from '../forcedMotion';

/** Max A* requests per tick (movement.md: path budget). Engine tuning, not game balance. */
export const PATH_BUDGET_PER_TICK = 8;
/** A unit re-checks its next segment for crowds once every this many ticks (staggered by entity id). */
export const CONGESTION_CHECK_INTERVAL = 5;
/** A unit is re-queued for a crowd-driven replan at most once per this many ticks (stops thrash in blocked corridors). */
export const PATH_REPLAN_COOLDOWN = 20;

/** A follow goal is re-planned once it drifts this far from where the path was planned (checked on the interval below). */
export const FOLLOW_REPLAN_DISTANCE = 1;
export const FOLLOW_REPLAN_INTERVAL = 10;

/** Resolves pending path requests, oldest first, within the per-tick budget. */
export function createPathSystem(): System {
  const pending: EntityId[] = [];
  // Closures are created once and bound to the unit being planned through these fields, so the
  // A* hot loop never allocates (principles.md).
  let occ: OccupancyGrid | null = null;
  let self = 0;
  let goalX = -1;
  let goalY = -1;
  let startX = -1;
  let startY = -1;
  let exemptReach = 0;
  // A phasing planner walks through units, so crowds neither cost nor congest its route.
  let phasing = false;
  const cost = (cx: number, cy: number): number => (phasing ? 0 : occ!.cost(cx, cy, self));
  // Cells around the destination and around the unit itself are exempt. A crowded goal must not block
  // the plan (the unit ends its move next to whoever occupies it, see hasArrived), and a unit standing
  // against an idle neighbour sits inside that neighbour's footprint: counting it would make every
  // shortcut fail and trigger replans forever.
  const congested = (cx: number, cy: number): boolean =>
    !phasing &&
    (Math.abs(cx - goalX) > exemptReach || Math.abs(cy - goalY) > exemptReach) &&
    (Math.abs(cx - startX) > exemptReach || Math.abs(cy - startY) > exemptReach) &&
    occ!.cost(cx, cy, self) >= OCC_CONGESTION_THRESHOLD;
  const setExempt = (nav: NavGrid, px: number, py: number, gx: number, gy: number): void => {
    startX = nav.cellX(px);
    startY = nav.cellY(py);
    goalX = nav.cellX(gx);
    goalY = nav.cellY(gy);
    exemptReach = Math.ceil((2 * nav.clearance) / nav.cellSize) + 1;
  };
  const planOpts = { cost, congested };
  return {
    name: 'PathSystem',
    phase: 'movement',
    run(world, ctx) {
      pending.length = 0;
      const nav = ctx.services.nav;
      occ = ctx.services.occupancy;
      const anyForced = world.query(ForcedMotion).entities.length > 0;
      for (const e of world.query(PathState, Motion, Position).entities) {
        const path = world.getOrThrow(e, PathState);
        if (!path.pending && (ctx.tick + e) % FOLLOW_REPLAN_INTERVAL === 0) {
          const g = world.getOrThrow(e, Motion).goal;
          if (g?.kind === 'follow' && Math.hypot(g.x - path.planX, g.y - path.planY) > FOLLOW_REPLAN_DISTANCE) {
            path.pending = true;
            path.requestedAt = ctx.tick;
          }
        }
        if (
          !path.pending &&
          path.points.length > 0 &&
          (ctx.tick + e) % CONGESTION_CHECK_INTERVAL === 0 &&
          ctx.tick - path.lastReplanTick >= PATH_REPLAN_COOLDOWN
        ) {
          // Replan when a crowd formed on the segment being walked (walls are not a trigger).
          const goal = world.getOrThrow(e, Motion).goal;
          if (goal?.kind === 'point' || goal?.kind === 'follow') {
            const p = world.getOrThrow(e, Position);
            const target = path.points[Math.min(path.index, path.points.length - 1)]!;
            self = e;
            phasing = isPhasing(world, e);
            setExempt(nav, p.x, p.y, goal.x, goal.y);
            if (hasLineOfSight(nav, p, target, 0) && !hasLineOfSight(nav, p, target, 0, congested)) {
              path.pending = true;
              path.requestedAt = ctx.tick;
              path.lastReplanTick = ctx.tick;
            }
          }
        }
        // A unit in forced motion keeps its request until the motion ends (it is planned from where it lands).
        if (path.pending && !(anyForced && world.has(e, ForcedMotion))) pending.push(e);
      }
      if (pending.length === 0) return;
      pending.sort((a, b) => world.getOrThrow(a, PathState).requestedAt - world.getOrThrow(b, PathState).requestedAt || a - b);

      const n = Math.min(PATH_BUDGET_PER_TICK, pending.length);
      for (let i = 0; i < n; i++) {
        const e = pending[i]!;
        const motion = world.getOrThrow(e, Motion);
        const path = world.getOrThrow(e, PathState);
        path.pending = false;
        const goal = motion.goal;
        if (goal?.kind !== 'point' && goal?.kind !== 'follow') continue;
        const radius = world.get(e, Collider)?.radius ?? 0;
        // The nav grid is already built for the unit radius (map.navClearance), so no extra clearance.
        self = e;
        phasing = isPhasing(world, e);
        const from = world.getOrThrow(e, Position);
        setExempt(nav, from.x, from.y, goal.x, goal.y);
        path.planX = goal.x;
        path.planY = goal.y;
        const pts = planPath(nav, from, goal, radius, ctx.services.zones.get(world.getOrThrow(e, Zone).zone), planOpts);
        if (!pts) {
          // An unreachable point goal is dropped; a follow goal keeps steering straight at its target.
          if (goal.kind === 'point') motion.goal = null;
          else path.points = [];
          continue;
        }
        path.points = pts;
        path.index = 0;
      }
    },
  };
}
