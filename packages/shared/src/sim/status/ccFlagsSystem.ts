import type { EntityId, World } from '../../ecs';
import { Collider, Position, Zone } from '../components/core';
import type { System } from '../context';
import { isActive } from '../combat/life';
import type { MovementEnv } from '../movement/kernel';
import { createWorldEnv } from '../movement/kernel/worldEnv';
import { ForcedMotion } from '../movement/forcedMotion';
import { findFreeSpot } from '../spawn/findFreeSpot';
import { CcFlags, foldCcFlags, type CcFlagsData } from './ccFlags';
import { Statuses } from './statuses';

/**
 * Phase `status`, after StatusTickSystem: folds every unit's status tags into `CcFlags` (the one fold).
 * Forced motion (a dash) folds in as `phasing` too, so a dasher passes units both ways (movement.md).
 * A unit whose phasing just ended (expiry, removal; death leaves it inactive until a revive places it) may
 * stand inside others: it alone moves to the nearest free spot (ADR 0009: only the mover is adjusted,
 * nobody is pushed), so collision resumes without overlap in the same tick.
 */
export function createCcFlagsSystem(): System {
  const next: CcFlagsData = { targetable: true, phasing: false };
  const solidAgain: EntityId[] = [];
  let env: MovementEnv | null = null;
  let envWorld: World | null = null;
  return {
    name: 'CcFlagsSystem',
    phase: 'status',
    run(world, ctx) {
      solidAgain.length = 0;
      let phasing = 0;
      const anyForced = world.query(ForcedMotion).entities.length > 0;
      for (const e of world.query(Statuses, CcFlags).entities) {
        const flags = world.getOrThrow(e, CcFlags);
        foldCcFlags(world.getOrThrow(e, Statuses).list, ctx.data, next);
        if (anyForced && world.has(e, ForcedMotion)) next.phasing = true;
        if (flags.phasing && !next.phasing && isActive(world, e)) solidAgain.push(e);
        if (next.phasing) phasing++;
        if (flags.targetable !== next.targetable) flags.targetable = next.targetable;
        if (flags.phasing !== next.phasing) flags.phasing = next.phasing;
      }
      ctx.services.ccCounts.phasing = phasing;
      if (solidAgain.length === 0) return;
      if (envWorld !== world || !env) {
        env = createWorldEnv(world, ctx.services);
        envWorld = world;
      }
      // One at a time, after every flag is final: each placement sees the units placed before it.
      for (const e of solidAgain) {
        const p = world.getOrThrow(e, Position);
        const spot = findFreeSpot(world, ctx.services, env, p, world.getOrThrow(e, Collider).radius, world.getOrThrow(e, Zone).zone, e);
        p.x = spot.x;
        p.y = spot.y;
      }
      ctx.services.spatial.rebuild(world); // later phases query the settled positions
    },
  };
}
