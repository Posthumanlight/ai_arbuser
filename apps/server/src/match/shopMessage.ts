import { ITEM_DEFS, isSlotIndex } from '@arena/shared';

const KNOWN_ITEMS: ReadonlySet<string> = new Set(ITEM_DEFS.map((d) => d.id));
/** Longer than any item id; bounds what a client can make the server look up. */
const MAX_ITEM_ID_LENGTH = 64;

/**
 * Validates a `buy` message (`{ itemId }`): a known item id. Returns null otherwise: the room drops it
 * (counted) and the sender stays connected. Shop rules (gold, slots, open) are the sim's job.
 */
export function parseBuy(raw: unknown): { itemId: string } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { itemId } = raw as { itemId?: unknown };
  if (typeof itemId !== 'string' || itemId.length > MAX_ITEM_ID_LENGTH || !KNOWN_ITEMS.has(itemId)) return null;
  return { itemId };
}

/** Validates a `sell` message (`{ slot }`): an integer inventory slot index. */
export function parseSell(raw: unknown): { slot: number } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { slot } = raw as { slot?: unknown };
  if (typeof slot !== 'number' || !isSlotIndex(slot)) return null;
  return { slot };
}
