import type { EntityId, World } from '../../ecs';
import type { DamageType } from '../../data/combat';
import type { StatusDef } from '../../data/statuses/types';
import { isAliveNow } from '../combat/life';
import { Team, Zone } from '../components/core';
import { deriveContext, unitLevel, type EffectContext } from '../effects/context';
import type { EffectQueue } from '../effects/effectQueue';
import { secondsToTicks } from '../phases';
import type { Rng } from '../rng';
import type { LevelSource, StatService } from '../stats/statService';
import type { StatusLifecycleHooks } from '../status/statusService';
import type { StatusInstance } from '../status/statuses';
import type { TriggerDef, TriggerType } from './types';

/** Facts about the event a trigger filter may check. */
export interface TriggerInfo {
  readonly damageType?: DamageType;
  readonly isAttack?: boolean;
}

/** What fire points need (ISP): DamageService, CastSystem and DeathSystem only call `fire`. */
export interface TriggerFirer {
  fire(type: TriggerType, owner: EntityId, other: EntityId, cause: EffectContext, info: TriggerInfo): void;
}

interface Sub {
  readonly instanceId: number;
  readonly statusId: string;
  readonly def: TriggerDef;
  readyAt: number;
  active: boolean;
}

/** The sim's clock and rng, read when a trigger fires (procs and internal cooldowns). */
export interface TriggerClock {
  tick(): number;
  rng(): Rng;
}

/**
 * Active trigger subscriptions per owner (triggers.md). Statuses are the only owners: the status service
 * calls `added`/`removed` (StatusLifecycleHooks). `fire` checks filter, proc guard, internal cooldown and
 * chance, then enqueues the effects with a derived context:
 * source = owner (fresh stats snapshot), target = the event's other unit, trace + `trigger:<statusId>`.
 */
export class TriggerIndex implements StatusLifecycleHooks, TriggerFirer {
  private readonly byOwner = new Map<EntityId, Sub[]>();

  constructor(
    private readonly world: World,
    private readonly stats: StatService,
    private readonly levels: LevelSource,
    private readonly effects: EffectQueue,
    private readonly clock: TriggerClock,
  ) {}

  added(owner: EntityId, inst: StatusInstance, def: StatusDef): void {
    if (!def.triggers || def.triggers.length === 0) return;
    const subs = this.byOwner.get(owner) ?? [];
    for (const t of def.triggers) subs.push({ instanceId: inst.instanceId, statusId: inst.statusId, def: t, readyAt: 0, active: true });
    this.byOwner.set(owner, subs);
  }

  removed(owner: EntityId, inst: StatusInstance): void {
    const subs = this.byOwner.get(owner);
    if (!subs) return;
    const keep: Sub[] = [];
    for (const s of subs) {
      if (s.instanceId === inst.instanceId) s.active = false;
      else keep.push(s);
    }
    if (keep.length > 0) this.byOwner.set(owner, keep);
    else this.byOwner.delete(owner);
  }

  /** Subscriptions an owner holds (debug panel, tests). */
  count(owner: EntityId): number {
    return this.byOwner.get(owner)?.length ?? 0;
  }

  fire(type: TriggerType, owner: EntityId, other: EntityId, cause: EffectContext, info: TriggerInfo): void {
    const subs = this.byOwner.get(owner);
    if (!subs || !isAliveNow(this.world, owner)) return;
    const tick = this.clock.tick();
    let ownerCtx: { stats: Float32Array; level: number } | null = null;
    for (const s of subs) {
      if (!s.active || s.def.on !== type) continue;
      if (!this.matches(s.def, owner, other, cause, info)) continue;
      // Proc guard: an effect this same instance caused never re-fires it (thorns ping-pong).
      if (cause.trace.some((step) => step.kind === 'trigger' && step.instance === s.instanceId)) continue;
      if (tick < s.readyAt) continue;
      if (s.def.chance !== undefined && this.clock.rng().next() >= s.def.chance) continue;
      s.readyAt = tick + secondsToTicks(s.def.internalCooldown ?? 0);
      ownerCtx ??= { stats: this.stats.snapshot(owner), level: unitLevel(this.world, this.levels, owner) };
      const ctx = deriveContext(
        cause,
        { kind: 'trigger', id: s.statusId, instance: s.instanceId },
        {
          source: owner,
          team: this.world.getOrThrow(owner, Team).team,
          zone: this.world.getOrThrow(owner, Zone).zone,
          level: ownerCtx.level,
          sourceStats: ownerCtx.stats,
          target: other,
        },
      );
      for (const eff of s.def.effects) this.effects.enqueue(eff, ctx);
    }
  }

  private matches(def: TriggerDef, owner: EntityId, other: EntityId, cause: EffectContext, info: TriggerInfo): boolean {
    const f = def.filter;
    if (!f) return true;
    if (f.originKind !== undefined && cause.origin.kind !== f.originKind) return false;
    if (f.damageType !== undefined && info.damageType !== f.damageType) return false;
    if (f.isAttack !== undefined && (info.isAttack ?? false) !== f.isAttack) return false;
    if (f.otherTeam !== undefined) {
      const mine = this.world.get(owner, Team)?.team;
      const theirs = this.world.get(other, Team)?.team;
      if (mine === undefined || theirs === undefined) return false;
      if ((f.otherTeam === 'enemy') !== (mine !== theirs)) return false;
    }
    return true;
  }
}
