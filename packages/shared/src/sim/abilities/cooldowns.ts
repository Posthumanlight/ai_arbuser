import type { EntityId, World } from '../../ecs';
import { AbilityCooldowns, AbilitySet, slotPrefix, type AbilityCooldownsData } from './abilitySet';
import { ABILITY_SLOTS, type AbilitySlot } from './types';

/**
 * The one cooldown accessor by slot (abilities.md): reads and writes a slot's cooldown on the server's
 * `AbilitySet` and keeps the synced `AbilityCooldowns` view in step. CastSystem (start) and the
 * `reduceCooldown` effect go through it; only this file knows which slots the view carries.
 */

/** Tick the slot is ready again; undefined when `e` has no such slot. */
export function slotReadyAt(world: World, e: EntityId, slot: AbilitySlot): number | undefined {
  return world.get(e, AbilitySet)?.slots[slot]?.readyAt;
}

/** Sets the slot's cooldown window (`startedAt` → `readyAt`); a missing slot is a no-op. */
export function setSlotCooldown(world: World, e: EntityId, slot: AbilitySlot, startedAt: number, readyAt: number): void {
  const state = world.get(e, AbilitySet)?.slots[slot];
  if (!state) return;
  state.startedAt = startedAt;
  state.readyAt = readyAt;
  syncView(world, e, slot, state.startedAt, state.readyAt);
}

/**
 * Ends the slot's cooldown `ticks` sooner, never before `now` (`readyAt = max(now, readyAt − ticks)`).
 * A slot that is already ready (or missing) is left alone. Returns whether anything changed.
 */
export function reduceSlotCooldown(world: World, e: EntityId, slot: AbilitySlot, ticks: number, now: number): boolean {
  const state = world.get(e, AbilitySet)?.slots[slot];
  if (!state || state.readyAt <= now || !(ticks > 0)) return false;
  state.readyAt = Math.max(now, state.readyAt - ticks);
  syncView(world, e, slot, state.startedAt, state.readyAt);
  return true;
}

/** The initial synced view: each slot's ability id (empty when the unit has none there) and no cooldown running. */
export function createCooldownView(abilities: Partial<Record<AbilitySlot, string>>): AbilityCooldownsData {
  const view: Record<string, string | number> = {};
  for (const s of ABILITY_SLOTS) {
    const k = slotPrefix(s);
    view[`${k}Id`] = abilities[s] ?? '';
    view[`${k}ReadyAt`] = 0;
    view[`${k}StartedAt`] = 0;
  }
  return view as AbilityCooldownsData;
}

/** Mirrors a slot's cooldown window into the synced view (every slot of ABILITY_SLOTS is carried). */
function syncView(world: World, e: EntityId, slot: AbilitySlot, startedAt: number, readyAt: number): void {
  const view = world.get(e, AbilityCooldowns);
  if (!view) return;
  const k = slotPrefix(slot);
  view[`${k}StartedAt`] = startedAt;
  view[`${k}ReadyAt`] = readyAt;
}
