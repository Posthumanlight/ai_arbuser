import type { EntityId, World } from '../../ecs';
import type { SimContext, System } from '../context';
import { Collider, Motion, Owner, PathState, Position, Zone } from '../components/core';
import { moveDirection, moveTarget } from '../movement/kernel/goals';
import type { Vec2 } from '../../math/vec2';
import type { Intent, PlayerId } from './types';

/**
 * Rule-validates queued intents and turns them into unit goals. Later intents in a tick win.
 * Players are addressed by id (resolved through Owner); AI commands arrive via `services.ai`
 * (pushed last tick) addressed by unit. One ingest path for both (ADR 0006).
 */
export function createIntentIngestSystem(): System {
  const unitByPlayer = new Map<PlayerId, EntityId>();
  const target: Vec2 = { x: 0, y: 0 }; // scratch for the shared goal helpers

  const apply = (world: World, ctx: SimContext, e: EntityId, intent: Intent, trusted: boolean): void => {
    const motion = world.get(e, Motion);
    const path = world.get(e, PathState);
    if (!motion || !path) return;
    motion.lastDist = Infinity;
    motion.stuckTicks = 0;
    switch (intent.type) {
      case 'moveTo': {
        const shape = ctx.services.zones.get(world.getOrThrow(e, Zone).zone);
        if (!moveTarget(intent.x, intent.y, shape ? world.getOrThrow(e, Collider).radius : 0, shape, target)) break;
        motion.goal = { kind: 'point', x: target.x, y: target.y };
        path.points = [];
        path.index = 0;
        path.pending = true;
        path.requestedAt = ctx.tick;
        break;
      }
      case 'moveDir': {
        path.pending = false;
        path.points = [];
        motion.goal = moveDirection(intent.dx, intent.dy, target) ? { kind: 'dir', dx: target.x, dy: target.y } : null;
        break;
      }
      case 'stop':
        motion.goal = null;
        motion.vx = 0;
        motion.vy = 0;
        path.pending = false;
        path.points = [];
        break;
      case 'seek':
        if (!trusted) break;
        path.pending = false;
        path.points = [];
        motion.goal = { kind: 'flow' };
        break;
      case 'follow': {
        const tp = trusted && Number.isFinite(intent.range) ? world.get(intent.target, Position) : undefined;
        if (!tp) break;
        motion.goal = { kind: 'follow', target: intent.target, range: intent.range, x: tp.x, y: tp.y, hold: false };
        path.points = [];
        path.index = 0;
        path.pending = true;
        path.requestedAt = ctx.tick;
        path.planX = tp.x;
        path.planY = tp.y;
        break;
      }
    }
  };

  return {
    name: 'IntentIngestSystem',
    phase: 'intents',
    run(world, ctx) {
      const ai = ctx.services.ai;
      if (ctx.inbox.length > 0) {
        unitByPlayer.clear();
        for (const e of world.query(Owner, Motion).entities) unitByPlayer.set(world.getOrThrow(e, Owner).player, e);
        for (const q of ctx.inbox) {
          if (q.unit !== undefined) {
            // Unit-addressed intents come from the sim itself (AI, tests), never from a client.
            if (world.alive(q.unit)) apply(world, ctx, q.unit, q.intent, true);
            continue;
          }
          const e = q.player === undefined ? undefined : unitByPlayer.get(q.player);
          if (e === undefined) {
            if (q.player !== undefined) ctx.events.emit({ type: 'intentRejected', player: q.player, reason: 'noUnit' });
            continue;
          }
          apply(world, ctx, e, q.intent, false);
        }
        // Keep the lookup from holding stale ids between ticks.
        unitByPlayer.clear();
      }
      for (let i = 0; i < ai.units.length; i++) {
        const e = ai.units[i]!;
        if (world.alive(e)) apply(world, ctx, e, ai.intents[i]!, true);
      }
      ai.clear();
    },
  };
}
