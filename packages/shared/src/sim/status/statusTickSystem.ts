import type { EntityId } from '../../ecs';
import { isActive } from '../combat/life';
import type { System } from '../context';
import { deriveContext } from '../effects/context';
import { secondsToTicks } from '../phases';
import { Statuses } from './statuses';

/**
 * Phase `status`: periodic pulses, then expiry, then dynamic modifiers whose holder's HP fraction changed
 * (status-effects.md). A pulse due on the expiry tick still lands. Pulse effects run with the applier as source (its stats snapshotted at application) and the
 * holder as target; their context starts a new chain (depth 0) whose trace ends in `status:<statusId>`.
 */
export function createStatusTickSystem(): System {
  const holders: EntityId[] = [];
  return {
    name: 'StatusTickSystem',
    phase: 'status',
    run(world, ctx) {
      holders.length = 0;
      for (const e of world.query(Statuses).entities) holders.push(e);
      for (const e of holders) {
        const list = world.getOrThrow(e, Statuses).list;
        if (list.length === 0 || !isActive(world, e)) continue;
        for (const inst of [...list]) {
          if (inst.nextPulseAt !== null && inst.nextPulseAt <= ctx.tick) {
            const def = ctx.data.status(inst.statusId);
            const periodic = def.periodic!;
            const pulseCtx = deriveContext(inst.ctx, { kind: 'status', id: inst.statusId, instance: inst.instanceId }, { target: e, depth: 0 });
            for (const eff of periodic.effects) ctx.services.effects.enqueue(eff, pulseCtx);
            inst.nextPulseAt += secondsToTicks(periodic.interval);
          }
          if (inst.expiresAt !== null && inst.expiresAt <= ctx.tick) ctx.services.statuses.remove(e, inst, 'expired');
        }
        ctx.services.statuses.refreshDynamic(e);
      }
    },
  };
}
