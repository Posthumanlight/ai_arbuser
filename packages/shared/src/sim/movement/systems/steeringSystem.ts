import type { EntityId, World } from '../../../ecs';
import type { Vec2 } from '../../../math/vec2';
import type { System } from '../../context';
import { Collider, Motion, PathState, Position, Stats, Zone } from '../../components/core';
import { AVOIDANCE_TUNING } from '../../../data/movement';
import { getStat } from '../../stats/stats';
import {
  arriveSpeed,
  avoidance,
  avoidReach,
  createHeading,
  createNeighbourBuf,
  flowHeading,
  followHeading,
  hasArrived,
  steerToPoint,
  type MovementEnv,
} from '../kernel';
import { createWorldEnv } from '../kernel/worldEnv';

const NEIGHBOUR_CAPACITY = 64;
const NO_POINTS: readonly Vec2[] = [];

/**
 * Turns goals (path waypoints or joystick direction) into velocity, with local avoidance
 * (kernel). This system only does component access and calls the kernel.
 */
export function createSteeringSystem(): System {
  const nb = createNeighbourBuf(NEIGHBOUR_CAPACITY);
  const v: Vec2 = { x: 0, y: 0 };
  const heading = createHeading();
  const dir: Vec2 = { x: 0, y: 0 };
  let env: MovementEnv | null = null;
  let envWorld: World | null = null;
  // Fastest base move speed among all unit defs: bounds how fast a neighbour can close in.
  let maxSpeed = -1;

  /** Velocity along unit direction (dx, dy) at `speed`, bent sideways around units ahead. */
  const setVelocity = (
    world: World,
    self: EntityId,
    p: Vec2,
    m: { vx: number; vy: number },
    dx: number,
    dy: number,
    speed: number,
    e: MovementEnv,
  ): void => {
    const radius = world.get(self, Collider)?.radius ?? 0;
    const zone = world.get(self, Zone)?.zone;
    nb.count = 0;
    if (zone !== undefined) e.neighbours(p.x, p.y, avoidReach(radius, speed, maxSpeed, AVOIDANCE_TUNING), zone, self, nb);
    avoidance(p.x, p.y, radius, dx, dy, speed, nb, v, AVOIDANCE_TUNING);
    m.vx = v.x;
    m.vy = v.y;
  };

  return {
    name: 'SteeringSystem',
    phase: 'movement',
    run(world, ctx) {
      if (envWorld !== world || !env) {
        env = createWorldEnv(world, ctx.services);
        envWorld = world;
      }
      if (maxSpeed < 0) {
        maxSpeed = 0;
        for (const u of ctx.data.units()) maxSpeed = Math.max(maxSpeed, u.stats.moveSpeed ?? 0);
      }
      for (const e of world.query(Motion, Position, Stats).entities) {
        const m = world.getOrThrow(e, Motion);
        const goal = m.goal;
        if (!goal) {
          m.vx = 0;
          m.vy = 0;
          continue;
        }
        const speed = getStat(world.getOrThrow(e, Stats), 'moveSpeed');
        const p = world.getOrThrow(e, Position);
        if (goal.kind === 'flow') {
          const zone = world.get(e, Zone)?.zone;
          if (zone !== undefined && flowHeading(ctx.services.flow.field(zone), p.x, p.y, dir)) {
            setVelocity(world, e, p, m, dir.x, dir.y, speed, env);
          } else {
            m.vx = 0;
            m.vy = 0;
          }
          continue;
        }
        if (goal.kind === 'follow') {
          // Chase the live slot; a follow goal is never "reached", so a moving target keeps being followed.
          const fp = world.get(e, PathState);
          const ready = fp && !fp.pending;
          followHeading(ready ? fp.points : NO_POINTS, ready ? fp.index : 0, p.x, p.y, goal.x, goal.y, heading);
          if (ready) fp.index = heading.index;
          if (goal.hold || hasArrived(heading.isLast, heading.dist, 0)) {
            m.vx = 0;
            m.vy = 0;
          } else {
            setVelocity(world, e, p, m, heading.dx, heading.dy, arriveSpeed(speed, heading.dist, heading.isLast, ctx.dt), env);
          }
          continue;
        }
        if (goal.kind === 'dir') {
          setVelocity(world, e, p, m, goal.dx, goal.dy, speed, env);
          continue;
        }

        const path = world.get(e, PathState);
        const usable = path && !path.pending;
        const v = steerToPoint(usable ? path.points : NO_POINTS, usable ? path.index : 0, p.x, p.y, goal.x, goal.y, speed, ctx.dt, m, heading);
        if (usable) path.index = heading.index;
        if (v < 0) {
          m.goal = null;
          m.vx = 0;
          m.vy = 0;
          continue;
        }
        setVelocity(world, e, p, m, heading.dx, heading.dy, v, env);
      }
    },
  };
}
