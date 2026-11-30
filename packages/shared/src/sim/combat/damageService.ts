import type { EntityId, World } from '../../ecs';
import type { DamageType } from '../../data/combat';
import { Dying, Health } from '../components/core';
import type { EventSink } from '../events';
import type { Rng } from '../rng';
import type { ReadonlyStats } from '../stats/statService';
import { statIndex } from '../stats/stats';
import { isActive } from './life';
import { mitigate } from './mitigate';

const CRIT_CHANCE = statIndex('critChance');
const CRIT_MULT = statIndex('critMultiplier');
const DAMAGE_AMP = statIndex('damageAmp');

/**
 * The only code path that reduces HP (combat.md). Order: amount → crit (attacks only) → source amp and
 * target reduction → armor / magic resist → hp. The first hit that takes a unit to 0 marks it `Dying`
 * (killer = its source); later hits in the same tick do nothing.
 */
export class DamageService {
  constructor(
    private readonly world: World,
    private readonly stats: ReadonlyStats,
    private readonly events: EventSink,
  ) {}

  /** Applies one hit; returns the HP actually removed (0 when the target can't take damage). */
  apply(source: EntityId, sourceStats: Float32Array, target: EntityId, amount: number, type: DamageType, isAttack: boolean, rng: Rng): number {
    const health = this.world.get(target, Health);
    if (!health || health.hp <= 0 || !isActive(this.world, target) || !(amount > 0)) return 0;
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
    this.events.emit({ type: 'damageDealt', source, target, amount: removed, damageType: type, crit });
    if (health.hp <= 0) {
      health.hp = 0;
      this.world.add(target, Dying, { killer: source });
    }
    return removed;
  }
}
