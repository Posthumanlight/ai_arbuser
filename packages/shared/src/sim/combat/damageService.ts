import type { EntityId, World } from '../../ecs';
import type { DamageType } from '../../data/combat';
import { Dying, Health, UnitKind } from '../components/core';
import { formatOrigin, formatTrace, type EffectContext } from '../effects/context';
import type { EventSink } from '../events';
import type { Rng } from '../rng';
import type { ReadonlyStats } from '../stats/statService';
import { statIndex } from '../stats/stats';
import type { TriggerFirer } from '../triggers/triggerIndex';
import { isActive } from './life';
import { mitigate } from './mitigate';

const CRIT_CHANCE = statIndex('critChance');
const CRIT_MULT = statIndex('critMultiplier');
const DAMAGE_AMP = statIndex('damageAmp');

/**
 * The only code path that reduces HP (combat.md). Order: amount → crit (attacks only) → source amp and
 * target reduction → armor / magic resist → hp. The first hit that takes a unit to 0 marks it `Dying`
 * (killer = its source, cause = the context); later hits in the same tick do nothing.
 * It is also the single fire point of `onDamageDealt`, `onAttackHit` and `onDamageTaken` (triggers.md).
 */
export class DamageService {
  constructor(
    private readonly world: World,
    private readonly stats: ReadonlyStats,
    private readonly events: EventSink,
    private readonly triggers: TriggerFirer,
  ) {}

  /** Applies one hit from `ctx.source` (stats from `ctx.sourceStats`); returns the HP actually removed. */
  apply(ctx: EffectContext, target: EntityId, amount: number, type: DamageType, isAttack: boolean, rng: Rng): number {
    const health = this.world.get(target, Health);
    if (!health || health.hp <= 0 || !isActive(this.world, target) || !(amount > 0)) return 0;
    const source = ctx.source;
    const sourceStats = ctx.sourceStats;
    let a = amount;
    let crit = false;
    const chance = sourceStats[CRIT_CHANCE]!;
    if (isAttack && chance > 0 && rng.next() < chance) {
      crit = true;
      a *= Math.max(1, sourceStats[CRIT_MULT]!);
    }
    a *= (1 + sourceStats[DAMAGE_AMP]!) * (1 - this.stats.get(target, 'damageReduction'));
    if (type === 'physical') a *= mitigate(this.stats.get(target, 'armor'));
    else if (type === 'magic') a *= mitigate(this.stats.get(target, 'magicResist'));
    const removed = Math.min(a, health.hp);
    health.hp -= removed;
    this.events.emit({ type: 'damageDealt', source, target, targetKind: this.world.get(target, UnitKind)?.kind ?? 'creep', amount: removed, damageType: type, crit, origin: formatOrigin(ctx.origin), trace: formatTrace(ctx.trace) });
    if (health.hp <= 0) {
      health.hp = 0;
      this.world.add(target, Dying, { killer: source, cause: ctx });
    }
    if (removed > 0) {
      const info = { damageType: type, isAttack };
      this.triggers.fire('onDamageDealt', source, target, ctx, info);
      if (isAttack) this.triggers.fire('onAttackHit', source, target, ctx, info);
      this.triggers.fire('onDamageTaken', target, source, ctx, info);
    }
    return removed;
  }
}
