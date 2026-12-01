# Milestone 5: Items, shop, statuses and triggers

> **Goal:** heroes earn gold, buy and sell items in a shop, and items change them:
> - stat items through modifiers
> - one effect item, the **Cinder Codex**, through a passive status with a trigger
>
> Statuses and triggers become generic, data-driven systems. Items add no item-specific code.
>
> Design sources:
> - [items-inventory.md](../architecture/systems/items-inventory.md)
> - [status-effects.md](../architecture/systems/status-effects.md)
> - [triggers.md](../architecture/systems/triggers.md)
> - [progression.md](../architecture/systems/progression.md)
> - [ADR 0005](../adr/0005-data-driven-effect-pipeline.md)
>
> Task plan: [2026-11-30-m5-items.md](../superpowers/plans/2026-11-30-m5-items.md).

## Owner decisions (2026-11-30)
- **Items:** basic stat items, plus one item with an effect. When the holder's **ability** (not an auto-attack) damages an enemy, the enemy burns for **10% of its own max HP every second for 5 s** (50% in total).
- **Systems are DRY but modular:**
  - no hard-coded values
  - everything traceable, hookable and modifiable
- **Shop and gold:**
  - The shop is **always open** in this demo, behind a swappable shop-open rule. The match director will later make it "Prep only".
  - Chasers drop gold to their killer through a reward service.
  - A dev-only control grants 500 gold.
- **Scope:**
  - buy
  - sell, at a 60% refund
  - recipes: an advanced item uses your owned components and charges the difference
  - 6 inventory slots
- **UI:**
  - the first Preact HUD: a shop panel, opened by a button or B
  - a gold counter
  - a 6-slot inventory bar

  Touch-first, with targets of at least 44 px.

## Calls made (*my call*)
- **The burn's damage type is `true`.** One pulse removes exactly 10% of max HP. Switching to magic damage is a one-field data change.
  - Pulses land at +1 s … +5 s.
  - A new hit **refreshes** the burn: the expiry resets to 5 s and the pulse rhythm is kept.
  - It is tracked **per source**, and kill credit goes to the source.
- **`Scalar.targetRatios`** scales a value by the target's live final stats (here 0.10 × target `maxHp`). It is allowed only in damage amounts.
- **Item passives are reference-counted by status id.** The passive is applied once however many held items grant it, and removed with the last one. This stands in for `uniqueGroup` for now.
- **The `applyStatus` effect** has an explicit `to: 'target' | 'source'` (default `target`).
- **Traceability:**
  - Every `EffectContext` carries a `trace`, the chain of origins, for example `ability:ability.arc-bolt > trigger:item.cinder-codex > status:status.cinder-burn`.
  - `damageDealt` and `statusApplied` carry it.
  - Modifier sources are `item:<slot>:<itemId>` and `status:<instanceId>:<statusId>`.
  - The dev panel lists modifiers, statuses and the last traced hits.
- **Hooks:**
  - Trigger types `onDamageDealt`, `onDamageTaken`, `onAttackHit`, `onKill` and `onCast`, each with one fire point.
  - An injected `ShopRules`.
  - Observer events `goldGained`, `itemBought`, `itemSold`, `shopRejected`, `statusApplied`, `statusRemoved`.
- **Stacking policies:** `refresh`, `independent` and `ignore`. `stack` and `onMaxStacks` come with the first item that needs them.
- **Statuses aren't synced yet.** There is no burn icon or VFX; the burn shows as dropping HP and in the dev trace.
- **A dead hero can shop.**
- **Shop commands are hand-parsed `buy`/`sell` messages** queued into the next tick, as `cast` does (ADR 0011). They are not predicted.
- **Chaser bounty:** 25 gold to the last-hitter (*draft*). Sharing gold by radius comes with rounds.

## Scope
| Area | Deliverable |
|---|---|
| Data | `Scalar.targetRatios`, `ItemDef`, `StatusDef`, `TriggerDef`, `ApplyStatusEffect`, `economy.ts`, 8 items, 2 statuses, `bounty.gold`, registry validation |
| Statuses | `Statuses`, `StatusService` (policies, per source, modifiers, trigger registration), `StatusTickSystem`, the `applyStatus` handler, clearing on death |
| Triggers | `TriggerIndex` (filters, chance, internal cooldown, proc guard, depth). Fire points in `DamageService`, `CastSystem` and `DeathSystem`. |
| Trace | `EffectContext.trace`, `deriveContext`, `origin` + `trace` on `damageDealt` |
| Gold | `Wallet`, `RewardService` (the single XP/gold entry), bounty gold, `goldGained` |
| Items | `Inventory`, `resolvePurchase`, `ItemService`, `ShopRules` + `alwaysOpenShop`, `ShopSystem`, shop events |
| Net | `buy`/`sell` messages, synced `Wallet` and `Inventory`, `debug:gold`, debug payload with statuses and traces |
| Client | Preact HUD: store, `shopModel`, `ShopPanel`, `InventoryBar`, `GoldCounter`, B and the shop button, rejection toast, dev gold, dev trace |

