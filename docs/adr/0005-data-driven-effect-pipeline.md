# ADR 0005: A data-driven effect pipeline shared by abilities, items, statuses and AI

**Status:** accepted (my call, confirmed with the plan)

## Context
Hero abilities, item actives and passives, buffs and debuffs, boss attacks and creep abilities all do the same handful of things: deal damage, heal, apply a status, move a unit, spawn a projectile or area. Writing a bespoke class per ability duplicates logic and makes balance changes code changes. Content will mostly be AI-generated, so it must be declarative and validatable.

## Decision
- Every gameplay action is an **`EffectDef`**, a discriminated union in data.
- Abilities, items, statuses and triggers only *reference* effects. Each effect type is executed by one registered **handler**.
- Delivery mechanisms (projectile, area, dash) are effects too. They nest: a projectile can spawn an area on hit.
- All HP changes go through one `DamageService`/`HealService`. All stat changes go through modifiers.
- **Escape hatch:** an effect of type `script` references a registered TS function by id. Use it only when a mechanic can't be expressed, and propose a new generic effect type if it recurs.

Details are in [abilities.md](../architecture/systems/abilities.md), [status-effects.md](../architecture/systems/status-effects.md) and [triggers.md](../architecture/systems/triggers.md).

## Consequences
- **+** DRY: a mechanic is implemented once and reused everywhere.
- **+** OCP: new content means new data, and a new mechanic means one new handler. Core code doesn't change.
- **+** Data can be cross-validated in tests (missing references, impossible values).
- **−** Composite data trees can get hard to read. Mitigation: helper builders, worked examples in the docs, and a recursion depth guard.
