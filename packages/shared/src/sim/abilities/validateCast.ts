import { evaluateScalar } from '../../data/scalar';
import type { StatKey } from '../stats/stats';
import { isCastableSlot, type AbilityDef, type AbilitySlot } from './types';

export type CastRejection = 'noAbility' | 'dead' | 'locked' | 'cooldown' | 'resource' | 'busy';

/** What the cast rules read about a caster (ISP): the server builds it from the world, the HUD from the mirror. */
export interface CastView {
  readonly active: boolean;
  /** Team level (heroes) or 1. */
  readonly level: number;
  /** Whether the caster holds `amount` of hero resource `id` (ADR 0014). */
  canPay(id: string, amount: number): boolean;
  ability(slot: AbilitySlot): AbilityDef | undefined;
  /** Tick the slot is ready again (undefined: no such slot). */
  readyAt(slot: AbilitySlot): number | undefined;
  stat(k: StatKey): number;
  /** A cast time or a forced motion (dash) is in progress: no new cast starts until it ends. */
  readonly busy: boolean;
}

/**
 * The shared cast rules (abilities.md), in order: a castable slot (never the passive P) holding an ability, alive,
 * unlocked, off cooldown, can pay the resource cost, not busy. Null = castable.
 */
export function validateCast(view: CastView, slot: AbilitySlot, tick: number): CastRejection | null {
  const ability = isCastableSlot(slot) ? view.ability(slot) : undefined;
  if (!ability) return 'noAbility';
  if (!view.active) return 'dead';
  if (view.level < (ability.unlockLevel ?? 1)) return 'locked';
  if ((view.readyAt(slot) ?? 0) > tick) return 'cooldown';
  if (ability.cost) {
    const amount = evaluateScalar(ability.cost.amount, view.level, (k) => view.stat(k));
    if (amount > 0 && !view.canPay(ability.cost.resource, amount)) return 'resource';
  }
  if (view.busy) return 'busy';
  return null;
}
