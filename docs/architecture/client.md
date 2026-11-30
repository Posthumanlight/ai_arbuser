# Client architecture

> Location: `apps/client` (app) and `packages/figurines` (visual building blocks). Player-facing rules: [controls-ux.md](../design/controls-ux.md).

## Layers

```mermaid
flowchart TB
  subgraph input[Input]
    J[Joystick] --> MC[moveControls]
    K[MouseKeyboardInput] --> MC
    MC --> MS[MoveInputSender]
  end
  MS --> NC[NetClient]
  MS --> PR[Prediction]
  NC --> BM[bindMirror]
  BM --> SM[StateMirror]
  NC --> EV[EventBus client]
  SM --> VS[UnitInstances + view systems]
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
| `NetClient` | Colyseus connection, join/reconnect, sending messages, receiving patches and `ev` batches. It is the only module that imports `@colyseus/sdk`. |
| `StateMirror` + `bindMirror` | `bindMirror` feeds Colyseus schema callbacks into `StateMirror`, which holds plain `MirrorEntity` records `{ id, components: { position, health, … } }` with the **same component names as the sim** (generic, driven by the sync specs). It keeps interpolation snapshots and calibrates server time against the SDK `RoomClock`. |
| `EventBus` | Typed dispatch of `SimEvent`s from `ev` batches to listeners (VFX, damage numbers, audio, animation triggers). |
| `moveControls` | Wires the active `InputSource`s (`Joystick` on touch, `MouseKeyboardInput` right-click on desktop) to the sender. (Aim indicators via the shared `validateCastTarget`/`selectTargets` are *planned* with abilities.) |
| `MoveInputSender` | Builds one `MoveInput` per tick from stick and click state and sends it on the input channel. |
| `Prediction` | Own-hero movement prediction with `SimReconciler` and the shared kernel ([networking](networking.md#prediction-and-reconciliation)). |
| `UnitInstances` | Renders all units with 4 `InstancedMesh`es and a per-instance ring colour (own blue, ally grey, enemy red). Only mirror entities with a `position` are units (`isUnitEntity`); the match singleton (team progress) is not drawn. |
| `ResourceBars` | HP and mana bars over every unit: 4 `InstancedMesh`es (hp bg/fill, mana bg/fill), camera-facing, left-anchored fills tinted by own/ally/enemy colour. Fills come from mirrored `health`/`mana` over the synced `unitStats` maxima (`barFill`). Placeholder for the planned `HealthBarSystem`. |
| View systems | One per concern (*planned*): `FigurineViewSystem` (figurines, replaces the grey-box `UnitInstances` path for heroes/bosses), `HealthBarSystem`, `TelegraphSystem`, `ProjectileViewSystem`, `AreaViewSystem`, `DamageNumberSystem`. They run every frame. |
| `AnimationController` | Maps entity state and events to animation presets ([rendering-animation](systems/rendering-animation.md)). |
| HUD | Preact components plus a `@preact/signals` store, fed from the mirror at ≤10 Hz. Never reads the Three.js scene. |

## Interfaces at boundaries (LSP/DIP)

```ts
interface InputSource {            // MouseKeyboardInput (right-click); ReplayInput (tests) is planned
  attach(target: HTMLElement): void;
  detach(): void;
  onMoveTarget(cb: (at: Vec2) => void): void;      // right-click ground point (desktop)
}
// Joystick is the touch source: it reports the stick vector via onStick(cb: (x, y) => void). Aim preview comes with abilities.

interface ViewFactory {            // planned (figurines); registry keyed by visualId
  create(visualId: VisualId): UnitView;            // procedural or GLB-backed, same interface
}

// Planned (figurines): today `UnitInstances` renders units as instanced meshes and has no per-unit view objects.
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
  prediction.advance(now)                // fixed 20 Hz substeps, own hero (SimReconciler)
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
- Unit tests: `StateMirror` mapping, joystick math, `MoveInputSender`, `Prediction`, interpolation, `UnitInstances`, overlay formatting.
- Playwright (`e2e/`): desktop right-click moves and WASD doesn't; mobile joystick drag moves and a tap doesn't; `?chasers=100` stays within 150 draw calls ([testing](testing.md)). The crowd test needs a server with `ARENA_DEBUG=1`.

**Debug (dev builds):** keys C/X/G (spawn / clear chasers, toggle path/flow viz) with matching 44 px buttons, `?chasers=N`, an overlay with draw calls, KB/s, movement ms and the team level, and `window.__debug` (`ownPosition`, `predictedPosition`, `entityCount` (units only), `connected`, `drawCalls`, `heroStats`, `ownHealth`).
**Combat input and feedback (M4):** `attachMoveControls` adds right-click on an enemy → `attackUnit` (picked by `pickUnit` from the mirror), A + left-click → `attackMove`, Q → cast toward the cursor, and `TapInput` (a short, still touch anywhere → focus the enemy under it; never moves). `AbilityButton` (plain DOM until the Preact HUD) runs the drag/cancel/tap gesture (`abilityAim`); quick-cast aims with `aimAssistDir`, which uses the shared `selectTargets` over `createMirrorTargetEnv`. Attack commands go through `MoveInputSender` (input channel), casts through `CastSender` (message). Rendering: `ProjectileInstances` (1 draw call), `AimIndicator`, dead units hidden (`hide`), `RespawnBanner`, cooldown sweep and mana grey-out on the button (`cooldownFraction`). Prediction follows a focus target at its live mirrored position and holds in range; a dead own hero doesn't move. Debug hooks: `units`, `screenPos`, `ownDead`, `projectileCount`, `teamXp`, `send`.
**Debug stat play (M3):** keys L (team level +1), H (haste stack), M (surge stack), K (slow stack), N (clear), U (hurt to 30%); an **S** button opens a touch drawer with the same six actions (44 px). `StatPanel` shows the own hero's `debug:heroStats` (finals, the moveSpeed formula with its parts, modifiers). None of these keys moves the unit.
