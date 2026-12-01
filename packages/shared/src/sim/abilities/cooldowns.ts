import type { EntityId, World } from '../../ecs';
import { AbilityCooldowns, AbilitySet } from './abilitySet';
import type { AbilitySlot } from './types';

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

/** The synced view carries the Q slot only (until every slot is synced). */
function syncView(world: World, e: EntityId, slot: AbilitySlot, startedAt: number, readyAt: number): void {
  const view = world.get(e, AbilityCooldowns);
  if (!view || slot !== 'Q') return;
  view.qStartedAt = startedAt;
  view.qReadyAt = readyAt;
}
