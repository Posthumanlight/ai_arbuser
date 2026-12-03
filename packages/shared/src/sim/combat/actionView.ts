import { defineComponent, type EntityId, type World } from '../../ecs';

export const ACTION_NONE = 0;
export const ACTION_ATTACK = 1;
export const ACTION_CAST = 2;
export type ActionKind = typeof ACTION_NONE | typeof ACTION_ATTACK | typeof ACTION_CAST;

/** Sequence counter wraps at this value + 1 (u8 on the wire). */
const SEQ_MASK = 0xff;

/**
 * What a unit is doing right now, for the client's animation (rendering-animation.md): the state it needs to
 * pick, time and resume a clip without events.
 * - `action`: none / attack windup (or recovery, until the next swing or a cancel) / cast.
 * - `slot`: index in CASTABLE_SLOTS for a cast, 0 for an attack.
 * - `seq`: bumped on every new action (wraps 255 → 0), so two identical back-to-back actions are distinct.
 * - `startTick` / `hitTick`: fractional sim ticks (exact in the sim, f32 on the wire). An attack hits at
 *   `hitTick` (end of the windup); a cast is instant, so both are the cast tick.
 */
export interface ActionViewData {
  action: ActionKind;
  slot: number;
  seq: number;
  startTick: number;
  hitTick: number;
}

export const ActionView = defineComponent<ActionViewData>('actionView', {
  sync: { fields: { action: 'u8', slot: 'u8', seq: 'u8', startTick: 'f32', hitTick: 'f32' } },
});

export function createActionView(): ActionViewData {
  return { action: ACTION_NONE, slot: 0, seq: 0, startTick: 0, hitTick: 0 };
}

/** Starts an action (the only writer besides `clearAction`); no-op for a unit without an ActionView. */
export function setAction(world: World, e: EntityId, kind: ActionKind, slot: number, startTick: number, hitTick: number): void {
  const v = world.get(e, ActionView);
  if (!v) return;
  v.action = kind;
  v.slot = slot;
  v.seq = (v.seq + 1) & SEQ_MASK;
  v.startTick = startTick;
  v.hitTick = hitTick;
}

/** Ends the action view (a cancelled windup, death). Keeps `seq`. */
export function clearAction(world: World, e: EntityId): void {
  const v = world.get(e, ActionView);
  if (v) v.action = ACTION_NONE;
}
