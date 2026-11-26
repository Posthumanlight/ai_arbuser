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
| `maxMana`, `manaRegen` | Ability resource and regeneration per second |
| `attackDamage` (AD) | Auto-attack damage; scales physical abilities |
| `abilityPower` (AP) | Scales magical abilities |
| `armor`, `magicResist` | Reduce physical and magic damage taken |
| `attackSpeed` | Attacks per second |
| `attackRange` | Auto-attack reach in world units |
| `critChance`, `critMultiplier` | Chance and damage multiplier for critical auto-attacks |
| `moveSpeed` | World units per second |
| `abilityHaste` | Cooldown reduction: `cd × 100/(100+haste)` |
| `lifesteal` | % of auto-attack damage healed |
| `damageAmp`, `damageReduction` | % more damage dealt / less damage taken |

## Levels
- Level is uncapped, but the experience needed grows with each level.
- XP is team-based, not character-based: one **team level** shared by every hero on the map ([ADR 0008](../adr/0008-team-xp-level-scaled-abilities.md)).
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

| Placeholder | Role | Range | Fantasy | Kit sketch |
|---|---|---|---|---|
| **Runeguard** | Tank | Melee | Rune-armored knight with an energy tower-shield (fantasy armor, glowing sci-fi runes) | P: *Bulwark Runes*, which build charges when hit; at 5, gain a shield · Q: *Shield Slam*, damage + stun · W: *Rally Cry*, taunts nearby enemies and gains armor · E: *Aegis Pulse*, shields self and nearby allies · R: *Unbreakable Oath*, a huge armor boost and attacks cleave, but slowed |
| **Voltshot** | Ranged damage | Ranged | Gunslinger with an arc-rifle that fires lightning-charged bolts | P: *Capacitor*, where casting an ability charges the next attack with bonus magic damage · Q: *Piercing Bolt*, a line skillshot that leaves a slowing static field · W: *Shock Mine*, a delayed trap that roots and damages · E: *Phase Roll*, a short dash · R: *Storm Barrage*, a channelled cone of bolts |

## Open questions
- Should heroes use mana, or a per-hero resource? (*draft: mana for all*)
- Which archetypes come next (support, mage, bruiser)?
