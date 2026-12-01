import type { EntityId } from '../../ecs';
import type { SimContext, System } from '../context';
import { Wallet } from '../economy/wallet';
import type { Intent } from '../intents/types';
import { getSlot, Inventory, inventorySlots } from './inventory';
import { resolvePurchase } from './resolvePurchase';

/** Why the shop refused (shopRejected). */
export type ShopRejection = 'closed' | 'gold' | 'slots' | 'unknownItem' | 'emptySlot';

type ShopIntent = Extract<Intent, { type: 'buyItem' | 'sellItem' }>;

/** Buy/sell orders received this tick (filled by IntentIngestSystem, drained by ShopSystem). */
export class ShopRequests {
  readonly units: EntityId[] = [];
  readonly intents: ShopIntent[] = [];

  push(unit: EntityId, intent: ShopIntent): void {
    this.units.push(unit);
    this.intents.push(intent);
  }

  clear(): void {
    this.units.length = 0;
    this.intents.length = 0;
  }
}

/**
 * Phase `casting`: validates and applies shop orders in arrival order (items-inventory.md). The only
 * writer of Inventory and the only gold spender. Rules (open, sell ratio) are injected (ShopRules).
 */
export function createShopSystem(): System {
  const reject = (ctx: SimContext, unit: EntityId, reason: ShopRejection): void => {
    ctx.events.emit({ type: 'shopRejected', unit, reason });
  };

  return {
    name: 'ShopSystem',
    phase: 'casting',
    run(world, ctx) {
      const req = ctx.services.shopRequests;
      const items = ctx.services.items;
      const rules = ctx.services.shopRules;
      for (let i = 0; i < req.units.length; i++) {
        const hero = req.units[i]!;
        const order = req.intents[i]!;
        const inv = world.get(hero, Inventory);
        const wallet = world.get(hero, Wallet);
        if (!inv || !wallet) continue; // only heroes trade
        if (!rules.isOpen(hero)) {
          reject(ctx, hero, 'closed');
          continue;
        }
        if (order.type === 'buyItem') {
          const def = ctx.data.findItem(order.itemId);
          if (!def) {
            reject(ctx, hero, 'unknownItem');
            continue;
          }
          const plan = resolvePurchase(inventorySlots(inv), def, (id) => ctx.data.item(id));
          if (!plan.ok) {
            reject(ctx, hero, plan.reason);
            continue;
          }
          if (wallet.gold < plan.price) {
            reject(ctx, hero, 'gold');
            continue;
          }
          wallet.gold -= plan.price;
          for (const s of plan.consume) items.remove(hero, s, ctx.data.item(getSlot(inv, s)!));
          items.add(hero, plan.slot, def, ctx.tick);
          ctx.events.emit({ type: 'itemBought', unit: hero, itemId: def.id, slot: plan.slot, price: plan.price });
        } else {
          const id = getSlot(inv, order.slot);
          if (id === null) {
            reject(ctx, hero, 'emptySlot');
            continue;
          }
          const def = ctx.data.item(id);
          const refund = Math.floor(def.cost * rules.sellRatio());
          items.remove(hero, order.slot, def);
          ctx.services.rewards.grantGold(hero, refund, 'sell');
          ctx.events.emit({ type: 'itemSold', unit: hero, itemId: id, slot: order.slot, refund });
        }
      }
      req.clear();
    },
  };
}
