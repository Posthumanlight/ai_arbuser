# Milestone 1: "Grey box" (entities, map, movement)

> **Goal:** a grey arena with one unit per connected player. Right-click or tap moves your unit there. It runs **server-authoritative** through Colyseus, using the real architecture (ECS, tick pipeline, sync adapter, mirror, interpolation), so later milestones build on it instead of replacing it.
> Source of truth for the design: [architecture/](../architecture/). This file only fixes **scope and decisions for M1**.

## Owner decisions (2026-11-26)
- **Server-authoritative:** Colyseus room, sync adapter, client mirror and interpolation. **No prediction** yet.
- **Movement:** core layers plus collision. Map/NavGrid, A* with smoothing, steering, zone clamping, spatial index, mass-weighted collision.
- **Deferred** to the multi-unit milestone: occupancy grid, flow fields, engagement slots, local avoidance.
- **npm workspaces** instead of pnpm (CLAUDE.md updated).
- **Git:** stay on `main`, no commits by Claude.

## Approaches considered
| Option | Trade-off | Picked |
|---|---|---|
| Local-only sim in the browser | Fastest demo, but the netcode architecture (ADR 0001) stays unproven | no |
| **Server-authoritative, no prediction** | ~2× the work of local-only. Proves the sync adapter and mirror early | **yes** |
| Server-authoritative + prediction | Most complete, but prediction is hard to judge with one local unit | no (next milestone) |

## Calls made (*my call*; override freely)
- **TypeScript 6.0.x, not 7.x.** `typescript-eslint` (needed for the import-boundary lint rules) supports TS < 6.1 only. Move to TS 7 once it's supported.
- **Versions (checked 2026-11-26):**

  | Package | Version |
  |---|---|
  | `colyseus` / `@colyseus/core` | 0.18 |
  | `@colyseus/schema` | 5 |
  | `@colyseus/sdk` (client; replaces `colyseus.js`) | 0.18 |
  | `three` | 0.187 |
  | `vite` | 8 |
  | `vitest` | 5 |
  | `valibot` | 1.5 |
  | `@playwright/test` | 1.65 |

- **Sync adapter uses `schema({...})`.** It builds Schema classes **at runtime** from component sync specs, and clients decode through Colyseus **reflection**, so no generated code is needed on either side ([ADR 0001](../adr/0001-sim-owns-state-sync-adapter.md)).
- **Intent validation** uses the room's `messages` with `validate(ValibotSchema, handler)` (Standard Schema).
- **Placeholder visual:** a grey capsule body, sphere head and facing nose, built in `apps/client`. `packages/figurines` arrives with the animation milestone (YAGNI).
- **No Preact HUD yet.** A plain-DOM debug overlay shows fps, ping, server tick and entity count.
- **Each joining client gets its own unit** at an arena spawn point (no lobby or hero select yet). On leave, the unit is removed. Reconnection is deferred.
- **Map:** the arena is a circle of radius 18 with 0.5 cells. The duel zone is defined in data but not rendered.

## Scope

### `packages/shared` (pure TS)
- `ecs/`: `World`, `defineComponent` (with an optional `sync` spec), sparse-set stores, cached queries, deferred structural changes, `System`, `SimPhase`. Implements [ecs.md](../architecture/ecs.md).
- `sim/`:
  - `createSimulation()` with the phase pipeline ([tick-pipeline.md](../architecture/tick-pipeline.md))
  - `SimContext`, seeded `Rng` (mulberry32), typed `EventQueue`
  - core components: `Position`, `Facing`, `Collider`, `Motion`, `Path`, `Team`, `Zone`, `Owner`, `UnitKind`, `Visual`, `Intent`, `Stats`
- `sim/stats`: `STAT_KEYS` + a `Stats` component (base = final, no modifiers yet). This only feeds `moveSpeed`, but establishes the single stat path.
- `sim/movement`:
  - `NavGrid` (walkable mask from zone shapes + `blocked` rects)
  - A* (octile heuristic, no corner cutting, line-of-sight smoothing)
  - `GridNavigation`
  - systems: `PathSystem` (budgeted queue), `SteeringSystem` (path / dir / arrive), `IntegrateSystem` (zone clamp, facing), `CollisionSystem` (mass-weighted, 3 iterations), `SpatialIndexSystem`
- `sim/intents`: `IntentIngestSystem` (ownership check → `Motion.goal`).
- `data/`: `maps/arena.ts`, `units/dummy.ts` (radius, mass, base moveSpeed), `registry.ts` (seconds → ticks, validation).
- `net/`:
  - the `Intent` union for M1 (`moveTo`, `moveDir`, `stop`)
  - the Valibot schema plus a type-equality test
  - message names
  - quantization helpers
- `testing/`: `createTestWorld(seed)`, the same composition root as the server.

### `apps/server`
- Colyseus 0.18 server (`ws-transport`), with the `match` room defined.
- `MatchRoom`:
  - creates the sim
  - runs `setSimulationInterval` at 50 ms, `patchRate` 50 ms
  - `onJoin` → spawn a unit owned by the session
  - `onLeave` → destroy it
  - `intent` message → validated → per-player intent queue
- `SyncAdapter`: builds Schema classes from the sync specs, projects changed values every tick, adds and removes `NetEntity` entries.

### `apps/client`
- Vite + Three.js:
  - renderer and resize handling
  - **camera rig** (~55° pitch, follows own unit)
  - grey floor and boundary ring from map data
  - placeholder unit view
  - click marker
- `NetClient` (`@colyseus/sdk`): `joinOrCreate('match')`.
- `StateMirror`: generic, keyed by component names, with an interpolation buffer at serverTime − 100 ms.
- `InputRouter` + `MouseKeyboardInput` (right-click → `moveTo`, context menu suppressed) + `TouchInput` (tap → `moveTo`, M1 only). A ground-plane raycast converts screen to sim coordinates (`worldToSim`/`simToWorld` helpers, DRY).
- Debug overlay.

### Tooling
- Root `package.json` with workspaces. Scripts: `dev` (server + client via `concurrently`), `test`, `typecheck` (`tsc -b`), `lint`, `build`, `e2e`.
- ESLint flat config with `no-restricted-imports` package boundaries ([overview.md](../architecture/overview.md#packages-and-dependency-rules)).
- Vitest workspace projects. Playwright smoke test (desktop + mobile landscape).
- A Node `.gitignore` replaces the Python one.
- CLAUDE.md: replace the pnpm references with npm workspaces and fill in the real commands.

## Out of scope (M1)
Prediction, reconnection, combat, abilities, stats modifiers, AI, waves, HUD, real art and animation presets, occupancy/flow fields/slots/avoidance, Redis.

## Acceptance
1. `npm run typecheck && npm test && npm run lint` pass.
2. Unit tests cover:
   - ECS semantics
   - A* on fixture grids (optimal length, no corner cutting, smoothing)
   - zone clamping
   - collision (no overlap after a tick, a boss-mass unit is never displaced)
   - determinism (the same intents give the same state hash)
   - intent schema/type parity
   - sync adapter projection
3. Server test: a room with 2 clients; a `moveTo` intent moves the right unit, and the other client sees it.
4. `npm run dev` → browser shows a grey arena. Right-click (desktop) or tap (mobile emulation) moves your unit smoothly to the point, clamped at the arena edge. A second tab shows both units colliding rather than overlapping.
5. Playwright smoke (desktop + mobile landscape): join → move → the unit's position changes toward the target.
