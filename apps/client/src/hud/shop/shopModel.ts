import { resolvePurchase, type ItemDef, type ItemId, type StatusDef } from '@arena/shared';
import { describeModifier } from '../describe';

/** One shop card, derived from data and the own hero's slots and gold. */
export interface ShopCard {
  readonly id: ItemId;
  readonly name: string;
  readonly category: ItemDef['shopCategory'];
  readonly tier: ItemDef['tier'];
  /** List price. */
  readonly cost: number;
  /** What a buy costs now (recipes: owned components are deducted) — the server's rule (shared). */
  readonly price: number;
  readonly affordable: boolean;
  readonly disabledReason: 'gold' | 'slots' | null;
  /** Tooltip lines: modifiers, then the passive. */
  readonly lines: readonly string[];
}

/**
 * Pure shop view (no DOM): the effective price comes from the shared `resolvePurchase`, so the client shows
 * exactly what the server will charge, and the reason a card is disabled matches the server's rejection.
 */
export function shopView(
  items: readonly ItemDef[],
  slots: readonly (ItemId | null)[],
  gold: number,
  item: (id: ItemId) => ItemDef,
  status: (id: string) => StatusDef | undefined,
): ShopCard[] {
  return items.map((def) => {
    const plan = resolvePurchase(slots, def, item);
    const price = plan.ok ? plan.price : def.cost;
    const disabledReason = !plan.ok ? 'slots' : gold < price ? 'gold' : null;
    const lines = (def.modifiers ?? []).map(describeModifier);
    const passive = def.passive !== undefined ? status(def.passive) : undefined;
    if (passive) lines.push(passive.description ? `${passive.name}: ${passive.description}` : passive.name);
    return { id: def.id, name: def.name, category: def.shopCategory, tier: def.tier, cost: def.cost, price, affordable: disabledReason === null, disabledReason, lines };
  });
}
