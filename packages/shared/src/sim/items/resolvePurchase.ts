import type { ItemDef, ItemId } from '../../data/items/types';

export type PurchasePlan = { readonly ok: true; readonly price: number; readonly consume: readonly number[]; readonly slot: number } | { readonly ok: false; readonly reason: 'slots' };

/**
 * Recipe resolution (items-inventory.md), pure and shared by server and client (the shop shows the same
 * price the server charges):
 * - each listed component is taken from the lowest unused slot holding it; a missing component is built
 *   from its own components recursively
 * - price = cost − Σ costs of the consumed items
 * - the item lands in the lowest slot that is empty or freed by consumption; none → `slots`
 */
export function resolvePurchase(slots: readonly (ItemId | null)[], def: ItemDef, item: (id: ItemId) => ItemDef): PurchasePlan {
  const used = new Set<number>();
  let saved = 0;
  const take = (id: ItemId): void => {
    for (let i = 0; i < slots.length; i++) {
      if (!used.has(i) && slots[i] === id) {
        used.add(i);
        saved += item(id).cost;
        return;
      }
    }
    for (const sub of item(id).components ?? []) take(sub);
  };
  for (const c of def.components ?? []) take(c);
  const consume = [...used].sort((a, b) => a - b);
  let slot = -1;
  for (let i = 0; i < slots.length; i++) {
    if (slots[i] === null || used.has(i)) {
      slot = i;
      break;
    }
  }
  if (slot < 0) return { ok: false, reason: 'slots' };
  return { ok: true, price: def.cost - saved, consume, slot };
}
