import type { EntityId, World } from '../../ecs';
import { Health } from '../components/core';
import { formatOrigin, formatTrace, type EffectContext } from '../effects/context';
import type { EventSink } from '../events';
import type { ReadonlyStats } from '../stats/statService';
import { isAliveNow } from './life';

/**
 * The only code path that increases HP (combat.md; regeneration is the one other writer, a per-tick
 * stat-driven refill). Capped at `maxHp`. A dead or dying target, a non-finite or non-positive amount and a
 * full-health target heal nothing and emit nothing.
 */
export class HealService {
  constructor(
    private readonly world: World,
    private readonly stats: ReadonlyStats,
    private readonly events: EventSink,
  ) {}

  /** Heals `target` by up to `amount` for `ctx.source`; returns the HP actually restored. */
  apply(ctx: EffectContext, target: EntityId, amount: number): number {
    if (!(amount > 0) || !Number.isFinite(amount)) return 0;
    const health = this.world.get(target, Health);
    if (!health || !isAliveNow(this.world, target)) return 0;
    const missing = this.stats.get(target, 'maxHp') - health.hp;
    const restored = Math.min(amount, missing);
    if (!(restored > 0)) return 0;
    health.hp += restored;
    this.events.emit({ type: 'healed', source: ctx.source, target, amount: restored, origin: formatOrigin(ctx.origin), trace: formatTrace(ctx.trace) });
    return restored;
  }
}
