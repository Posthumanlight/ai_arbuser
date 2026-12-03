import type { EntityId, World } from '../../ecs';
import { evaluateScalar } from '../../data/scalar';
import { Facing, Position } from '../components/core';
import type { SimContext, System } from '../context';
import { ACTION_CAST, setAction } from '../combat/actionView';
import { isActive } from '../combat/life';
import { createEffectContext, unitLevel, type EffectContext } from '../effects/context';
import { secondsToTicks } from '../phases';
import type { StatKey } from '../stats/stats';
import { ForcedMotion } from '../movement/forcedMotion';
import { AbilitySet, type AbilitySetData } from './abilitySet';
import { setSlotCooldown, slotReadyAt } from './cooldowns';
import { CASTABLE_SLOTS, type AbilityDef, type AbilitySlot } from './types';
import { validateCast, type CastView } from './validateCast';

/** A cast resolves: its effects enqueue, `castCompleted` is emitted and `onCast` fires (its single fire point). */
function complete(ctx: SimContext, caster: EntityId, abilityId: string, effectCtx: EffectContext): void {
  for (const eff of ctx.data.ability(abilityId).effects) ctx.services.effects.enqueue(eff, effectCtx);
  ctx.events.emit({ type: 'castCompleted', unit: caster, abilityId });
  ctx.services.triggers.fire('onCast', caster, caster, effectCtx, {});
}

/**
 * Phase `casting` (abilities.md): validates the pending cast, pays the resource cost (if any), starts the cooldown
 * (`ceil(ticks × 100 / (100 + abilityHaste))`), aims (`point`/`direction`: from the caster to the clicked point, the
 * facing when the point is on the caster; a `point` beyond range is clamped to it; `none`: the facing, the aim is ignored) and enqueues the ability's effects
 * with a context snapshotted now. A cast time defers the effects to `endsAt`.
 */
export function createCastSystem(): System {
  const view = (world: World, ctx: SimContext, e: EntityId, set: AbilitySetData): CastView => ({
    active: isActive(world, e),
    level: unitLevel(world, ctx.services.progress, e),
    canPay: (id: string, amount: number) => ctx.services.resources.canPay(e, id, amount),
    ability: (slot: AbilitySlot) => {
      const s = set.slots[slot];
      return s ? ctx.data.ability(s.abilityId) : undefined;
    },
    readyAt: (slot: AbilitySlot) => slotReadyAt(world, e, slot),
    stat: (k: StatKey) => ctx.services.stats.get(e, k),
    busy: set.casting !== null || world.has(e, ForcedMotion),
  });

  const start = (world: World, ctx: SimContext, e: EntityId, set: AbilitySetData, slot: AbilitySlot, ability: AbilityDef, x: number, y: number, level: number): void => {
    const stat = (k: StatKey): number => ctx.services.stats.get(e, k);
    if (ability.cost) ctx.services.resources.pay(e, ability.cost.resource, evaluateScalar(ability.cost.amount, level, stat));
    const haste = stat('abilityHaste');
    setSlotCooldown(world, e, slot, ctx.tick, ctx.tick + Math.ceil((secondsToTicks(evaluateScalar(ability.cooldown, level, stat)) * 100) / (100 + Math.max(0, haste))));

    const p = world.getOrThrow(e, Position);
    const facing = world.get(e, Facing);
    // `none` ignores the aim: it fires along the facing and neither turns nor moves the caster's aim point.
    const aimed = ability.targeting.kind !== 'none';
    let dx = aimed ? x - p.x : 0;
    let dy = aimed ? y - p.y : 0;
    let len = Math.hypot(dx, dy);
    if (!(len > 1e-6)) {
      const a = facing?.angle ?? 0;
      dx = Math.cos(a);
      dy = Math.sin(a);
      len = 0;
    } else {
      dx /= len;
      dy /= len;
    }
    const reach = aimed ? Math.min(len, evaluateScalar(ability.range, level, stat)) : 0;
    if (facing && aimed) facing.angle = Math.atan2(dy, dx);
    const effectCtx = createEffectContext(world, ctx.services.stats, e, { kind: 'ability', id: ability.id }, level, {
      point: { x: p.x + dx * reach, y: p.y + dy * reach },
      dir: { x: dx, y: dy },
    });
    ctx.events.emit({ type: 'castStarted', unit: e, abilityId: ability.id });
    setAction(world, e, ACTION_CAST, CASTABLE_SLOTS.indexOf(slot), ctx.tick, ctx.tick);
    const castTicks = ability.castTime ? secondsToTicks(ability.castTime) : 0;
    if (castTicks > 0) {
      set.casting = { slot, abilityId: ability.id, endsAt: ctx.tick + castTicks, ctx: effectCtx };
      return;
    }
    complete(ctx, e, ability.id, effectCtx);
  };

  return {
    name: 'CastSystem',
    phase: 'casting',
    run(world, ctx) {
      for (const e of world.query(AbilitySet, Position).entities) {
        const set = world.getOrThrow(e, AbilitySet);
        if (set.casting) {
          if (!isActive(world, e)) set.casting = null;
          else if (ctx.tick >= set.casting.endsAt) {
            const done = set.casting;
            set.casting = null;
            complete(ctx, e, done.abilityId, done.ctx);
          }
        }
        const req = set.pending;
        if (!req) continue;
        set.pending = null;
        const v = view(world, ctx, e, set);
        const reason = validateCast(v, req.slot, ctx.tick);
        if (reason) {
          ctx.events.emit({ type: 'castRejected', unit: e, slot: req.slot, reason });
          continue;
        }
        start(world, ctx, e, set, req.slot, v.ability(req.slot)!, req.x, req.y, v.level);
      }
    },
  };
}
