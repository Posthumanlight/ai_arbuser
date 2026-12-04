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

## Launch roster (2 heroes)
*As built (M7):* the roster is `HERO_DEFS` in `data/heroes/` (`registry.heroes()`: the unit defs marked `selectable`). The placeholder hero (`unit.dummy`, the default) and Innae (`unit.innae`, her full kit below) are both pickable.
Each hero needs a full ability design (numbers in data) before implementation.

| Name | Title | Role/Class | Range | Fantasy | Kit sketch |
|---|---|---|---|---|
| **Innae** | The Bloodripper | DPS/Bruiser | Melee | Vampire fighter, using her claws and blood magic to tear through the enemies| P: *Ravenous Hunger*, the lower HP% character have, the more vampirism from abilities she have. · Q: *Evisceration*, dash to the point, deal damage to all enemies passed· W: *Vivisection*, W cone, cuts Q cooldown per target hit, max limit is 3 targets  · E: *Flay*, empowered autoattack, cuts cooldown on Q · R: *Blood Hunt*, hero becames untargetable, loses collision, damages all in aoe, centered on herself|

| **Wilhelm** | The Impressario | DPS/Sniper | Range | Assasin/juggler/circus performer, who throw daggers into his target| P: Place the debuff onto random enemy in radius, autoattack or ability damage from this character makes debuff bounce to another random enemy, dealing damage to the new target. Only 1 debuff can exist simultaneously· Q: skillshot hitting first enemy hit, if enemy had a debuff from P, deal more damage W: Select the enemy (not target on the ground, only on enemy), deal damage and force debuff to move on this target E: gain a burst of decaying movespeed and 100% autoattack evasion.  R: **Killing Grounds** create a circle, anyone who tries to cross the circle from the inside out, is dealt damage and rooted.

### Innae (as built, M7)
Melee vampire DPS/bruiser. No hero resource: her abilities cost nothing and are limited by cooldowns. All numbers are **draft** and live in `data/heroes/innae.ts`; "level" is the team level, AD her attack damage.

| | Stats |
|---|---|
| **Base** | maxHp 600, hpRegen 3, AD 60, armor 24, MR 20, attackSpeed 0.85, attackRange 1.4, critMultiplier 1.75, moveSpeed 5, radius 0.5 |
| **Growth per level** | maxHp 90, hpRegen 0.3, AD 4, armor 3.2, MR 1.5 |

| Slot | Ability | What it does | Numbers |
|---|---|---|---|
| **P** | *Ravenous* | Ability vamp that rises as her HP falls: ability damage heals her for a share of it (always on). | abilityVamp = 0.10 + 0.30 × missing-HP fraction (10% at full HP, 32.5% at 25% HP, 40% at 0 HP) |
| **Q** | *Evisceration* | Dash to a point (passes through units, stops at pillars and the arena edge); every enemy her path touches is hit once. Cancels her previous movement orders (move, attack-move, attack target): she stands after the dash, and orders given during it run after it. Plays the whole *Charged Spell Cast* clip, sped up to fit the dash. A dash that ends inside a unit (e.g. aimed at an enemy) carries on to that unit's far side, along the dash. | point, range 6; dash speed 22; hit width her radius + 0.3 on each side of the path (1.6 total); physical 35 + 8 × level + 1.0 AD; cooldown 8 s |
| **W** | *Vivisection* | Claw cone in the aimed direction: hits every enemy in it; each enemy hit, at most 3, takes 1 s off Q's cooldown. | cone 60°, range 4; physical 1 + 1 × level + 0.5 AD; Q −1 s per enemy (max −3 s); cooldown 7 s |
| **E** | *Flay* | Resets her attack timer; her next auto-attack within 5 s deals bonus damage and takes 2 s off Q's cooldown. Unused, it expires. The cast itself plays no animation; the empowered swing plays its own clip (*Charged Slash*) instead of the normal swing, the following swings the normal one. | bonus physical 1.25 AD (no flat or level part); Q −2 s; window 5 s; cooldown 6 s |
| **R** | *Blood Hunt* | For 2 s she is untargetable and passes through units, pulsing damage around her every 0.25 s (8 pulses). She can move, attack and cast during it. Damage over time already on her keeps ticking. Plays the *Skill 01* cast animation. | unlocks at team level 5; radius 3; physical 10 + 0.15 AD per pulse (no level part); cooldown 60 s |

Interactions: Q/W hits and R's pulses are ability damage (their effect chain starts with an ability), so Ravenous heals from them. Flay's bonus belongs to an auto-attack chain, so it heals by lifesteal (she has none without items), never by Ravenous.



## Changes
- Heroes don`t use mana, only hero-specific resources, if present ([ADR 0014](../adr/0014-no-mana-hero-resources.md)): the stat table has no `maxMana`/`manaRegen`.
