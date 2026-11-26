# ADR 0001: The simulation owns state; a sync adapter projects it to Colyseus

**Status:** accepted (owner decision)

## Context
Colyseus syncs state through `@colyseus/schema` classes. The game simulation lives in `packages/shared` and must stay pure: no Colyseus imports, it must run headless in tests, and the client must be able to run part of it for prediction. If the sim mutated Schema objects directly, it would be coupled to Colyseus. If we hand-wrote both sim components and Schema classes, every field would be defined twice.

## Decision
- The sim keeps its own state in ECS components (see [ecs.md](../architecture/ecs.md)).
- Each component that clients need declares a **`sync` spec** next to its definition: which fields are synced, their wire type/quantization, and who can see them.
- One generic **sync adapter** in `apps/server` reads those specs at startup and builds the Schema classes. After each tick it copies changed values from the components into Schema.
- The client mirrors the synced state back into records keyed by the same component names, so client code reads `entity.position.x` just as the sim does.

## Consequences
- **+** The sim is framework-free and unit-testable. Prediction reuses sim code.
- **+** Each field is declared once (DRY). Adding a synced field is one line in the component definition.
- **+** Bandwidth policy (quantization, visibility) lives in one place.
- **−** Each tick pays a copy cost. Mitigation: compare before writing, and iterate only synced components.
- **−** Building Schema at runtime depends on the Colyseus API (**verify**: `schema()`/`defineTypes`, `StateView`). If that isn't possible, generate Schema source code at build time from the same specs.
