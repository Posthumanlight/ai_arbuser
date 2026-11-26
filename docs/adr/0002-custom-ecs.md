# ADR 0002: Custom minimal ECS

**Status:** accepted (owner decision)

## Context
The sim needs composition over inheritance (heroes, creeps, bosses, summons, projectiles and areas share most behaviour), deterministic iteration order (seeded replays and tests), and fewer than ~500 live entities. Options considered: bitECS (struct-of-arrays, awkward with strings and nested data), miniplex (nice DX, but we don't control iteration order), and a hand-written class hierarchy (rejected by CLAUDE.md).

## Decision
Write a small ECS (~300 lines) in `packages/shared/src/ecs`:
- typed plain-object components
- sparse-set stores
- cached queries
- systems grouped into ordered phases
- structural changes deferred to phase boundaries

The full API is in [ecs.md](../architecture/ecs.md).

## Consequences
- **+** No dependency churn. We control iteration order, and the ECS is easy for both people and AI to read.
- **+** The `sync` spec hangs naturally off component definitions ([ADR 0001](0001-sim-owns-state-sync-adapter.md)).
- **−** We own the bugs. It is covered by its own unit tests, and stays deliberately small: no archetype graphs, no multithreading.
- **−** Plain objects are slower than struct-of-arrays. That is acceptable at our entity counts, and the benchmark in [testing.md](../architecture/testing.md) guards it.
