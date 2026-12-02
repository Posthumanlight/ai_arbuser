import type { Scalar } from '../../data/scalar';
import type { EffectDef } from '../effects/types';
import type { TargetFilter } from '../targeting/types';

/** Hero slots P (passive), Q, W, E, R. */
export type AbilitySlot = 'P' | 'Q' | 'W' | 'E' | 'R';
export const ABILITY_SLOTS: readonly AbilitySlot[] = ['P', 'Q', 'W', 'E', 'R'];

/**
 * The slots a cast may name (and that have a cooldown): every slot but the passive P. A passive is a permanent
 * status (`UnitDef.passives`), never cast: parseCast drops a P cast, validateCast rejects it, the registry
 * refuses an ability in P and `reduceCooldown` on P.
 */
export const CASTABLE_SLOTS: readonly AbilitySlot[] = ABILITY_SLOTS.filter((s) => s !== 'P');
const CASTABLE: ReadonlySet<string> = new Set(CASTABLE_SLOTS);

/** Whether `slot` (any string, e.g. client input) is a castable slot. */
export function isCastableSlot(slot: string): slot is AbilitySlot {
  return CASTABLE.has(slot);
}

export type TargetingDef =
  | { readonly kind: 'none' }
  | { readonly kind: 'direction' }
  | { readonly kind: 'point' }
  | { readonly kind: 'unit'; readonly filter: TargetFilter };

/** Abilities own when and at what (targeting, cost, cooldown, cast time); effects own what happens (abilities.md). */
export interface AbilityDef {
  readonly id: string;
  readonly targeting: TargetingDef;
  readonly range: Scalar;
  /** A hero-specific resource cost (ADR 0014); omitted = free (cooldown-limited). `resource` names a ResourceDef the caster declares. */
  readonly cost?: { readonly resource: string; readonly amount: Scalar };
  /** Seconds; abilityHaste applies: `ticks × 100 / (100 + haste)`. */
  readonly cooldown: Scalar;
  /** Seconds; 0 or omitted = instant. */
  readonly castTime?: number;
  /** Team level required; default 1. */
  readonly unlockLevel?: number;
  readonly effects: readonly EffectDef[];
}
