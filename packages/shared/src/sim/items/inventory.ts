import { defineComponent } from '../../ecs';
import { ECONOMY } from '../../data/economy';
import type { ItemId } from '../../data/items/types';

/** Synced slot fields (sync specs are fixed field sets). The registry checks ECONOMY.inventorySlots fits. */
export const SLOT_KEYS = ['s0', 's1', 's2', 's3', 's4', 's5'] as const;
export const INVENTORY_SYNC_FIELDS = SLOT_KEYS.length;
type SlotKey = (typeof SLOT_KEYS)[number];

/** A hero's item slots: item id per slot, '' = empty. */
export type InventoryData = Record<SlotKey, string>;

export const Inventory = defineComponent<InventoryData>('inventory', {
  sync: { fields: { s0: 'str', s1: 'str', s2: 'str', s3: 'str', s4: 'str', s5: 'str' } },
});

export function emptyInventory(): InventoryData {
  return { s0: '', s1: '', s2: '', s3: '', s4: '', s5: '' };
}

/** True for a slot index the inventory uses (0 ≤ i < ECONOMY.inventorySlots). */
export function isSlotIndex(i: number): boolean {
  return Number.isInteger(i) && i >= 0 && i < ECONOMY.inventorySlots;
}

export function getSlot(inv: Readonly<InventoryData>, i: number): ItemId | null {
  if (!isSlotIndex(i)) return null;
  const v = inv[SLOT_KEYS[i]!];
  return v === '' ? null : v;
}

export function setSlot(inv: InventoryData, i: number, id: ItemId | null): void {
  if (!isSlotIndex(i)) throw new Error(`inventory slot ${i} out of range`);
  inv[SLOT_KEYS[i]!] = id ?? '';
}

/** The used slots in order (null = empty); a fresh array. */
export function inventorySlots(inv: Readonly<InventoryData>): (ItemId | null)[] {
  const out: (ItemId | null)[] = [];
  for (let i = 0; i < ECONOMY.inventorySlots; i++) out.push(getSlot(inv, i));
  return out;
}
