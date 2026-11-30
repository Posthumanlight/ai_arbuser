import type { EntityId, World } from '../../ecs';
import { Collider, Motion, PathState, Position, Zone } from '../components/core';
import type { SimContext } from '../context';
import { moveTarget } from '../movement/kernel/goals';
import type { Vec2 } from '../../math/vec2';

const scratch: Vec2 = { x: 0, y: 0 };

/**
 * Point goal toward (x, y), clamped so the unit's body fits the zone; requests a path. Shared by the
 * `moveTo` intent and attack-move. Returns false (goal unchanged) when the point is unusable.
 */
export function issueMoveTo(world: World, ctx: SimContext, e: EntityId, x: number, y: number): boolean {
  const motion = world.get(e, Motion);
  const path = world.get(e, PathState);
  if (!motion || !path) return false;
  const shape = ctx.services.zones.get(world.getOrThrow(e, Zone).zone);
  if (!moveTarget(x, y, shape ? world.getOrThrow(e, Collider).radius : 0, shape, scratch)) return false;
  motion.lastDist = Infinity;
  motion.stuckTicks = 0;
  motion.goal = { kind: 'point', x: scratch.x, y: scratch.y };
  path.points = [];
  path.index = 0;
  path.pending = true;
  path.requestedAt = ctx.tick;
  return true;
}

/** Follow goal on a moving unit (`range` = stand-off from its surface when no engagement slot is free). */
export function issueFollow(world: World, ctx: SimContext, e: EntityId, target: EntityId, range: number): boolean {
  const motion = world.get(e, Motion);
  const path = world.get(e, PathState);
  const tp = Number.isFinite(range) ? world.get(target, Position) : undefined;
  if (!motion || !path || !tp) return false;
  motion.lastDist = Infinity;
  motion.stuckTicks = 0;
  motion.goal = { kind: 'follow', target, range, x: tp.x, y: tp.y, hold: false };
  path.points = [];
  path.index = 0;
  path.pending = true;
  path.requestedAt = ctx.tick;
  path.planX = tp.x;
  path.planY = tp.y;
  return true;
}

/** Stops in place (no goal, no velocity, no pending path). */
export function stopMoving(world: World, e: EntityId): void {
  const motion = world.get(e, Motion);
  const path = world.get(e, PathState);
  if (motion) {
    motion.goal = null;
    motion.vx = 0;
    motion.vy = 0;
  }
  if (path) {
    path.pending = false;
    path.points = [];
  }
}
