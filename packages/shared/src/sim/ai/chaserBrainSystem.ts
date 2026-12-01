import type { EntityId, World } from '../../ecs';
import type { SimContext, System } from '../context';
import { Collider, Motion, Position, UnitKind, Zone } from '../components/core';
import { AttackState } from '../combat/autoAttack';
import type { Intent } from '../intents/types';
import { Brain, nextThinkTick } from './components';
import { isActive } from '../combat/life';

const distTo = (world: World, p: { x: number; y: number }, other: EntityId): number => {
  const op = world.getOrThrow(other, Position);
  return Math.hypot(op.x - p.x, op.y - p.y);
};

const SEEK: Intent = { type: 'seek' };

/**
 * Chaser creeps: follow the flow field toward the heroes; once a hero is within aggro range, follow it
 * (EngagementSlotSystem turns that into a slot). The brain only writes intents, and only when the command
 * changes. Between thinks (every 4 ticks, staggered by entity id) the last command persists.
 */
export function createChaserBrainSystem(): System {
  const validTarget = (world: World, e: EntityId, target: EntityId | null): boolean =>
    target !== null &&
    isActive(world, target) &&
    world.get(target, UnitKind)?.kind === 'hero' &&
    world.get(target, Zone)?.zone === world.get(e, Zone)?.zone;

  const nearestHero = (world: World, e: EntityId, maxDist: number): EntityId | null => {
    const p = world.getOrThrow(e, Position);
    const zone = world.getOrThrow(e, Zone).zone;
    let best: EntityId | null = null;
    let bestD = maxDist;
    for (const h of world.query(UnitKind, Position, Zone).entities) {
      if (world.getOrThrow(h, UnitKind).kind !== 'hero' || world.getOrThrow(h, Zone).zone !== zone || !isActive(world, h)) continue;
      const hp = world.getOrThrow(h, Position);
      const d = Math.hypot(hp.x - p.x, hp.y - p.y);
      if (d < bestD || (d === bestD && best !== null && h < best)) {
        bestD = d;
        best = h;
      }
    }
    return best;
  };

  const think = (world: World, ctx: SimContext, e: EntityId): void => {
    const brain = world.getOrThrow(e, Brain);
    const def = ctx.data.unit(world.getOrThrow(e, UnitKind).defId).brain;
    if (!def) return;
    const p = world.getOrThrow(e, Position);
    const leash = def.aggroRadius * def.leashFactor;
    let target = brain.target;
    if (target !== null) {
      const tp = validTarget(world, e, target) ? world.getOrThrow(target, Position) : null;
      if (!tp || Math.hypot(tp.x - p.x, tp.y - p.y) > leash) target = null;
    }
    if (target === null || ctx.tick - brain.targetSince >= def.minTargetTicks) {
      target = nearestHero(world, e, def.aggroRadius) ?? target;
    }
    if (target !== brain.target) {
      brain.target = target;
      brain.targetSince = ctx.tick;
    }

    // Order the attack once the target is within attack range (surface to surface); movement stays the brain's.
    const attack = world.get(e, AttackState);
    if (target !== null && attack && attack.target !== target) {
      const tp = world.getOrThrow(target, Position);
      const surface = Math.hypot(tp.x - p.x, tp.y - p.y) - world.getOrThrow(e, Collider).radius - world.getOrThrow(target, Collider).radius;
      if (surface <= ctx.services.stats.get(e, 'attackRange')) ctx.services.ai.push(e, { type: 'attack', target });
    }

    const goal = world.getOrThrow(e, Motion).goal;
    // Engaged (following) units stay engaged until the target changes; others follow the flow field
    // until the target's CENTRE is within engageRadius, then claim a slot.
    const following = goal?.kind === 'follow' && goal.target === target;
    if (target !== null && (following || distTo(world, p, target) <= def.engageRadius)) {
      if (!following) ctx.services.ai.push(e, { type: 'follow', target, range: def.followRange });
    } else if (goal?.kind !== 'flow') {
      ctx.services.ai.push(e, SEEK);
    }
  };

  return {
    name: 'ChaserBrainSystem',
    phase: 'ai',
    run(world, ctx) {
      if (ctx.services.match.phase() === 'end') return; // the match is over: enemies stand still
      for (const e of world.query(Brain, Position, Zone, Motion, UnitKind).entities) {
        const brain = world.getOrThrow(e, Brain);
        if (ctx.tick < brain.nextThinkAt) continue;
        const interval = ctx.data.unit(world.getOrThrow(e, UnitKind).defId).brain?.thinkInterval ?? 1;
        brain.nextThinkAt = nextThinkTick(ctx.tick, e, interval);
        think(world, ctx, e);
      }
    },
  };
}
