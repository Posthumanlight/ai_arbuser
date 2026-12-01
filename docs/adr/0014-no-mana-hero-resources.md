# ADR 0014: No mana; hero-specific resources only

**Status:** accepted (owner decision, 2026-12-01). Amends [ADR 0003](0003-flat-stats-growth.md) (the stat list).

## Context
Every hero had mana:
- the `maxMana` and `manaRegen` stats and a `Mana` component
- ability costs and the `mana` cast rejection
- the Mana Prism item and a mana bar

The owner's rule in [heroes.md](../design/heroes.md): "Heroes don't use mana, only hero-specific resources, if present." The first real hero, Innae, uses no resource at all: her abilities are limited by cooldowns only.

## Decision
- **Remove mana everywhere:**
  - the `maxMana`/`manaRegen` stats and their clamps
  - the `Mana` component (sync, hash, regen, spawn, revive)
  - the `mana` cast rejection
  - the Mana Prism item
  - the HUD mana bar
- **Add one generic, optional hook for hero-specific resources:**
  - `ResourceDef` data (`data/resources/`): id, name, defaults.
  - `UnitDef.resource?: { id, max: Scalar, regen?: Scalar, start: 'full' | 'empty' }`: a hero may declare one resource.
  - `AbilityDef.cost?: { resource, amount: Scalar }`: an ability may cost it.
  - A synced `HeroResource { id, cur }` component.
  - `ResourceService` is the only place that checks, pays and regenerates.
  - The cast validator gets a `resource` rejection.
  - The registry checks that every cost names a resource the units using that ability declare.
- **Innae and Arc Bolt use no resource.** A test-only hero proves the hook. Future heroes (energy, rage, blood…) are data plus, at most, a new generation rule in `ResourceService`.

## Consequences
- **+** Heroes differ by their resource, or have none, instead of sharing one mana pool.
- **+** One generic path for costs; adding a resource never touches the cast system.
- **+** The client shows a resource bar only for heroes that declare a resource.
- **−** The hook has no shipped user yet (tested with a test-only hero). Kept minimal on purpose (YAGNI) until a hero needs it.
- **−** Item stats can't reference a hero's resource generically yet ("+10% resource"); that waits for the first such item.
