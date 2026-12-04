# Architecture overview

> Start here. The rules in [principles.md](principles.md) apply to everything below.

## Packages and dependency rules

```mermaid
flowchart LR
  subgraph shared["packages/shared (pure TS)"]
    ecs[ecs] --> sim[sim systems]
    data[data + registry] --> sim
    net[net: intents, sync specs, events]
    sim --> net
  end
  visuals["packages/visuals (client-only)"]
  client["apps/client"] --> shared
  client --> visuals
  server["apps/server"] --> shared
  visuals -. "visual ids only" .-> data
```

| Package | Contains | May import | Must never import |
|---|---|---|---|
| `packages/shared` | ECS, simulation systems, game data, data registry, intent/event types, sync specs, shared validators | Small pure libraries (Valibot) | `three`, `colyseus`, `@colyseus/*`, DOM, Node APIs |
| `packages/visuals` (`@arena/visuals`) | *Built (M8):* skinned GLB loader (`loadUnitModel`/`instantiate`), `AnimationController` + pure `decide()`, upper-body clips, the hashed-alpha fade. *Planned:* clip packs, crowd animator (baked animation textures), VFX primitives | `three` (incl. `three/examples/jsm`), `@arena/shared`'s public API (visual data and types) | `colyseus`, `@colyseus/*`, Node APIs, `apps/*`, `@arena/shared/*` deep paths (sim internals) |
| `apps/server` | Colyseus rooms, matchmaking, sync adapter, composition root for the sim | `shared`, `colyseus` | `three`, `visuals`, `apps/client` |
| `apps/client` | (also the dev-only model gallery page, `dev/models.html`) Renderer, input, HUD, net client, predictor, composition root for client services | `shared`, `visuals`, `three`, `@colyseus/sdk`, `preact` | `apps/server` |

Enforced by ESLint `no-restricted-imports` per package (`eslint.config.js`); each workspace typechecks on its own.

## Runtime topology

```mermaid
flowchart LR
  P1[Browser / phone] -- WSS --> LB[Load balancer]
  P2[Browser / phone] -- WSS --> LB
  LB --> S1[Colyseus process 1<br/>rooms A, B]
  LB --> S2[Colyseus process 2<br/>rooms C]
  S1 <--> R[(Redis<br/>presence + driver)]
  S2 <--> R
```

- One **room = one match**: 12 players in 4 teams of 3, with 4 team arenas and a PvP arena as zones of one `Simulation` ([ADR 0013](../adr/0013-four-teams-team-score-race.md)). A room lives entirely in one process.
- Redis lets any process create or find rooms and route reconnects (**verify** the current Colyseus scaling docs).
- No global mutable state outside rooms. Processes are interchangeable and can be added horizontally.

## Life of one tick (server-authoritative)

```mermaid
sequenceDiagram
  participant In as Client input
  participant C as Client (predictor + renderer)
  participant R as MatchRoom
  participant S as Simulation (shared)
  participant A as Sync adapter
  In->>C: joystick / button → Intent
  C->>C: predict own movement (shared movement code)
  C->>R: intent message {seq, ...}
  R->>R: validate shape (Valibot) → queue
  Note over R,S: every 50 ms
  R->>S: step(queuedIntents)
  S->>S: phases intents → … → score
  S-->>R: StepResult {events}
  R->>A: project synced components → Schema
  A-->>C: state patch (Colyseus)
  R-->>C: batched cosmetic events
  C->>C: reconcile own hero, interpolate others, play VFX/anims
```

## Key building blocks
- **ECS + tick pipeline:** [ecs.md](ecs.md), [tick-pipeline.md](tick-pipeline.md)
- **One intent format** for players, AI and bots: [tick-pipeline.md](tick-pipeline.md#intents)
- **One effect pipeline** for abilities, items, statuses and bosses: [systems/abilities.md](systems/abilities.md), [ADR 0005](../adr/0005-data-driven-effect-pipeline.md)
- **One stat formula** with modifiers: [systems/stats-modifiers.md](systems/stats-modifiers.md)
- **Sync adapter** (the sim owns state): [networking.md](networking.md), [ADR 0001](../adr/0001-sim-owns-state-sync-adapter.md)
- **Data registry:** all content and balance values, validated at load: [data-content.md](data-content.md)
- **Client layers:** net → mirror → views → animation; input → intents: [client.md](client.md)

## Composition roots
Concrete implementations are wired in **one place per app**. The sim never constructs its own dependencies (DIP):
- `apps/server/src/match/createMatch.ts`: data registry, seeded `Rng`, systems, simulation, sync adapter.
- `apps/client/src/bootstrap.ts`: renderer, input sources, net client, predictor, HUD store.
- `packages/shared/src/testing/createTestWorld.ts`: the same as the server, without the network.
