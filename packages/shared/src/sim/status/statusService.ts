import type { EntityId, World } from '../../ecs';
import type { DataRegistry } from '../../data/registry';
import type { StatusDef, StatusId } from '../../data/statuses/types';
import { isAliveNow } from '../combat/life';
import type { EffectContext } from '../effects/context';
import { formatTrace } from '../effects/context';
import type { EventSink } from '../events';
import { secondsToTicks } from '../phases';
import type { StatService } from '../stats/statService';
import { Statuses, type StatusInstance } from './statuses';

/** Why a status left its unit (statusRemoved). */
export type StatusRemoveReason = 'expired' | 'removed' | 'death' | 'despawn';

/** Hooks for systems that follow status lifetimes (the trigger index registers a status's triggers). */
export interface StatusLifecycleHooks {
  added(owner: EntityId, inst: StatusInstance, def: StatusDef): void;
  removed(owner: EntityId, inst: StatusInstance): void;
}

const NO_HOOKS: StatusLifecycleHooks = { added: () => undefined, removed: () => undefined };

/** The modifier source of a status instance (traceable in the stat panel). */
export const statusModSource = (inst: StatusInstance): string => `status:${inst.instanceId}:${inst.statusId}`;

/**
 * The only place statuses are added and removed (status-effects.md): stacking policies, modifiers
 * (via StatService), lifecycle hooks (triggers) and events. Pulses and expiry run in StatusTickSystem.
 */
export class StatusService {
  private nextInstanceId = 1;
  private hooks: StatusLifecycleHooks = NO_HOOKS;

  constructor(
    private readonly world: World,
    private readonly data: DataRegistry,
    private readonly stats: StatService,
    private readonly events: EventSink,
  ) {}

  /** Wires the trigger index (composition root only). */
  setHooks(h: StatusLifecycleHooks): void {
    this.hooks = h;
  }

  /**
   * Puts `statusId` on `target`, applied by `ctx.source` at `tick`. Returns the instance that now holds the
   * status (new or refreshed), or null when the target can't hold statuses (inactive, or no Statuses).
   */
  apply(target: EntityId, statusId: StatusId, ctx: EffectContext, tick: number): StatusInstance | null {
    const holder = this.world.get(target, Statuses);
    if (!holder) return null;
    const def = this.data.status(statusId);
    // The dying and dead take no new timed statuses; permanent ones (item passives bought while dead) stay.
    if (!def.permanent && !isAliveNow(this.world, target)) return null;
    const existing = holder.list.find((s) => s.statusId === statusId && (!def.perSource || s.source === ctx.source));
    if (existing) {
      switch (def.stacking) {
        case 'ignore':
          return existing;
        case 'refresh':
          existing.expiresAt = this.expiry(def, tick);
          existing.ctx = ctx;
          this.emitApplied(target, existing, ctx, true);
          return existing;
        case 'independent':
          break;
        default: {
          const never: never = def.stacking;
          throw new Error(`unknown stacking policy ${String(never)}`);
        }
      }
    }
    const inst: StatusInstance = {
      instanceId: this.nextInstanceId++,
      statusId,
      source: ctx.source,
      appliedAt: tick,
      expiresAt: this.expiry(def, tick),
      nextPulseAt: def.periodic ? tick + secondsToTicks(def.periodic.interval) : null,
      ctx,
    };
    holder.list.push(inst);
    const src = statusModSource(inst);
    for (const m of def.modifiers ?? []) this.stats.addModifier(target, { stat: m.stat, op: m.op, value: m.value, source: src });
    this.hooks.added(target, inst, def);
    this.emitApplied(target, inst, ctx, false);
    return inst;
  }

  /** Removes one instance (modifiers, hooks, event). No-op when it is not held. */
  remove(target: EntityId, inst: StatusInstance, reason: StatusRemoveReason): void {
    const holder = this.world.get(target, Statuses);
    if (!holder) return;
    const i = holder.list.indexOf(inst);
    if (i < 0) return;
    holder.list.splice(i, 1);
    this.stats.removeBySource(target, statusModSource(inst));
    this.hooks.removed(target, inst);
    this.events.emit({ type: 'statusRemoved', unit: target, statusId: inst.statusId, reason });
  }

  /** Removes the first instance of `statusId` (from `source`, when given). True when one was removed. */
  removeStatus(target: EntityId, statusId: StatusId, reason: StatusRemoveReason, source?: EntityId): boolean {
    const inst = this.world.get(target, Statuses)?.list.find((s) => s.statusId === statusId && (source === undefined || s.source === source));
    if (!inst) return false;
    this.remove(target, inst, reason);
    return true;
  }

  /** Death and duel start: every timed status goes; permanent ones (passives) stay. */
  removeNonPermanent(target: EntityId, reason: StatusRemoveReason): void {
    const list = this.world.get(target, Statuses)?.list;
    if (!list) return;
    for (const inst of [...list]) if (inst.expiresAt !== null) this.remove(target, inst, reason);
  }

  /** The unit leaves the world: every status goes, permanent ones included. */
  removeAll(target: EntityId, reason: StatusRemoveReason): void {
    const list = this.world.get(target, Statuses)?.list;
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) this.remove(target, list[i]!, reason);
  }

  has(target: EntityId, statusId: StatusId, source?: EntityId): boolean {
    return this.world.get(target, Statuses)?.list.some((s) => s.statusId === statusId && (source === undefined || s.source === source)) ?? false;
  }

  private expiry(def: StatusDef, tick: number): number | null {
    return def.permanent ? null : tick + secondsToTicks(def.duration ?? 0);
  }

  private emitApplied(unit: EntityId, inst: StatusInstance, ctx: EffectContext, refreshed: boolean): void {
    this.events.emit({ type: 'statusApplied', unit, statusId: inst.statusId, source: inst.source, refreshed, trace: formatTrace(ctx.trace) });
  }
}
