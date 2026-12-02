import { defineComponent } from '../../ecs';
import type { EffectContext } from '../effects/context';
import { ABILITY_SLOTS, type AbilitySlot } from './types';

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

type SlotPrefix = Lowercase<AbilitySlot>;

/** Synced cooldown view of every ability slot (`qId`, `qReadyAt`, `qStartedAt`, `wId`, ...), for the HUD sweep and button state. */
export type AbilityCooldownsData = { [K in SlotPrefix as `${K}Id`]: string } & { [K in SlotPrefix as `${K}ReadyAt` | `${K}StartedAt`]: number };

/** The wire fields of {@link AbilityCooldownsData}, one triple per entry of ABILITY_SLOTS (lowercase slot prefix). */
export function slotFields(): { readonly [K in keyof AbilityCooldownsData]: 'str' | 'u32' } {
  const fields: Record<string, 'str' | 'u32'> = {};
  for (const s of ABILITY_SLOTS) {
    const k = slotPrefix(s);
    fields[`${k}Id`] = 'str';
    fields[`${k}ReadyAt`] = 'u32';
    fields[`${k}StartedAt`] = 'u32';
  }
  return fields as { readonly [K in keyof AbilityCooldownsData]: 'str' | 'u32' };
}

/** The synced field of `slot` for `part` (`slotField('W', 'ReadyAt')` -> `'wReadyAt'`); the one slot -> field mapping. */
export function slotField<S extends AbilitySlot, F extends 'Id' | 'ReadyAt' | 'StartedAt'>(slot: S, part: F): `${Lowercase<S>}${F}` {
  return `${slotPrefix(slot)}${part}` as `${Lowercase<S>}${F}`;
}

/** The lowercase field prefix of a slot (`'Q'` -> `'q'`). */
export function slotPrefix(slot: AbilitySlot): SlotPrefix {
  return slot.toLowerCase() as SlotPrefix;
}

/** The synced view of a unit's ability slots; the one accessor that writes it is `cooldowns.ts`. */
export const AbilityCooldowns = defineComponent<AbilityCooldownsData>('abilityCooldowns', {
  sync: { fields: slotFields() },
});
