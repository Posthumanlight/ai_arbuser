import { defineComponent } from '../../ecs';
import type { EffectContext } from '../effects/context';
import type { AbilitySlot } from './types';

export interface AbilitySlotState {
  readonly abilityId: string;
  /** Tick the ability is ready again. */
  readyAt: number;
  /** Tick its last cooldown started (for the HUD sweep). */
  startedAt: number;
}

export interface AbilitySetData {
  readonly slots: Partial<Record<AbilitySlot, AbilitySlotState>>;
  /** The latest cast order this tick (CastSystem consumes it). */
  pending: { slot: AbilitySlot; x: number; y: number } | null;
  /** A cast with a cast time in progress: its effects run at `endsAt`. */
  casting: { slot: AbilitySlot; abilityId: string; endsAt: number; ctx: EffectContext } | null;
}

/** A unit's abilities per slot, with cooldown state (server only; the HUD reads AbilityCooldowns). */
export const AbilitySet = defineComponent<AbilitySetData>('abilitySet');

/** Synced view of the Q slot for the HUD (cooldown sweep, button state). Other slots join when used. */
export const AbilityCooldowns = defineComponent<{ qId: string; qReadyAt: number; qStartedAt: number }>('abilityCooldowns', {
  sync: { fields: { qId: 'str', qReadyAt: 'u32', qStartedAt: 'u32' } },
});
