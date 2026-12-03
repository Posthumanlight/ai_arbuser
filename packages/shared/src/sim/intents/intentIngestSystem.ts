import type { EntityId, World } from '../../ecs';
import type { SimContext, System } from '../context';
import { Collider, Motion, Owner, PathState, Team, Zone } from '../components/core';
import { moveDirection, moveTarget } from '../movement/kernel/goals';
import type { Vec2 } from '../../math/vec2';
import type { Intent, PlayerId } from './types';
import { isActive } from '../combat/life';
import { AttackState, cancelAttack } from '../combat/autoAttack';
import { canInteract } from '../targeting/canInteract';
import { issueFollow, issueMoveTo, stopMoving } from './goals';
import { AbilitySet } from '../abilities/abilitySet';

/**
 * Rule-validates queued intents and turns them into unit goals. Later intents in a tick win.
 * Players are addressed by id (resolved through Owner); AI commands arrive via `services.ai`
 * (pushed last tick) addressed by unit. One ingest path for both (ADR 0006).
 */
export function createIntentIngestSystem(): System {
  const unitByPlayer = new Map<PlayerId, EntityId>();
  const target: Vec2 = { x: 0, y: 0 }; // scratch for the shared goal helpers

  /** Attack orders: a player's focus chases the target; an AI order only names it (the brain moves the unit). */
  const applyAttack = (world: World, ctx: SimContext, e: EntityId, intent: Extract<Intent, { type: 'attack' | 'attackMove' }>, trusted: boolean): void => {
    const s = world.get(e, AttackState);
    if (!s) return;
    if (intent.type === 'attack') {
      const seeker = { self: e, team: world.getOrThrow(e, Team).team, zone: world.getOrThrow(e, Zone).zone };
      if (!canInteract(ctx.services.targets, seeker, intent.target, { team: 'enemy' })) return;
      s.target = intent.target;
      s.moveTo = null;
      s.chase = !trusted;
      s.auto = false;
      if (!trusted) stopMoving(world, e); // AutoAttackSystem walks into range if needed
      return;
    }
    const shape = ctx.services.zones.get(world.getOrThrow(e, Zone).zone);
    if (!moveTarget(intent.x, intent.y, shape ? world.getOrThrow(e, Collider).radius : 0, shape, target)) return;
    cancelAttack(world, e, s);
    s.moveTo = { x: target.x, y: target.y };
    issueMoveTo(world, ctx, e, target.x, target.y);
  };

  const apply = (world: World, ctx: SimContext, e: EntityId, intent: Intent, trusted: boolean): void => {
    if (intent.type === 'buyItem' || intent.type === 'sellItem') {
      ctx.services.shopRequests.push(e, intent); // the shop is a menu: the dead may trade (ShopSystem rules)
      return;
    }
    const motion = world.get(e, Motion);
    const path = world.get(e, PathState);
    if (!motion || !path || !isActive(world, e)) return; // the dead take no orders
    if (intent.type === 'cast') {
      const set = world.get(e, AbilitySet);
      if (!set) ctx.events.emit({ type: 'castRejected', unit: e, slot: intent.slot, reason: 'noAbility' });
      else if (Number.isFinite(intent.x) && Number.isFinite(intent.y)) set.pending = { slot: intent.slot, x: intent.x, y: intent.y };
      return;
    }
    if (intent.type === 'attack' || intent.type === 'attackMove') {
      applyAttack(world, ctx, e, intent, trusted);
      return;
    }
    // Any movement order from a player cancels its attack (moving cancels a windup; recovery still runs).
    const attack = world.get(e, AttackState);
    if (attack && !trusted) cancelAttack(world, e, attack);
    motion.lastDist = Infinity;
    motion.stuckTicks = 0;
    switch (intent.type) {
      case 'moveTo':
        issueMoveTo(world, ctx, e, intent.x, intent.y);
        break;
      case 'moveDir': {
        path.pending = false;
        path.points = [];
        motion.goal = moveDirection(intent.dx, intent.dy, target) ? { kind: 'dir', dx: target.x, dy: target.y } : null;
        break;
      }
      case 'stop':
        stopMoving(world, e);
        break;
      case 'seek':
        if (!trusted) break;
        path.pending = false;
        path.points = [];
        motion.goal = { kind: 'flow' };
        break;
      case 'follow':
        if (trusted) issueFollow(world, ctx, e, intent.target, intent.range);
        break;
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
