# ADR 0008: Team-shared XP and level-scaled ability formulas

**Status:** accepted (owner decision, 2026-11-26). **Amended by [ADR 0013](0013-four-teams-team-score-race.md):** with 4 teams, each team has its own XP pool and team level; everything below applies per team.

## Context
The first draft had per-hero XP, a level cap of 15, and ability ranks bought with ability points. The owner wants progression to be a team effort, with less per-player bookkeeping on a phone screen.

## Decision
- **One team XP pool and one team level** for the whole match. All enemy kills anywhere on the map, round clears and boss kills feed it. Level is **uncapped**, and the XP curve grows every level.
- On team level-up, **every** hero's base stats grow by their own per-level growth ([ADR 0003](0003-flat-stats-growth.md)).
- **No ability ranks and no ability points.** Ability numbers are `Scalar` formulas over the team level and the caster's stats, e.g. `damage = 5 × level + attackDamage` → `{ perLevel: 5, ratios: { attackDamage: 1 } }`. A `Scalar` can be clamped (`min`/`max`), which matters with uncapped levels.
- Ultimates are gated by `unlockLevel` (5).
- Gold stays **individual**, which keeps item builds personal and the score race meaningful.

Details: [progression.md](../architecture/systems/progression.md), [abilities.md](../architecture/systems/abilities.md#scaling-and-unlocks), [data-content.md](../architecture/data-content.md#scalar-numbers-that-scale).

## Consequences
- **+** Simpler UI (no level-up buttons) and fewer intents. One formula path for all scaling (DRY).
- **+** Duels are always level-even, decided by hero choice, items and skill.
- **−** Uncapped growth: numbers can exceed 16-bit ranges, so sync uses `u32`/float for HP. Damage numbers need abbreviation. Enemy scaling must keep pace, and balance tests cover levels 1–40.
- **−** No per-hero XP means no per-player catch-up or "fed" dynamics. That is intended for co-op.
