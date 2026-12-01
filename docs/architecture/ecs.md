# ECS: entities, components, systems

> Decision: [ADR 0002](../adr/0002-custom-ecs.md). Location: `packages/shared/src/ecs/`. Target size: about 300 lines plus tests.

## Concepts
- **Entity:** a branded integer id (`EntityId`). Ids increase monotonically and are **never reused** within a match, so stale references are detectable. Use `world.alive(id)`.
- **Component:** a plain mutable data object with no methods. It is defined once with a name and an optional `sync` spec.
- **System:** an object `{ name, phase, run(world, ctx) }`. It owns no entity state, only caches.
- **Query:** a cached, ordered list of entities that have every listed component.

## API sketch (illustrative)

```ts
// ecs/types.ts
export type EntityId = number & { readonly __brand: 'EntityId' };

export interface ComponentType<T> {
  readonly id: number;            // dense index, assigned at definition
  readonly name: string;          // stable, used by sync + client mirror
  readonly sync?: SyncSpec<T>;    // see networking.md
}

export function defineComponent<T>(name: string, opts?: { sync?: SyncSpec<T> }): ComponentType<T>;

// ecs/world.ts
export interface World {
  create(): EntityId;                                 // immediate (id reserved)
  destroy(e: EntityId): void;                         // deferred to flush()
  alive(e: EntityId): boolean;

  add<T>(e: EntityId, c: ComponentType<T>, value: T): void;   // deferred
  remove(e: EntityId, c: ComponentType<unknown>): void;       // deferred
  get<T>(e: EntityId, c: ComponentType<T>): T | undefined;
  getOrThrow<T>(e: EntityId, c: ComponentType<T>): T;
  has(e: EntityId, c: ComponentType<unknown>): boolean;

  query(...cs: ComponentType<unknown>[]): Query;      // cached per component set
  flush(): void;                                      // apply structural changes
}

export interface Query {
  readonly entities: readonly EntityId[];  // deterministic order; do not mutate
  readonly size: number;
}

// ecs/system.ts
export interface System {
  readonly name: string;
  readonly phase: SimPhase;               // see tick-pipeline.md
  run(world: World, ctx: SimContext): void;
}
```

### Storage
- One **sparse set** per component: a `dense: EntityId[]`, a `values: T[]` and a `sparse: Map<EntityId, index>`.
- Removal uses swap-remove. That is still **deterministic**: the same sequence of operations gives the same order.
- `query()` iterates the smallest store among its components and checks membership in the others. Results are cached and rebuilt only when a structural change touches one of the query's components.

### Structural changes are deferred
`add`, `remove` and `destroy` go into a **command buffer** that is applied by `world.flush()` at **every phase boundary**. That means:
- Systems can safely iterate a query while spawning or killing entities.
- A newly spawned projectile starts acting in the next phase, never halfway through the current one.
- **Mutating fields** of existing components (`pos.x += …`) is immediate and is the normal way systems work.

`create()` returns the id immediately so the caller can chain `add`s, but the entity appears in queries only after the flush.

## SimContext (dependency injection for systems)

```ts
export interface SimContext {
  readonly tick: number;          // integer tick counter
  readonly dt: number;            // seconds per tick (0.05), for physics integration only
  readonly rng: Rng;              // seeded; the ONLY randomness in the sim
  readonly data: DataRegistry;    // read-only content
  readonly events: EventSink;     // per-tick typed events (see tick-pipeline.md)
  readonly services: SimServices; // DamageService, EffectQueue, SpatialIndex, NavGrid, …
}
```

Systems are built by factory functions that receive their dependencies, e.g. `createSteeringSystem({ spatial, tuning })`. Services are created once per simulation in the composition root.

## Determinism rules
- All sim time is in **integer ticks**. Durations in data are seconds, converted once at registry load (`secondsToTicks`, rounded).
- All randomness comes from `ctx.rng` (e.g. mulberry32 seeded per match). Draws happen in a deterministic order because system order and query order are deterministic.
- No wall-clock time, `Math.random()` or iteration of unordered sources.
- **Scope:** determinism is required **on the server and in tests** (golden replays, reproducible bugs). Bit-exact agreement between JS engines (V8 vs JavaScriptCore on iOS) is **not** required: clients only predict their own movement and are corrected by the server.

## Component catalogue
Components are defined next to the system that owns them (cohesion). Each system doc lists its components. Cross-cutting ones live in `sim/components/core.ts`:

| Component | Fields (sketch) | Synced |
|---|---|---|
| `Position` | `x, y` | yes, quantized |
| `Facing` | `angle` | yes, quantized to a byte |
| `Collider` | `radius` (no mass) | radius |
| `Team` | `team: 'team1'…'team4' \| 'enemies' \| 'neutral'` (ADR 0013) | yes |
| `Zone` | `zone: 'arena1'…'arena4' \| 'pvp'` (one arena per team in MATCH_MAP; `'arena'`, `'duel'` in the sandbox map) | yes |
| `Owner` | `playerId` | yes |
| `UnitKind` | `kind: 'hero' \| 'creep' \| 'boss' \| 'summon'`, `defId` | yes |
| `Visual` | `visualId` | yes |
| `Intent` | `current: Intent \| null, seq` | `seq` to owner only |
| `Lifetime` | `expiresAtTick` | no |

## Testing the ECS
Unit tests in `ecs/__tests__`:
- Deferred add/remove semantics.
- Query cache invalidation.
- Iteration order is stable across identical operation sequences.
- `destroy` removes the entity from every store.
- Ids are never reused.
