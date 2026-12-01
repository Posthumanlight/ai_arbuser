import type { ModOp } from '../../sim/stats/modifiers';
import type { StatKey } from '../../sim/stats/stats';
import type { StatusId } from '../statuses/types';

export type ItemId = string;

/**
 * An item is a bundle of existing mechanics (items-inventory.md): stat modifiers plus an optional
 * permanent passive status (whose triggers do the rest). Item code never names an item id.
 */
export interface ItemDef {
  readonly id: ItemId;
  /** Player-facing name. */
  readonly name: string;
  readonly tier: 'component' | 'advanced';
  /** Total cost; an advanced item's recipe cost is `cost − Σ component costs`. */
  readonly cost: number;
  /** Advanced only: consumed from the inventory on purchase (at most ECONOMY.maxComponents). */
  readonly components?: readonly ItemId[];
  /** Added while held, source `item:<slot>:<itemId>`. */
  readonly modifiers?: readonly { readonly stat: StatKey; readonly op: ModOp; readonly value: number }[];
  /** A permanent status applied while held (once, however many held items grant it). */
  readonly passive?: StatusId;
  readonly shopCategory: 'attack' | 'magic' | 'defense' | 'utility';
  readonly visual: { readonly icon: string };
}
