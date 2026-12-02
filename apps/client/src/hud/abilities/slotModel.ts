import { slotField, type AbilityCooldownsData, type AbilityDef, type AbilitySlot, type TargetingDef } from '@arena/shared';
import { cooldownFraction } from '../cooldown';

/** What one ability button shows (pure; read from the synced `abilityCooldowns` each frame). */
export interface SlotView {
  /** The ability in the slot (synced `{s}Id`), or null for an empty slot (the button is hidden). */
  readonly id: string | null;
  /** Below the ability's unlock level (team level): a lock overlay, presses do nothing. */
  readonly locked: boolean;
  /** Team level the ability unlocks at (1 when it has none). */
  readonly unlockLevel: number;
  /** Cooldown remaining, 1 just cast → 0 ready (the radial sweep). */
  readonly cooldownFrac: number;
  /** How the button aims (controls-ux.md): drag distance (`point`), drag direction (`direction`), none (instant). */
  readonly kind: TargetingDef['kind'];
}

/**
 * The button model for `slot`: the synced id and cooldown of that slot (fields generated from the slot
 * table, `slotField`), the lock from the def's `unlockLevel` against the own team level, and the aim kind.
 * `def` is the ability the synced id names (undefined: empty slot, or an id this client doesn't know).
 */
export function slotView(cooldowns: Partial<AbilityCooldownsData> | undefined, slot: AbilitySlot, tick: number, level: number, def: AbilityDef | undefined): SlotView {
  const synced = cooldowns?.[slotField(slot, 'Id')];
  const id = typeof synced === 'string' && synced !== '' ? synced : null;
  if (id === null || def === undefined) return { id: null, locked: false, unlockLevel: 1, cooldownFrac: 0, kind: 'none' };
  const unlockLevel = def.unlockLevel ?? 1;
  return {
    id,
    locked: level < unlockLevel,
    unlockLevel,
    cooldownFrac: cooldownFraction(cooldowns?.[slotField(slot, 'ReadyAt')] ?? 0, cooldowns?.[slotField(slot, 'StartedAt')] ?? 0, tick),
    kind: def.targeting.kind,
  };
}
