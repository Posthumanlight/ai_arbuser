# Client architecture

> Location: `apps/client` (app) and `packages/visuals` (skinned models, clip packs, crowd animator, VFX; ADR 0012). Player-facing rules: [controls-ux.md](../design/controls-ux.md).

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
  SM --> VS[UnitViews + view systems]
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
| `moveControls` | Wires the active `InputSource`s (`Joystick` on touch, `MouseKeyboardInput` right-click on desktop) to the sender, and the desktop Q/W/E/R keys (one per `CASTABLE_SLOTS` entry) to the ability bar's smart-cast. No key sends movement. |
| `AbilityBar` (`hud/abilities/`) | One `AbilityButton` per castable slot, laid out in an arc from the slot table; per frame each button shows its `slotView` (synced id, lock below `unlockLevel`, cooldown sweep, aim kind). Casts per targeting kind (`touchCastPoint`/`keyCastPoint`): `point` via `pointAim` (drag length → distance, clamped; tap → `aimAssistPoint`), `direction` along the drag (tap → `aimAssistDir`), `none` at the hero. Draws the `AimIndicator` (line, or range circle + landing marker). |
| `MoveInputSender` | Builds one `MoveInput` per tick from stick and click state and sends it on the input channel. |
| `Prediction` | Own-hero movement prediction with `SimReconciler` and the shared kernel ([networking](networking.md#prediction-and-reconciliation)). M7: follows the synced `dashView` with the shared `stepDash` (`predictDash.ts`). |
| `UnitViews` (`render/viewFactory.ts`) | *As built (M8).* Every unit's view: a ground ring in the shared `RingBatch` (1 `InstancedMesh`, own blue / ally grey / enemy red) plus a body picked by its synced `visual` id's `VISUAL_DEFS` row (`bodyKindOf`, never a unit or hero id). Only mirror entities with a `unitKind` are units (`isUnitEntity`); the match singleton is not drawn. Both body kinds implement `BodyViews` (`add(id, visualId, style)`, `remove`, `setPose(id, x, y, facing)`, `hide`, `setOpacity`, `setAnim(id, AnimInput)`, `update(dt)`, `dispose`); the facade forwards every call to both and each ignores ids it does not hold. Details: [Unit views](#unit-views-as-built-m8). |
| `AnimInputs` (`render/animInputs.ts`) | *As built (M8).* Builds each skinned unit's `AnimInput` from the mirror once per frame, with no per-frame allocation: `ActionView` (slot index → `CASTABLE_SLOTS`), `dashView` (duration from the pose when it first appears), `dead` (+ `deadSinceTick`), hp drop (`hurt`), `unitStats.moveSpeed`, and the speed (own hero: predicted pose delta per frame, smoothed while moving, two consecutive standing frames drop it to the raw speed at once, teleports ignored; others: `InterpolationBuffer.velocity()`). `animTicks` gives the frame's animation clocks on the synced tick timeline ([rendering-animation](systems/rendering-animation.md#runtime-wiring-client)). |
| `ResourceBars` | HP bars over every unit, plus a hero-resource bar only for heroes that declare one (ADR 0014): 4 `InstancedMesh`es (hp bg/fill, resource bg/fill), camera-facing, left-anchored fills tinted by own/ally/enemy colour. Fills come from mirrored `health`/`heroResource` over the synced `unitStats` maxima (`barFill`). Placeholder for the planned `HealthBarSystem`. |
| View systems | One per concern (*planned*): `UnitViewSystem` (*partly built in M8 as `UnitViews`*), `CrowdViewSystem` (instanced creeps on baked animation textures), `HealthBarSystem`, `TelegraphSystem`, `ProjectileViewSystem`, `AreaViewSystem`, `DamageNumberSystem`. They run every frame. |
| `AnimationController` | Maps entity state and events to clips on an `AnimationMixer`, fits clip timing to sim timing and dead-blends full-body switches ([rendering-animation](systems/rendering-animation.md)). |
| HUD | Preact components plus a `@preact/signals` store, fed from the mirror at ≤10 Hz. Never reads the Three.js scene. M5: `hud/store.ts` (`hudSnapshot`, `createHudStore`), `mountHud` (shop button + gold, `ShopPanel`, `InventoryBar`, toast; B/Esc), `shopModel` (pure; prices from the shared `resolvePurchase`), `describe` (stat labels). M6: `hud/lobby/` (`lobbyModel`, `LobbyScreen`), `hud/match/` (`matchModel`: phase, round, countdown, own-team level, standings, placings; `MatchHud`). The client picks the map by mode (`MATCH_MAP`, or `ARENA_MAP` with `?sandbox=1`) for the scene, prediction and targeting. M7: the lobby hero picker (`lobbyView(...).heroes`, `lobby:hero`; names from the hero defs). The ability buttons and respawn banner are still plain DOM. |

## Unit views (as built, M8)

- `PlaceholderBodies`: the grey-box figurine (capsule, head, nose) in 3 `InstancedMesh`es over the shared `InstancedParts` slot pool, a per-instance body tint (`unitLooks`, Innae's placeholder crimson is a data row) and a per-instance `instanceOpacity` (the shared hashed-alpha fade).
- `SkinnedBodies`: one `UnitModel` (`instantiate` of the template cached by `loadUnitModel`, served at `${BASE_URL}models/characters/<id>.glb`) and one `AnimationController` per unit. The unit shows its placeholder until the template is loaded **and warmed**, then the placeholder is removed and the model attached with the last pose, opacity and animation state.
- **First-load hitch:** `UnitViews.preload(HERO_DEFS visuals)` runs at startup, while the client connects, so the roster's models load and warm before play. The warm-up (`createModelWarmer`, `render/warmUnitModel.ts`) runs once per visual on two throwaway instances: the plain material and the faded `alphaHash` one. It does `initTexture` + `compileAsync`, then draws each instance as a few-pixel speck in front of the camera for 2 frames, because the driver builds its pipeline only at the first real draw. It keeps the two small materials so three keeps the programs, and frees their bone textures. Measured in headless Chromium (SwiftShader): the frame that first drew Innae blocked the main thread for 218 ms. Now the attach frame is an ordinary frame, and the preload costs three tasks of ~90–120 ms each. Removed before the load: never attached. A failed load keeps the placeholder, warns once per visual id and is not retried this session. `remove` disposes the controller (`stopAllAction` + `uncacheRoot`), the cloned material and the bone texture.
- Untargetable units (`ccFlags.targetable` false) render at `UNTARGETABLE_OPACITY` (0.5) on either body. A dead placeholder unit is hidden; a dead skinned unit keeps its body (the death clip holds its last frame) and loses its ring and bars.
- Draw calls: 1 (rings) + 3 (placeholders) for any number of units, + 1 per visible skinned unit (one primitive each).
- WebGL context loss: `contextLost()` disposes every skinned model and controller (templates stay cached), `contextRestored()` instantiates them again at their last pose; the controllers resume from state. The instanced batches are re-uploaded by three itself.
- `__debug.unitAnim(id)` → `{ kind: 'placeholder' | 'skinned', role?, action?, clip?, timeScale? }` (dev builds; `clip` is the base clip's GLB name and `timeScale` its tempo, M8.1).
- **Smoothed yaw (M8.1):** every unit's model turns smoothly towards its sim facing, for both body kinds, in one place: `UnitViews.setPose(id, x, y, facing, snap?)` runs the unit's `FacingSmoother` (`render/facingSmoother.ts`, stepping `stepYaw` from `@arena/visuals`) and hands the *smoothed* facing to both bodies (the `BodyViews.setPose` signature is unchanged). The frame loop calls `units.beginFrame(dt)` first. The sim facing, aim assist and prediction are untouched (visual only). The turn time is the visual's `turnTime` (default `DEFAULT_TURN_TIME` = 0.15 s for a 180 degree turn to settle within 2 degrees; frame-rate independent). The unit shows its target facing at once (snaps) on: its first pose, an explicit `snap` (a dash starting, a respawn: `PoseEventTracker.observe(unit).snap`, derived once per frame for EVERY unit, skinned or not, in `render/poseEvents.ts`; the flag lives only in the returned per-frame object, so it is true for that frame only and `AnimInputs.build` shares it), or a per-frame position jump beyond `SNAP_DISTANCE` (3 u: positions come from interpolation/prediction, whose per-frame step at the fastest legitimate motion, a 22 u/s dash at a 0.1 s frame, is 2.2 u; larger jumps are teleports, respawns or corrections, and a long hitch snapping is wanted. The dt cap does not bound the pose step). `units.remove` forgets the unit's state. `__debug.unitYaw(id)` → `{ shown, target }` (dev builds, radians of the sim facing).

## Interfaces at boundaries (LSP/DIP)

```ts
interface InputSource {            // MouseKeyboardInput (right-click); ReplayInput (tests) is planned
  attach(target: HTMLElement): void;
  detach(): void;
  onMoveTarget(cb: (at: Vec2) => void): void;      // right-click ground point (desktop)
}
// Joystick is the touch source: it reports the stick vector via onStick(cb: (x, y) => void). Aim preview comes with abilities.

// As built (M8, apps/client/src/render): one interface per body kind, chosen per unit by its visual's data row.
interface BodyViews {              // PlaceholderBodies (instanced), SkinnedBodies (per-unit SkinnedMesh)
  add(id: string, visualId: string | undefined, style: UnitStyle): void;
  remove(id: string): void;
  setPose(id: string, x: number, y: number, facing: number): void;   // sim coordinates
  hide(id: string): void;
  setOpacity(id: string, opacity: number): void;
  setAnim(id: string, input: AnimInput): void;                      // ignored by bodies that don't animate
  update(dt: number): void;
  dispose(): void;
}
createUnitViews(scene, capacity, { load }): UnitViews  // the view factory: rings + both body kinds behind one facade
```

The view factory hides whether a unit is a skinned model or an instanced placeholder (OCP: a new unit is a new visual def, no view code). *Planned:* a crowd body kind (creeps on baked animation textures) behind the same interface.

## Frame loop

```
requestAnimationFrame:
  now = clock.serverTimeEstimate()
  prediction.advance(now)                // fixed 20 Hz substeps, own hero (SimReconciler)
  viewSystems.forEach(s => s.update(now, frameDt))   // interpolate others, update mixers + crowd
  // as built (M8): per unit setOpacity → setPose(…, PoseEventTracker.observe(unit).snap) → setAnim(AnimInputs.build(…, events)) on UnitViews, then UnitViews.update(dt)
  renderer.render(scene, camera)
  every 100 ms: hudStore.refresh(mirror)
```

- **Camera rig:** perspective at ~55° pitch, fixed yaw, follows the own hero with light damping. During PvP, spectating teams get a toggle between their hero and the PvP arena. Landscape is primary; portrait shows the rotate prompt.
- **Coordinates:** sim `(x, y)` maps to Three `(x, 0, y)`. One helper `simToWorld()` does this (DRY).

## Performance (mobile budgets from CLAUDE.md)
- **Quality tiers** `low | medium | high`, picked at start from a GPU/device heuristic and adjusted at runtime by an fps monitor (dynamic `devicePixelRatio`, 1.0–2.0).

  | Tier | Shadows | Outlines | Particle cap | DPR cap |
  |---|---|---|---|---|
  | low | blob | off | 100 | 1.0 |
  | medium | blob | on (heroes only) | 300 | 1.5 |
  | high | blob, or shadow map on desktop | on | 600 | 2.0 |

- **Instancing:** creeps of the same visual share one `InstancedMesh`, skinned in the vertex shader from a baked animation texture (per-instance clip/time attributes). Heroes and bosses are individual `SkinnedMesh`es with their own `AnimationMixer`.
- Shared geometries and materials come from a `MaterialPalette`/`GeometryCache`. Pools are used for damage numbers, projectiles and VFX.
- `dispose()` is called on every view removal. A dev-only leak check compares `renderer.info.memory` before and after a match.
- **WebGL context loss:** listen for `webglcontextlost`/`restored` and rebuild GPU resources through the factories, which works because views are reproducible from the mirror. *As built (M8):* the skinned bodies are disposed on loss and re-instantiated from the cached templates on restore (`UnitViews.contextLost/contextRestored`); the instanced batches are re-uploaded by three.
- **Backgrounding:** on `visibilitychange → hidden`, pause rendering (the socket may die; see reconnection).
- **Audio:** unlock the `AudioContext` on the first pointer event.

## Asset loading
*Dev gallery (M8):* `apps/client/dev/models.html` (served by `npm run dev` at `/dev/models.html`, never in `vite build`) plays every clip role and action of every skinned visual with the same loader; see [rendering-animation](systems/rendering-animation.md#dev-model-gallery-as-built-m8).

- The grey-box placeholders ship in the JS bundle. Clip packs load once per skeleton family. Hero and boss GLBs (meshopt/Draco) are lazy-loaded per match after hero select; the loading screen waits on the 5 picked heroes plus the round-1 creeps (GLB + baked animation texture).
- Initial download target < 10 MB. Bosses are preloaded during the Prep before their round.

## Testing the client
- Unit tests: `StateMirror` mapping, joystick math, `MoveInputSender`, `Prediction`, interpolation, `RingBatch`, `PlaceholderBodies`, the view factory (placeholder until load, load failure, remove before load, disposal, rings, draw calls, `yawOffset`, death, context loss), `AnimInputs`, overlay formatting.
- Playwright (`e2e/`): desktop right-click moves and WASD doesn't; mobile joystick drag moves and a tap doesn't; `?chasers=100` stays within 150 draw calls ([testing](testing.md)). The crowd test needs a server with `ARENA_DEBUG=1`.

**Debug (dev builds):** keys C/X/G (spawn 3 chasers / clear chasers / toggle path/flow viz) with matching 44 px buttons, `?chasers=N`, an overlay with draw calls, KB/s, movement ms and the team level, and `window.__debug` (`ownPosition`, `predictedPosition`, `entityCount` (units only), `connected`, `drawCalls`, `heroStats`, `ownHealth`).
**Combat input and feedback (M4):** `attachMoveControls` adds right-click on an enemy → `attackUnit` (picked by `pickUnit` from the mirror), A + left-click → `attackMove`, Q → cast toward the cursor, and `TapInput` (a short, still touch anywhere → focus the enemy under it; never moves). `AbilityButton` (plain DOM until the Preact HUD) runs the drag/cancel/tap gesture (`abilityAim`); quick-cast aims with `aimAssistDir`, which uses the shared `selectTargets` over `createMirrorTargetEnv`. Attack commands go through `MoveInputSender` (input channel), casts through `CastSender` (message). Rendering: `ProjectileInstances` (1 draw call), `AimIndicator`, dead units hidden (`hide`), `RespawnBanner`, cooldown sweep and resource-cost grey-out on the button (`cooldownFraction`). Prediction follows a focus target at its live mirrored position and holds in range; a dead own hero doesn't move. Debug hooks: `units`, `screenPos`, `ownDead`, `projectileCount`, `teamXp`, `send`, and (M7) `abilitySlots` (the bar model per slot).
**Debug stat play (M3):** keys L (team level +1), H (haste stack), M (surge stack), K (slow stack), N (clear), U (hurt to 30%); an **S** button opens a touch drawer with the same six actions (44 px). `StatPanel` shows the own hero's `debug:heroStats` (finals, the moveSpeed formula with its parts, modifiers). None of these keys moves the unit.
