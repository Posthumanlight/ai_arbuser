/** Gold and shop tuning (items-inventory.md, progression.md). Draft values. */
export const ECONOMY = {
  /** Inventory slots per hero (the synced Inventory has at most INVENTORY_SYNC_FIELDS). */
  inventorySlots: 6,
  /** Selling refunds floor(cost × sellRatio). */
  sellRatio: 0.6,
  /** Most components an advanced item may list. */
  maxComponents: 3,
  /** `debug:gold` grant (dev only). */
  debugGold: 500,
} as const;
