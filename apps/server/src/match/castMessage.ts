import { ABILITY_SLOTS, MOVE_INPUT_FIELDS, type AbilitySlot } from '@arena/shared';

const SLOTS: ReadonlySet<string> = new Set(ABILITY_SLOTS);
const [MIN, MAX] = MOVE_INPUT_FIELDS.tx;

/**
 * Validates a `cast` message (`{ slot, x, y }`): a known ability slot and finite coordinates inside the
 * input range. Returns null otherwise: the room drops it (counted) and the sender stays connected.
 */
export function parseCast(raw: unknown): { slot: AbilitySlot; x: number; y: number } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { slot, x, y } = raw as { slot?: unknown; x?: unknown; y?: unknown };
  if (typeof slot !== 'string' || !SLOTS.has(slot)) return null;
  const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= MIN && v <= MAX;
  if (!ok(x) || !ok(y)) return null;
  return { slot: slot as AbilitySlot, x, y };
}
