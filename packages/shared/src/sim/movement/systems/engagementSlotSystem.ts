import type { EntityId, World } from '../../../ecs';
import type { System } from '../../context';
import { Collider, Motion, PathState, Position } from '../../components/core';

/**
 * Keeps every `follow` goal pointed at a live destination: a claimed engagement slot around the target,
 * or (when every ring is full) a stand-off point `range` off the target's surface. Also releases the
 * slots of attackers that died, changed goal or lost their target.
 */
export function createEngagementSlotSystem(): System {
  let current: World | null = null;
  const stillFollows = (attacker: EntityId, target: EntityId): boolean => {
    const goal = current?.get(attacker, Motion)?.goal;
    return goal?.kind === 'follow' && goal.target === target;
  };
  return {
    name: 'EngagementSlotSystem',
    phase: 'movement',
    run(world, ctx) {
      current = world;
      const slots = ctx.services.slots;
      slots.purge(world, stillFollows);
      for (const e of world.query(Motion, Position, Collider).entities) {
        const m = world.getOrThrow(e, Motion);
        const goal = m.goal;
        if (goal?.kind !== 'follow') continue;
        const tp = world.get(goal.target, Position);
        if (!tp) {
          // Target gone: the unit stands down until its brain gives a new order.
          m.goal = null;
          m.vx = 0;
          m.vy = 0;
          world.getOrThrow(e, PathState).points = [];
          continue;
        }
        const radius = world.getOrThrow(e, Collider).radius;
        const ring = slots.claim(goal.target, e, radius, world);
        if (ring >= 0) {
          const p = world.getOrThrow(e, Position);
          const slot = slots.slot;
          goal.x = slots.aim.x;
          goal.y = slots.aim.y;
          const off = Math.hypot(p.x - slot.x, p.y - slot.y);
          goal.hold = ring === 0 && off <= (goal.hold ? slots.tuning.releaseRadius : slots.tuning.holdRadius);
          continue;
        }
        const p = world.getOrThrow(e, Position);
        goal.hold = false;
        const d = Math.hypot(p.x - tp.x, p.y - tp.y);
        const stand = (world.get(goal.target, Collider)?.radius ?? 0) + radius + goal.range;
        const ux = d > 1e-9 ? (p.x - tp.x) / d : 1;
        const uy = d > 1e-9 ? (p.y - tp.y) / d : 0;
        goal.x = tp.x + ux * stand;
        goal.y = tp.y + uy * stand;
      }
    },
  };
}
