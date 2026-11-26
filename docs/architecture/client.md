# Client architecture

> Location: `apps/client` (app) and `packages/figurines` (visual building blocks). Player-facing rules: [controls-ux.md](../design/controls-ux.md).

## Layers

```mermaid
flowchart TB
  subgraph input[Input]
    T[TouchInput] --> IR[InputRouter]
    K[MouseKeyboardInput] --> IR
    IR --> IS[IntentSender]
  end
  IS --> NC[NetClient]
  IS --> PR[Predictor]
  NC --> SM[StateMirror]
  NC --> EV[EventBus client]
  SM --> VS[View systems]
  PR --> VS
  EV --> VS
  VS --> AC[AnimationController]
  VS --> FX[VFX system]
  SM --> HS[HUD store ≤10 Hz]
  HS --> HUD[Preact HUD]
  VS --> R[Three.js renderer]
```

| Module | Responsibility (one each) |
|---|---|
| `NetClient` | Colyseus connection, join/reconnect, sending messages, receiving patches and `ev` batches. It is the only module that imports `colyseus.js`. |
| `StateMirror` | Turns Schema callbacks into plain `MirrorEntity` records `{ id, components: { position, health, … } }`, with the **same component names as the sim** (generic, driven by the sync specs). Keeps interpolation snapshots. |
| `EventBus` | Typed dispatch of `SimEvent`s from `ev` batches to listeners (VFX, damage numbers, audio, animation triggers). |
| `InputRouter` | Owns the active `InputSource`s and turns raw input into `Intent`s. Shows aim indicators through the shared `validateCastTarget`/`selectTargets`. |
| `IntentSender` | Adds a `seq`, sends, and records pending intents for the predictor. |
| `Predictor` | Own-hero movement prediction and reconciliation ([networking](networking.md#prediction-and-reconciliation)). |
| View systems | One per concern: `UnitViewSystem` (create/remove/position figurines), `HealthBarSystem`, `TelegraphSystem`, `ProjectileViewSystem`, `AreaViewSystem`, `DamageNumberSystem`. They run every frame. |
| `AnimationController` | Maps entity state and events to animation presets ([rendering-animation](systems/rendering-animation.md)). |
| HUD | Preact components plus a `@preact/signals` store, fed from the mirror at ≤10 Hz. Never reads the Three.js scene. |

## Interfaces at boundaries (LSP/DIP)

```ts
interface InputSource {            // TouchInput, MouseKeyboardInput, ReplayInput (tests)
  attach(target: HTMLElement): void;
  detach(): void;
  onIntent(cb: (i: Intent) => void): void;
  onAim(cb: (a: AimState | null) => void): void;   // live aim preview for indicators
}

interface ViewFactory {            // registry keyed by visualId
  create(visualId: VisualId): UnitView;            // procedural or GLB-backed, same interface
}

interface UnitView {
  readonly root: THREE.Object3D;
  readonly parts: FigurineParts;   // named rigid parts, see rendering-animation.md
  dispose(): void;
}
```

`ViewFactory` hides whether a figurine was built procedurally or loaded from a GLB (OCP: new unit = new visual def, no view code).

## Frame loop

```
requestAnimationFrame:
  now = clock.serverTimeEstimate()
  predictor.advance(now)                 // fixed 20 Hz substeps, own hero
  viewSystems.forEach(s => s.update(now, frameDt))   // interpolate others, animate parts
  renderer.render(scene, camera)
  every 100 ms: hudStore.refresh(mirror)
```

- **Camera rig:** perspective at ~55° pitch, fixed yaw, follows the own hero with light damping. In duels, spectators get a toggle between their hero and the duel arena. Landscape is primary; portrait shows the rotate prompt.
- **Coordinates:** sim `(x, y)` maps to Three `(x, 0, y)`. One helper `simToWorld()` does this (DRY).

## Performance (mobile budgets from CLAUDE.md)
- **Quality tiers** `low | medium | high`, picked at start from a GPU/device heuristic and adjusted at runtime by an fps monitor (dynamic `devicePixelRatio`, 1.0–2.0).

  | Tier | Shadows | Outlines | Particle cap | DPR cap |
  |---|---|---|---|---|
  | low | blob | off | 100 | 1.0 |
  | medium | blob | on (heroes only) | 300 | 1.5 |
  | high | blob, or shadow map on desktop | on | 600 | 2.0 |

- **Instancing:** creeps of the same visual share an `InstancedMesh` **per part**. Animation writes per-instance matrices, and every preset works for both instanced and non-instanced figurines (one part-transform API).
- Shared geometries and materials come from a `MaterialPalette`/`GeometryCache`. Pools are used for damage numbers, projectiles and VFX.
- `dispose()` is called on every view removal. A dev-only leak check compares `renderer.info.memory` before and after a match.
- **WebGL context loss:** listen for `webglcontextlost`/`restored` and rebuild GPU resources through the factories, which works because views are reproducible from the mirror.
- **Backgrounding:** on `visibilitychange → hidden`, pause rendering (the socket may die; see reconnection).
- **Audio:** unlock the `AudioContext` on the first pointer event.

## Asset loading
- The procedural figurine set ships in the JS bundle. Hero and boss GLBs (meshopt/Draco) are lazy-loaded per match after hero select; the loading screen waits on the 5 picked heroes plus the round-1 creeps.
- Initial download target < 10 MB. Bosses are preloaded during the Prep before their round.

## Testing the client
- Unit tests: `StateMirror` mapping, input → intent mapping (including aim assist), interpolation math.
- Playwright: boot the page against a local server, join a room, move, cast; in mobile landscape emulation and desktop ([testing](testing.md)).
