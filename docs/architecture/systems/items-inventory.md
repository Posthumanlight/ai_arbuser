# Items and inventory

> **Phase:** `casting` (`ShopSystem` handles buy/sell intents; item actives go through `CastSystem`) · **Location:** `shared/src/sim/items/`
> **Rules:** [design/progression.md](../../design/progression.md#shop)

> **Status (M5):** built:
> - `Inventory` (6 slots, synced as flat fields `s0..s5`, '' = empty) and `Wallet` (synced `gold`) on heroes
> - pure `resolvePurchase` (recursive components, lowest empty-or-freed slot), shared by the server and the shop HUD
> - `ItemService` (modifiers with source `item:<slot>:<itemId>`; a passive is applied once however many held items grant it, counted from the inventory, and removed with the last one)
> - `ShopRules` (injected; M5 demo rule `alwaysOpenShop`) and `ShopSystem` (phase `casting`): buy/sell intents, gold through `RewardService`, events `itemBought`/`itemSold`/`shopRejected`
> - 7 draft items in `data/items/` (the Mana Prism was removed in M7, ADR 0014; the Codex is now Vital Crystal + Runed Warhammer + 400 recipe, +150 maxHp, +12 attackDamage, +15 abilityHaste), including the **Cinder Codex**: a data-only effect item (passive status → `onDamageDealt` trigger filtered to `originKind: 'ability'` → `status.cinder-burn`, 10% of the target's max HP per second for 5 s, `true` damage)
>
> A dead hero can shop (the shop is a menu; buy/sell intents skip the "dead take no orders" gate). *Planned:* `uniqueGroup`, item actives, undo, Prep-only rules from the match director.

## Purpose
Items are **bundles of existing mechanics**: stat modifiers, a passive status and an optional active ability. The item system only manages ownership, slots, gold and recipes. Everything an item *does* is reused from [stats](stats-modifiers.md), [statuses](status-effects.md), [triggers](triggers.md) and [abilities](abilities.md) (DRY).

## Components

| Component | Data | Synced |
|---|---|---|
| `Inventory` | `slots: (ItemSlot \| null)[6]`, `ItemSlot = { itemId, activeReadyAt? }` | yes |
| `Wallet` | `gold` | yes (`to: 'all'`, the scoreboard shows gold) |

## ItemDef

```ts
interface ItemDef {
  id: ItemId;
  tier: 'component' | 'advanced';       // no consumables (owner decision)
  cost: number;                         // total cost (advanced = components + recipe)
  components?: ItemId[];                // advanced only
  modifiers?: { stat: StatKey; op: ModOp; value: number }[];
  passive?: StatusId;                   // permanent status granted while held (triggers live there)
  uniqueGroup?: string;                 // planned: passives in the same group don't stack (M5: a passive status id is applied once)
  active?: AbilityId;                   // uses the full ability lifecycle (cooldown per item slot)
  shopCategory: 'attack' | 'magic' | 'defense' | 'utility';
  visual: { icon: IconId };
}
```

## Algorithm

**Buy** (`buyItem` intent):
1. Gate: `ShopSystem` asks the match director `isShopOpen(player)`. That is true in Prep and for spectating teams during PvP ([match-director](match-director.md)).
2. Recipe resolution, a pure function `resolvePurchase(inventory, def)`:
   - It consumes owned components (each component's own components count, recursively), and computes `price = def.cost − Σ consumed costs`.
   - It needs a free slot after consuming components.
3. Check `gold ≥ price`. Deduct, update slots, then `applyItem` for the new item and `removeItem` for each consumed one. Emit `itemBought`.

**Sell** (`sellItem`): refund `floor(cost × sellRatio)` (*draft 0.6*), `removeItem`, emit `itemSold`.

**`applyItem(e, slot, def)`:**
- Add modifiers with source `item:<slot>`.
- If `passive` is set and no other held item already grants that status, apply it (permanent). M5 counts holders from the inventory; `uniqueGroup` (several statuses sharing a group) comes later.
- **`removeItem`** reverses this (by source/instance), then re-checks the unique group in case another held item now provides that passive.

**Active use** (`useItem` intent): resolves to `def.active` (scaled by team level like any ability) and goes through the **same** `CastSystem` path. The cooldown is stored on the item slot (`activeReadyAt`). Items are never used up.

## Example items (*draft*, original)

| Item | Tier | Effect |
|---|---|---|
| **Swiftstep Greaves** | component | +0.6 moveSpeed |
| **Runed Warhammer** | component | +12 attackDamage |
| **Plated Vest** | component | +15 armor |
| **Arc Gauntlet** | advanced (Warhammer + …) | +25 attackDamage, +20% attackSpeed; passive: every 3rd hit deals bonus magic damage ([triggers example](triggers.md#examples)) |
| **Chrono Sigil** | advanced | +20 abilityHaste; active: reset the shortest current cooldown (`script` → candidate generic effect `reduceCooldowns`) |

With uncapped team levels, flat item stats lose value late. Advanced items may use **level-scaled modifiers** (a `Scalar` value evaluated on team level-up) (*draft*; decide during balancing).

## Events
Emits `itemBought`, `itemSold`, `goldGained` (sell refund, `reason: 'sell'`), `intentRejected` (shop closed / no gold / no slot).

## Extension points
- A new item is data only.
- A new item *behaviour* means a new effect type or trigger type in its own system, never item-specific code here.

## Tests
- `resolvePurchase` table: nested components, partial ownership, full inventory but components free a slot.
- Buying and selling restores the exact stats (no modifier leak). Unique passives don't double-apply, and are re-provided after selling one of two.
- Item active cooldown is independent per slot. The shop-closed rejection reason is surfaced.

## Open questions
- Undo a purchase within Prep at a full refund? (*draft: yes, until the next wave starts*)
- Should item actives share the ability-haste cooldown reduction? (*draft: no*)