## Draft numbers (source of truth: `packages/shared/src/data`)

| Item | Tier | Cost | Effect |
|---|---|---|---|
| Runed Warhammer | component | 350 | +12 attackDamage |
| Plated Vest | component | 300 | +15 armor |
| Swiftstep Greaves | component | 300 | +0.6 moveSpeed |
| Vital Crystal | component | 350 | +150 maxHp |
| Mana Prism | component | 300 | +200 maxMana, +2 manaRegen |
| Quickened Band | component | 300 | +15% attackSpeed (pctAdd) |
| Bastion Plate | advanced (Vest + Crystal + 250 recipe) | 900 | +30 armor, +300 maxHp |
| Cinder Codex | advanced (Prism + Crystal + 450 recipe) | 1100 | +250 maxMana, +150 maxHp, +15 abilityHaste. Passive *Cinderbrand*: an ability hit on an enemy burns it for 10% of its max HP every second for 5 s |

Other numbers:
- chaser bounty: 25 gold
- sell ratio: 0.6, refund `floor(cost × 0.6)`
- debug gold: 500
- inventory slots: 6

## Acceptance
1. **Data:**
   - `targetRatios` evaluates against the target.
   - The registry rejects bad items, statuses and effect trees, and the stock catalog validates.
2. **Statuses:**
   - Every policy behaves as specified, including `perSource`.
   - Pulse counts are exact.
   - Modifiers are added and removed by source without leaking.
   - Death clears non-permanent statuses.
3. **Triggers:**
   - Each type fires once per qualifying event, with the right target.
   - The filters work: `originKind`, team and damage type.
   - Chance and internal cooldown are deterministic.
   - There is no ping-pong.
   - Nothing fires after unregistering.
4. **Gold:**
   - A chaser kill pays 25 gold and 20 XP exactly once.
   - A burn kill pays the burn's source.
5. **Shop:**
   - Recipe prices are correct.
   - Buy then sell restores the exact stats.
   - Passive reference counting works.
   - Every rejection reason is surfaced.
6. **Cinder Codex:**
   - An Arc Bolt hit burns 10% of max HP at +1 … +5 s.
   - Auto-attacks never burn.
   - A new hit refreshes the burn.
   - Two holders' burns are independent.
   - Selling the Codex stops new burns.
   - Each burn hit is traced `ability > trigger > status`.
7. **Net:**
   - Buy and sell over messages update the synced gold and inventory.
   - A malformed message is dropped without a disconnect.
   - Debug gold is ignored without debug mode.
8. **Client:**
   - Shop, buy, sell and gold work with mouse (B and the button) and touch.
   - Effective prices match the server.
   - Opening the shop never moves the hero.
9. **Performance:**
   - The status + trigger cost with 100 burning chasers is reported.
   - The HUD adds no draw calls.
10. **Green suite:** `npm run typecheck && npm test && npm run lint && npm run e2e` pass.

## Results (2026-11-30)
- **Tests:** `npm test` passes (68 files, 418 tests, including the final-review fixes). `typecheck` and `lint` are clean, and the client builds.
- **E2E:** `npm run e2e` gives 19 passed and 19 skipped; every skip is device-specific. The new `shop.spec.ts` covers:
  - desktop: B opens the shop and buying Runed Warhammer spends 350 and adds 12 attack damage
  - desktop: after a Q hit with the Cinder Codex, the post keeps losing HP
  - mobile: tap the shop button, buy, tap a slot, sell for a 60% refund
- **Acceptance 1–8 and 10:** met by unit, scenario, server and e2e tests:
  - `registry.items.test`, `catalog.test`
  - `status.test`, `triggers.test`, `economy.test`
  - `resolvePurchase.test`, `shop.test`, `cinderCodex.scenario.test`
  - `shopNet.test`
  - `shopModel.test`, `store.test`
- **A bug found by the scenario test and fixed:** a bolt that killed its target still applied the burn. `Dying` is a deferred change, so within the effects phase the target still looked alive. Status application and trigger owners now use `isAliveNow` (also checks `hp > 0`).
- **Acceptance 9, performance:**
  - **Status and trigger cost:** the status → effects phases cost mean 0.073 ms, p95 0.33 ms. That's with 100 chasers kept alive and burning, and 5 Codex holders casting (`status.bench.ts`, report only).
  - **Combat cost:** mean 0.19 ms, p95 0.31 ms (unchanged).
  - **Movement bench:** mean 1.65 ms, p95 2.2–2.3 ms on this run, still over the 2 ms gate. That owner decision has been pending since M3.
  - **Draw calls:** 11 with about 41 units, on desktop and on Pixel 7 landscape with the shop open. The HUD is DOM and adds none.
- **Final-review fixes:**
  - despawning a unit releases its statuses and trigger subscriptions
  - message commands are capped per client per tick, with one rejection reply per tick
- **Open for the owner:** buying a max-HP or max-mana item heals by the bonus, and selling only clamps, so with the always-open shop a buy-then-sell mid-fight works as a gold-for-HP potion.
- **Not verified:** a real phone over LAN.
