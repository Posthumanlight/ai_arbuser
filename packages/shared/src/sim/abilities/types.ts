import type { Scalar } from '../../data/scalar';
import type { EffectDef } from '../effects/types';
import type { TargetFilter } from '../targeting/types';

/** Hero slots P (passive), Q, W, E, R. M4 uses Q only. */
export type AbilitySlot = 'P' | 'Q' | 'W' | 'E' | 'R';
export const ABILITY_SLOTS: readonly AbilitySlot[] = ['P', 'Q', 'W', 'E', 'R'];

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
