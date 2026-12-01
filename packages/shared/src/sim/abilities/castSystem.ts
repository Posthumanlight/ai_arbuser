import type { EntityId, World } from '../../ecs';
import { evaluateScalar } from '../../data/scalar';
import { Facing, Mana, Position } from '../components/core';
import type { SimContext, System } from '../context';
import { isActive } from '../combat/life';
import { createEffectContext, unitLevel, type EffectContext } from '../effects/context';
import { secondsToTicks } from '../phases';
import type { StatKey } from '../stats/stats';
import { AbilityCooldowns, AbilitySet, type AbilitySetData } from './abilitySet';
import type { AbilityDef, AbilitySlot } from './types';
import { validateCast, type CastView } from './validateCast';

/** A cast resolves: its effects enqueue, `castCompleted` is emitted and `onCast` fires (its single fire point). */
function complete(ctx: SimContext, caster: EntityId, abilityId: string, effectCtx: EffectContext): void {
  for (const eff of ctx.data.ability(abilityId).effects) ctx.services.effects.enqueue(eff, effectCtx);
  ctx.events.emit({ type: 'castCompleted', unit: caster, abilityId });
  ctx.services.triggers.fire('onCast', caster, caster, effectCtx, {});
}

/**
 * Phase `casting` (abilities.md): validates the pending cast, pays mana, starts the cooldown
 * (`ceil(ticks × 100 / (100 + abilityHaste))`), aims (direction from the caster to the clicked point, the
 * facing when the point is on the caster; the point clamped to range) and enqueues the ability's effects
 * with a context snapshotted now. A cast time defers the effects to `endsAt`.
 */
export function createCastSystem(): System {
  const view = (world: World, ctx: SimContext, e: EntityId, set: AbilitySetData): CastView => ({
    active: isActive(world, e),
    level: unitLevel(world, ctx.services.progress, e),
    mana: world.get(e, Mana)?.mp ?? 0,
    ability: (slot: AbilitySlot) => {
      const s = set.slots[slot];
      return s ? ctx.data.ability(s.abilityId) : undefined;
    },
    readyAt: (slot: AbilitySlot) => set.slots[slot]?.readyAt,
    stat: (k: StatKey) => ctx.services.stats.get(e, k),
  });

  const start = (world: World, ctx: SimContext, e: EntityId, set: AbilitySetData, slot: AbilitySlot, ability: AbilityDef, x: number, y: number, level: number): void => {
    const stat = (k: StatKey): number => ctx.services.stats.get(e, k);
    const cost = ability.cost ? evaluateScalar(ability.cost, level, stat) : 0;
    const mana = world.get(e, Mana);
    if (mana && cost > 0) mana.mp -= cost;
    const state = set.slots[slot]!;
    const haste = stat('abilityHaste');
    state.startedAt = ctx.tick;
    state.readyAt = ctx.tick + Math.ceil((secondsToTicks(evaluateScalar(ability.cooldown, level, stat)) * 100) / (100 + Math.max(0, haste)));
    const view = world.get(e, AbilityCooldowns);
    if (view && slot === 'Q') {
      view.qReadyAt = state.readyAt;
      view.qStartedAt = state.startedAt;
    }

    const p = world.getOrThrow(e, Position);
    const facing = world.get(e, Facing);
    let dx = x - p.x;
    let dy = y - p.y;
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
    const reach = ability.targeting.kind === 'none' ? 0 : Math.min(len, evaluateScalar(ability.range, level, stat));
    if (facing && ability.targeting.kind !== 'none') facing.angle = Math.atan2(dy, dx);
    const effectCtx = createEffectContext(world, ctx.services.stats, e, { kind: 'ability', id: ability.id }, level, {
      point: { x: p.x + dx * reach, y: p.y + dy * reach },
      dir: { x: dx, y: dy },
    });
    ctx.events.emit({ type: 'castStarted', unit: e, abilityId: ability.id });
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
        const reason = validateCast(v, req.slot, ctx.tick) ?? (set.casting ? 'busy' : null);
        if (reason) {
          ctx.events.emit({ type: 'castRejected', unit: e, slot: req.slot, reason });
          continue;
        }
        start(world, ctx, e, set, req.slot, v.ability(req.slot)!, req.x, req.y, v.level);
      }
    },
  };
}
