# Progression: team XP, gold, items and buffs

> Game rules. Numbers are **draft**; they live in `packages/shared/src/data/`.
> Implementation: [progression.md](../architecture/systems/progression.md), [items-inventory.md](../architecture/systems/items-inventory.md), [status-effects.md](../architecture/systems/status-effects.md).
> Decision: [ADR 0008](../adr/0008-team-xp-level-scaled-abilities.md).

## Principle
Progression lasts only for the current match; nothing persists in v1. **XP and level belong to the team**, so everyone grows together. **Gold belongs to each player**, so builds stay personal.

## Team XP and level
- There is one XP pool and one **team level** for the whole match. Level is **uncapped**.
- Every enemy killed anywhere on the map adds its XP to the pool, with no proximity requirement. So do round clears and boss kills.
- XP curve: `xpToNext(L) = 100 + 60 × L` (*draft*). It grows every level, so levels come quickly early and slowly later.
- On team level-up, **every** hero gains their per-level stat growth, and every ability formula that uses `level` gets stronger at once.
- Duels give no XP: both duelists are on the same team, so XP would just go to the shared pool.

## Abilities
- There are no ability points and no ranks.
- Ability strength comes from **formulas** that use the team level and hero stats, e.g. `damage = 5 × level + attackDamage` ([heroes.md](heroes.md#kit-structure)).
- R unlocks at team level 5.

## Gold (individual)
| Source | Rule (*draft*) |
|---|---|
| Enemy kill | Bounty: the last hitter gets 20%, and 80% is split between heroes in the share radius (12 units), the last hitter included |
| Round clear | Flat bonus to every hero, including dead and disconnected ones |
| Boss kill | Large flat bonus to every hero |
| Duel | Win 300, draw 150, loss 75 |
| Selling | 60% of the item's cost |

## Shop
- Open **only between rounds**: during Prep, and during the Duel phase for players who aren't currently in a duel. Closed during waves.
- **6** inventory slots.
- Items come in **tiers**:
  - **Components** (tier 1): cheap stats.
  - **Advanced** (tier 2): built from 2–3 components plus a recipe cost, and add a passive or an active.
- Buying a tier-2 item automatically uses owned components and charges only the difference.
- Unique passives: two items with the same passive group don't stack.

## Buffs and debuffs (statuses)
Player-visible rules:
- Every important status shows an icon with its remaining duration and stacks over the unit's health bar.
- **Crowd control:**

  | Status | Effect |
  |---|---|
  | stun | No action |
  | root | No moving; can still attack and cast |
  | silence | No casting |
  | disarm | No auto-attacks |
  | slow | Reduced move speed |
  | taunt | Forced to attack the taunter |

- **Bosses** are immune to stun, root and taunt. They can be slowed, at reduced effectiveness.
- **Stacking:** the same status from the same source refreshes. Different statuses stack. Per-status rules are listed in its data.

## Open questions
- Uncapped levels mean numbers grow without limit. Should late-game numbers be shown abbreviated (1.2k), and should enemy scaling follow team level as well as round? (*draft: abbreviate; scale by round only*)
- Do we want random item drops from elites or bosses?
