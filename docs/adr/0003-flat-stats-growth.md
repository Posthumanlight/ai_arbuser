# ADR 0003: Flat stats with per-level growth

**Status:** accepted (owner decision)

## Context
Warcraft III-style primary attributes (one attribute feeding several derived stats) give deep itemization, but they are harder to read on a small screen and add a derivation layer to every stat.

## Decision
Heroes have flat stats (HP, attack damage, ability power, armor, …). Each stat has a base value and a per-level growth. The level is the shared, uncapped **team level** ([ADR 0008](0008-team-xp-level-scaled-abilities.md)). Items, statuses and scaling apply **modifiers** to these stats directly. The formula and stat list are in [stats-modifiers.md](../architecture/systems/stats-modifiers.md).

## Consequences
- **+** One formula for every stat. Tooltips are easy to read, and balancing is straightforward.
- **+** Enemy difficulty scaling reuses the same modifier mechanism (DRY).
- **−** Less build expression than attributes. If we need it, traits and passives can add it later through triggers.
