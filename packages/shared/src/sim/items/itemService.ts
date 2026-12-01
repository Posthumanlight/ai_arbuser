import type { EntityId, World } from '../../ecs';
import type { DataRegistry } from '../../data/registry';
import type { ItemDef } from '../../data/items/types';
import { createEffectContext, unitLevel } from '../effects/context';
import type { LevelSource, StatService } from '../stats/statService';
import type { StatusService } from '../status/statusService';
import { Inventory, inventorySlots, setSlot } from './inventory';

/** The modifier source of an item in a slot (traceable in the stat panel). */
export const itemModSource = (slot: number, itemId: string): string => `item:${slot}:${itemId}`;

/**
 * What holding an item means (items-inventory.md): its modifiers (source `item:<slot>:<id>`) and its
 * passive status. A passive is applied once however many held items grant it, and removed with the last
 * one (counted from the inventory itself, so it can't drift). Ownership rules live in ShopSystem.
 */
export class ItemService {
  constructor(
    private readonly world: World,
    private readonly data: DataRegistry,
    private readonly stats: StatService,
    private readonly statuses: StatusService,
    private readonly levels: LevelSource,
  ) {}

  /** Puts `def` into `slot` and applies it. */
  add(hero: EntityId, slot: number, def: ItemDef, tick: number): void {
    const inventory = this.world.getOrThrow(hero, Inventory);
    setSlot(inventory, slot, def.id);
    const src = itemModSource(slot, def.id);
    for (const m of def.modifiers ?? []) this.stats.addModifier(hero, { stat: m.stat, op: m.op, value: m.value, source: src });
    if (def.passive !== undefined && this.holders(hero, def.passive) === 1) {
      const ctx = createEffectContext(this.world, this.stats, hero, { kind: 'item', id: def.id }, unitLevel(this.world, this.levels, hero));
      this.statuses.apply(hero, def.passive, ctx, tick);
    }
  }

  /** Empties `slot` (holding `def`) and reverses it. */
  remove(hero: EntityId, slot: number, def: ItemDef): void {
    setSlot(this.world.getOrThrow(hero, Inventory), slot, null);
    this.stats.removeBySource(hero, itemModSource(slot, def.id));
    if (def.passive !== undefined && this.holders(hero, def.passive) === 0) this.statuses.removeStatus(hero, def.passive, 'removed');
  }

  /** Held items granting `passive`. */
  private holders(hero: EntityId, passive: string): number {
    let n = 0;
    for (const id of inventorySlots(this.world.getOrThrow(hero, Inventory))) if (id !== null && this.data.item(id).passive === passive) n++;
    return n;
  }
}
