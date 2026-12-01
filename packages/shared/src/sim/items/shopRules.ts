import type { EntityId } from '../../ecs';
import { ECONOMY } from '../../data/economy';

/**
 * When and how the shop trades (DIP): the match director swaps the M5 always-open demo rule for
 * "Prep, or spectating a duel" (items-inventory.md).
 */
export interface ShopRules {
  isOpen(hero: EntityId): boolean;
  /** Refund fraction on sale: floor(cost × ratio). */
  sellRatio(): number;
}

/** M5 demo rule (owner decision 2026-11-30): always open; sell ratio from data. */
export const alwaysOpenShop: ShopRules = {
  isOpen: () => true,
  sellRatio: () => ECONOMY.sellRatio,
};
