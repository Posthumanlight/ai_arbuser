import type { EntityId, World } from '../../ecs';
import { EFFECT_BUDGET_PER_TICK, EFFECT_DEPTH_LIMIT } from '../../data/combat';
import { Position } from '../components/core';
import type { SimContext, System } from '../context';
import { isActive } from '../combat/life';
import { selectTargets } from '../targeting/selectTargets';
import { spawnProjectile } from '../combat/projectile';
import { AttackState, dropOrders, resetAttack } from '../combat/autoAttack';
import { reduceSlotCooldown } from '../abilities/cooldowns';
import { startDash } from '../movement/forcedMotion';
import { secondsToTicks } from '../phases';
import type { EffectContext } from './context';
import { EFFECT_HANDLERS, scalarIn, toQuery, type EffectApi } from './handlers';
import type { EffectDef } from './types';

/**
 * Phase `effects`: drains the EffectQueue FIFO and dispatches each request to its handler. Guards: a
 * request deeper than EFFECT_DEPTH_LIMIT is skipped; past EFFECT_BUDGET_PER_TICK the rest is dropped.
 */
export function createEffectResolveSystem(): System {
  let api: EffectApi | null = null;
  let apiWorld: World | null = null;
  let current: SimContext | null = null;

  const build = (world: World): EffectApi => ({
    damage(ctx, target, def) {
      const c = current!;
      const stats = c.services.stats;
      const amount = def.amount.targetRatios ? scalarIn(ctx, def.amount, (k) => stats.get(target, k)) : scalarIn(ctx, def.amount);
      return c.services.damage.apply(ctx, target, amount, def.damageType, def.isAttack ?? false, c.rng);
    },
    heal(ctx, target, def) {
      return current!.services.heal.apply(ctx, target, scalarIn(ctx, def.amount));
    },
    select(ctx, selector, out) {
      out.length = 0;
      if (selector.kind === 'self') {
        if (isActive(world, ctx.source)) out.push(ctx.source);
        return out.length;
      }
      if (selector.kind === 'target') {
        if (ctx.target !== undefined && isActive(world, ctx.target)) out.push(ctx.target);
        return out.length;
      }
      const q = toQuery(ctx, selector, (which) => {
        if (which === 'point') return ctx.point;
        const e: EntityId | undefined = which === 'source' ? ctx.source : ctx.target;
        return e === undefined ? undefined : world.get(e, Position);
      });
      return q ? selectTargets(current!.services.targets, q, out) : 0;
    },
    spawnProjectile(ctx, def) {
      spawnProjectile(world, ctx, def);
    },
    applyStatus(ctx, def) {
      const to = def.to === 'source' ? ctx.source : ctx.target;
      if (to !== undefined) current!.services.statuses.apply(to, def.status, ctx, current!.tick);
    },
    removeStatus(ctx, def) {
      const from = def.to === 'source' ? ctx.source : ctx.target;
      if (from !== undefined) current!.services.statuses.removeStatus(from, def.status, 'removed');
    },
    reduceCooldown(ctx, def) {
      reduceSlotCooldown(world, ctx.source, def.slot, secondsToTicks(def.seconds), current!.tick);
    },
    resetAttack(ctx) {
      const s = world.get(ctx.source, AttackState);
      if (s) resetAttack(s, current!.tick);
    },
    dash(ctx, def) {
      if (startDash(world, ctx, def, scalarIn(ctx, def.range), current!.tick) && def.cancelOrders) dropOrders(world, ctx.source, current!.tick);
    },
    enqueue(def: EffectDef, ctx: EffectContext) {
      current!.services.effects.enqueue(def, ctx);
    },
  });

  return {
    name: 'EffectResolveSystem',
    phase: 'effects',
    run(world, ctx) {
      if (apiWorld !== world || !api) {
        api = build(world);
        apiWorld = world;
      }
      current = ctx;
      const queue = ctx.services.effects;
      let resolved = 0;
      for (let r = queue.shift(); r !== undefined; r = queue.shift()) {
        if (r.ctx.depth > EFFECT_DEPTH_LIMIT) {
          queue.depthSkipped++;
          continue;
        }
        const handler = EFFECT_HANDLERS[r.effect.type] as (def: EffectDef, c: EffectContext, a: EffectApi) => void;
        handler(r.effect, r.ctx, api);
        if (++resolved >= EFFECT_BUDGET_PER_TICK) break;
      }
      queue.resolved = resolved;
      queue.clear(true);
      current = null;
    },
  };
}
