# Heroes

> Game rules. Numbers are **draft**; they live in `packages/shared/src/data/heroes/`.
> Implementation: [stats-modifiers.md](../architecture/systems/stats-modifiers.md), [abilities.md](../architecture/systems/abilities.md), [progression.md](../architecture/systems/progression.md).
> IP rule: all heroes, names and abilities are original. The names below are placeholders.
> Art direction: stylized fantasy/sci-fi (see [CLAUDE.md](../../CLAUDE.md) "Rendering & art").

## Stats
Flat stats with per-level growth ([ADR 0003](../adr/0003-flat-stats-growth.md)):

| Stat | Meaning |
|---|---|
| `maxHp`, `hpRegen` | Health and regeneration per second |
| `attackDamage` (AD) | Auto-attack damage; scales physical abilities |
| `abilityPower` (AP) | Scales magical abilities |
| `armor`, `magicResist` | Reduce physical and magic damage taken |
| `attackSpeed` | Attacks per second |
| `attackRange` | Auto-attack reach in world units |
| `critChance`, `critMultiplier` | Chance and damage multiplier for critical auto-attacks |
| `moveSpeed` | World units per second |
| `abilityHaste` | Cooldown reduction: `cd × 100/(100+haste)` |
| `lifesteal` | % of auto-attack damage healed |
| `abilityVamp` | % of ability damage healed (chains rooted in an ability) |
| `damageAmp`, `damageReduction` | % more damage dealt / less damage taken |

## Levels
- Level is uncapped, but the experience needed grows with each level.
- XP is team-based, not character-based: each of the 4 teams has one **team level** shared by its 3 heroes ([ADR 0008](../adr/0008-team-xp-level-scaled-abilities.md), [ADR 0013](../adr/0013-four-teams-team-score-race.md)).
- Every level-up gives every hero their own growth stats.

## Kit structure
Every hero has:
- **Passive**: an always-on trait, implemented as a permanent status with triggers.
- **Q, W, E**: basic abilities.
- **R**: ultimate, unlocked at team level 5.
- **Auto-attack**: melee or ranged, from `attackRange`.

There are **no ability ranks or ability points**. Abilities get stronger through their **formula**, which uses the team level and the hero's stats.
- Example: `damage = 5 × level + attackDamage`, written in data as `{ perLevel: 5, ratios: { attackDamage: 1 } }`.
- Cooldowns, costs, durations and radii can scale the same way, with optional min/max clamps.

## Respawn
A hero who dies during a wave stays dead for the rest of that wave and spectates. All dead heroes are revived at the start of Prep. If every hero is dead at once, the match is lost ([match-flow](match-flow.md)).

> *Interpretation to confirm:* the earlier draft had a mid-wave respawn timer. This version has none.

## Picks
No limitations for now. Any player can pick any hero, and duplicates are allowed.

## Launch roster (2 heroes, placeholders)
Each hero needs a full ability design (numbers in data) before implementation.

| Name | Title | Role/Class | Range | Fantasy | Kit sketch |
|---|---|---|---|---|
| **Innae** | DPS/Bruiser | Melee | Vampire fighter, using her claws and blood magic to tear through the enemies| P: *Ravenous Hunger*, the lower HP% character have, the more vampirism from abilities she have. · Q: *Evisceration*, dash to the point, deal damage to all enemies passed· W: *Vivisection*, W cone, cuts Q cooldown per target hit, max limit is 3 targets  · E: *Flay*, empowered autoattack, cuts cooldown on Q · R: *Blood Hunt*, hero becames untargetable, loses collision, damages all in aoe, centered on herself|



## Changes
- Heroes don`t use mana, only hero-specific resources, if present ([ADR 0014](../adr/0014-no-mana-hero-resources.md)): the stat table has no `maxMana`/`manaRegen`.
