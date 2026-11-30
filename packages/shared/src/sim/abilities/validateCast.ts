import { evaluateScalar } from '../../data/scalar';
import type { StatKey } from '../stats/stats';
import type { AbilityDef, AbilitySlot } from './types';

export type CastRejection = 'noAbility' | 'dead' | 'locked' | 'cooldown' | 'mana' | 'busy';

/** What the cast rules read about a caster (ISP): the server builds it from the world, the HUD from the mirror. */
export interface CastView {
  readonly active: boolean;
  /** Team level (heroes) or 1. */
  readonly level: number;
  readonly mana: number;
  ability(slot: AbilitySlot): AbilityDef | undefined;
  /** Tick the slot is ready again (undefined: no such slot). */
  readyAt(slot: AbilitySlot): number | undefined;
  stat(k: StatKey): number;
}

/** The shared cast rules (abilities.md), in order: has it, alive, unlocked, off cooldown, enough mana. Null = castable. */
export function validateCast(view: CastView, slot: AbilitySlot, tick: number): CastRejection | null {
  const ability = view.ability(slot);
  if (!ability) return 'noAbility';
  if (!view.active) return 'dead';
  if (view.level < (ability.unlockLevel ?? 1)) return 'locked';
  if ((view.readyAt(slot) ?? 0) > tick) return 'cooldown';
  const cost = ability.cost ? evaluateScalar(ability.cost, view.level, (k) => view.stat(k)) : 0;
  if (view.mana < cost) return 'mana';
  return null;
}
