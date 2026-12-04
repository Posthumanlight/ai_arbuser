# Rendering, skinned models and animation

> **Runs on:** client only, per frame · **Location:** `packages/visuals/` (building blocks), `apps/client/src/view/` (view systems)
> **Rules:** CLAUDE.md "Rendering & art" · **Decision:** [ADR 0012](../../adr/0012-skinned-skeletal-animation.md) (supersedes [ADR 0007](../../adr/0007-code-driven-animation.md))

## Purpose
Turn mirrored sim state and cosmetic events into stylized fantasy/sci-fi characters that walk, strike, cast and fall. Every unit is a skinned GLB on a standard skeleton:
- generated in Meshy.ai
- rigged with Meshy auto-rigging or Mixamo
- animated with library clips that code selects, times and blends

## Model contract

```ts
type SkeletonFamily = 'humanoid' | 'quadruped' | 'hover';           // one clip pack per family
type ClipName = 'idle' | 'run' | 'attack' | 'cast' | 'castChannel' | 'hit' | 'stun' | 'death' | 'spawn' | 'victory';
type SocketName = 'handR' | 'handL' | 'head' | 'chest' | 'root';    // VFX and weapon anchors (bones)

interface UnitModel {
  root: THREE.Object3D;                             // world transform (sim position/facing)
  mesh: THREE.SkinnedMesh;
  family: SkeletonFamily;
  sockets: Partial<Record<SocketName, THREE.Object3D>>;  // resolved from bone names at load
  height: number;                                   // for health bar / VFX anchors
}
interface ClipMeta {                                // data/visuals.ts, per clip
  clip: string;                                     // name inside the family's clip pack (or the model's own GLB)
  loop: boolean;
  hitTime?: number;                                 // seconds into the clip where the strike lands (attack/cast)
  variants?: string[];                              // e.g. two attack swings, alternated
}
```

**Skeleton convention:**
- Humanoids use the Mixamo bone hierarchy. The pipeline normalises names (strips the `mixamorig:` prefix) and drops finger bones (*draft budget:* ≤ 30 bones).
- Every humanoid model binds to the **shared humanoid clip pack**, so one clip drives any humanoid (DRY).
- Non-humanoid families get their own pack. A unit may also carry its own signature clips (a boss slam) in its GLB.
- **Sockets** are named bones: weapons and VFX attach to them, never to mesh parts.
- The team-coloured **ground ring** is a separate decal (a shared instanced batch), not part of the model.

## Asset pipeline (`tools/model-pipeline/`)
**Authoring** (by hand, outside the repo):
1. **Generate** in Meshy.ai in the stylized fantasy/sci-fi direction.
2. **Rig** with Meshy auto-rigging, or with Mixamo for humanoids, and pick the library clips. Raw downloaded FBX files are never shipped (ADR 0012 licensing note).
3. **Drop** the GLB into `assets/models/characters/c<N>_<slug>/` with a `provenance.json`: `id`, `generator`, `licence`, `rig`, `clips`, `prompt`, `source` (the `.glb` file name). Model assets are licensed separately from the code ([assets/LICENSE-ASSETS.md](../../../assets/LICENSE-ASSETS.md)).
4. **Map** the clips in the character's `VisualDef` (`packages/shared/src/data/visuals/`): loop flags, `hitTime`, `range`, `keepRoot`, `layer`.

**Processing** — *as built (M8)*: `npm run assets` (also run by `predev`, `prebuild` and `pree2e`) processes every folder in `assets/models/characters/` into `apps/client/public/models/characters/<id>.glb` (git-ignored), with `@gltf-transform` 4.5, `meshoptimizer` and `sharp`. Steps, in order:
1. **Rename bones:** strip the `mixamorig:` prefix from node names. Extra joints (Innae's `headfront`) are kept.
2. **In place** (the sim moves the unit), on the hips (the skin's root joint) translation track:
   - every clip without `keepRoot`: subtract the frame-0 X/Z from every key (Y untouched), so the clip starts over the unit's origin;
   - loop clips additionally pin hips X/Z to 0: frame-0 subtraction alone leaves Running/Walking swaying 6–8 cm and Boxing_Practice wandering 1.4 m;
   - `keepRoot` clips (death falls) keep their root motion.
3. **`resample`:** lossless keyframe dedup.
4. **`textureCompress`:** WebP (`EXT_texture_webp`), at most 1024², via sharp.
5. **`meshopt`:** reorder + quantize (`KHR_mesh_quantization`) + `EXT_meshopt_compression`. The client decodes it with three's `MeshoptDecoder`.

Clips are **not trimmed**: a `range` is applied at runtime by the animation controller, and the pipeline only validates it. A `range` is only for one-shots other than `death`: the registry rejects a `range` on a `loop: true` clip (three's LoopRepeat wraps at the clip end, so the range would be silently ignored) and on the `death` clip (the controller seeks a held one-shot, and the mixer running past the range end would judder). Trim such a clip in the pipeline instead. Processing is deterministic (same source → same bytes).

**Validation** (the command exits non-zero and writes nothing for a failing character):
- source folder: the id matches `c<N>_<slug>`, a skinned `VisualDef` with that id exists, exactly one `.glb`, `provenance.json` with every field and `id`/`source` matching; every skinned `VisualDef` has a folder
- output: ≤ 1.5 MB (1 500 000 bytes), triangles ≤ 8k, one skin with ≤ 30 joints, textures WebP ≤ 1024², no prefixed bone names, `EXT_meshopt_compression` and `EXT_texture_webp` used
- clips: every clip and variant the `VisualDef` names exists; every `range` end and `hitTime` lies within its clip; loop clips are in place (hips X/Z spread < 0.02 world units, measured on the keys times the Armature's 0.01 world scale)

*Planned:* shared family clip packs (signature clips stay in the unit's GLB), decimation for sources over budget, emissive masks.

At runtime — *as built (M8)*, `packages/visuals` (`@arena/visuals`, client-only: imports `three` and `@arena/shared`'s public API, ESLint-enforced):
- `loadUnitModel(def, url)` loads a skinned visual's GLB once per visual id (`GLTFLoader` + `MeshoptDecoder`, imported lazily; concurrent calls share the promise, a failed load is retried next time) into a `UnitModelTemplate`:
  - every material swapped for `MeshLambertMaterial({ map })` (the GLB's own disposed);
  - clips and their durations indexed by source name (untrimmed);
  - an upper-body copy (`<clip>.upper`: only the tracks of `Spine` and its descendants) of every clip an action can play (the attack variants and every action clip), except those marked `layer: 'full'`;
  - the bind-pose height (× `def.scale`).
- `instantiate(template)` gives a `UnitModel`: the skeleton cloned (`SkeletonUtils.clone`), geometry, texture and clips shared, the material cloned per unit (so one unit fades alone, still one draw call). An inner group carries `scale` and `yawOffset`; the caller sets the sim pose on `root`.
- `applyFade(material, opacity)` is the one hashed-alpha fade (alphaHash, opaque pass, no sorting, opacity 1 never discarded); the instanced placeholder bodies use the same helper per instance (`makeInstanceFadeable` + `applyInstanceFade`, attribute `instanceOpacity`).
- The client wires it through its unit views (`apps/client/src/render/viewFactory.ts`, [client](../client.md#unit-views-as-built-m8)): a unit whose visual is skinned shows the instanced placeholder until its template loads, then its own `UnitModel` + `AnimationController`; see [Runtime wiring (client)](#runtime-wiring-client).
- *Planned:* `loadClipPack(family)` (shared family clip packs) and a crowd body kind behind the same view interface (callers never know whether the unit is a single skinned unit or part of an instanced crowd, LSP/OCP).

**Budgets (*draft*):**

| Unit | Triangles | Bones | Texture |
|---|---|---|---|
| Hero | ≤ 8k (raised in M8) | ≤ 30 | ≤ 1024² (WebP) |
| Boss | ≤ 8k | ≤ 40 | ≤ 1024² |
| Creep | ≤ 800 | ≤ 20 | Shared 256² atlas |

## Animation
**As built (M8, `packages/visuals`).** Two parts: a pure `decide()` and an `AnimationController` that turns its decisions into mixer calls.

- **`decide(def, clipDurations, input)` (pure).** `AnimInput` is plain state from the mirror, every tick on the render timeline of the synced ticks:
  - `nowTick`, the interpolated `speed`, the `moveSpeed` stat;
  - `dead` (+ `deadSinceTick` when known);
  - `action` = the `ActionView` `{ kind: attack | cast, slot (CASTABLE_SLOTS[view.slot]), style (attacks: ATTACK_STYLES[view.style]), seq, startTick, hitTick }`, or null for `none`;
  - `dash` = `{ startTick, durationTicks }` while a `DashView` exists;
  - `hurt` (hp dropped this frame).

  It returns a base clip `{ role, clip, timeScale, time? }` and an action `{ key, seq, clip, time, timeScale, layer } | null`.
- **Priority:** death > action active at `nowTick` > dash > hit > locomotion.
  - **Locomotion:** standing (speed ≤ 0.05 u/s) → `idle`; otherwise `run`. A visual may set the optional `walkBelow`: below `walkBelow × moveSpeed` → `walk` (absent = no walk role, one clip at every speed; *as built (M8.1)*, Innae has none). For `run`/`walk`, `ClipMeta.speed` is the clip's natural ground speed, so `timeScale = min(speed / meta.speed, meta.maxTimeScale)` (`maxTimeScale` ≥ 1, optional cap). A missing `walk` falls back to `run` (and back).
  - **Measured stride (M8.1):** Innae's `run` is the `Walking` clip sped up to her ground speed so the feet stay planted. Loop clips are in place (hips X/Z pinned), so the natural speed is read off the feet: `measureStrideSpeed(root, clip, SKELETON_FAMILIES[family].feet)` samples one cycle at 60 Hz in the model root's space and divides the planted feet's backward travel along +Z by their planted time (planted = within 10 % of the foot's height range above its lowest point). `c1_innae.clips.run.speed` = 1.41 u/s (cap 2.5, so her move speed 4 plays at 2.5×, a capped stride); a guard test in `tools/model-pipeline` re-measures the processed GLB and fails when the data drifts > 10 %. The dev gallery lists the measured speed and the timeScale at the unit's move speed. `SKELETON_FAMILIES` (`packages/shared/src/data/visuals/families.ts`) also holds each family's `upperBodyRoot`.
  - **Neutral stop (M8.2):** a unit that stops walking does not crossfade to idle mid-stride. Looping clips have **exit times**: seconds of the source clip where the pose is neutral (the feet passing, about two per `Walking` cycle). `UnitModelTemplate.exitTimes(clip)` returns the data `ClipMeta.exitTimes` when given, else the times detected once per template (lazily, on first use) by `findNeutralTimes(root, clip, feet)`, else `[]` (no feet, no gait). Detection reuses the stride measurement's FK sampler (`sampleFeet`: 60 Hz, root space, +Z forward) and takes the moments the first two feet's forward (z) positions cross, interpolated between samples. A visual with data `exitTimes` needs no feet.
  - **Deferral rules (`AnimationController`, pure timing in `waitToExit(time, timeScale, exitTimes, duration)`):** only locomotion (`run`/`walk`) → `idle` with no action is deferred. On the first such frame the wait is computed: seconds to the next exit time at the walk's current `timeScale`, handling the wrap at the clip end, capped at half a cycle (`duration / 2 / timeScale`), 0 when an exit time is exactly now or the clip has none. During the wait the walk keeps playing at its last `timeScale` (the feet may slide briefly; accepted) and `debug` still reports the walk. The held tempo is floored at 1 (`HOLD_MIN_TIMESCALE`): the ground speed that set it decays towards 0 as she stops, which would otherwise stretch the wait to seconds (found by the M8.2 e2e). When the wait is over (within one frame) the usual crossfade to idle starts. If locomotion is decided again the walk simply continues (no restart, no crossfade, the wait is dropped); an action, hit, death or a dash (still `run`) is never deferred and ends the wait at once. `exitTimes` in data is for loop clips only, ascending and non-negative (registry), and inside the clip (`validateCharacter` in the pipeline, which knows clip lengths).
  - **Dash** without an action over it: `run`, never slower than its natural speed.
  - **Hit:** only while standing with no action and no dash. It plays its `range` once; the controller latches it until the range ends or the unit moves, acts or dies.
  - **Death:** seeks to `nowTick − deadSinceTick` (clamped to its end), or plays from its start when the tick is unknown, and holds the last frame.
- **Clip lookup:** an attack uses `actions.attack`, else `clips.attack`; a cast uses `actions['cast.<slot>']`, else `actions.cast`. An unknown clip shows no action.
- **Variant:** the attack variant is `variants[seq % variants.length]`. The synced `seq` is the same on every client, so the swings alternate identically everywhere.
- **Timing conventions** (seconds of the **source** clip, measured from its start):
  - A clip plays `[range.start, range.end]` (default: the whole clip). The range is applied at runtime: the pipeline does not trim.
  - An action's `time = range.start + (nowTick − startTick) / TICK_RATE × timeScale`, so a reconnect or a late join seeks straight to the right frame.
  - **Windup fit** (`fit: 'windup'`, attacks): `timeScale = (hitTime − range.start) / ((hitTick − startTick) / TICK_RATE)`, with `hitTime` from `variantHitTimes[clip]` (else `hitTime`), so the clip is at `hitTime` on `hitTick`. An instant action (`hitTick === startTick`) is not fitted (`timeScale = speed ?? 1`). A non-finite or non-positive fit falls back the same way.
  - **Dash fit** (`fit: 'dash'`, Innae's Q): the play length is stretched from the cast tick to the dash end (`dash.startTick + durationTicks`, so it includes the dash lead ticks). With no dash (it ended) there is no action.
  - **Q and orders (M8.2):** Innae's Q dash has the data flag `cancelOrders` (`DashEffect`): when the dash resolves, her move goal, attack-move and attack target are dropped (`dropOrders`), so she stands at the dash end; orders issued during the dash run after it (networking.md, `orderView`). The Q clip is `Charged_Spell_Cast` (2.667 s, the whole clip, no `range`), so with the nominal full dash (6 u at 22 u/s = 5.45 ticks + 2 lead ticks = 0.373 s) it plays about 7x fast.
  - Other clips play at `speed ?? 1`.
- **Attack styles:** a status may declare `attackStyle` (data, `ATTACK_STYLES = default | empowered`). The server resolves it when a swing starts and again every windup tick (`attackStyleOf`: the first held status in application order that declares one, else `default`), writes its index to `ActionView.style`, and re-asserts the swing (same timing, new style) whenever the style changes during the windup, including on the hit tick before the hit is processed; a cancelled windup keeps nothing, so the next swing re-resolves (an unconsumed Flay still empowers it). Known edge (accepted): a style status applied in the very tick of the hit (E resolving that tick, after combat) is consumed by that hit with the cast view still showing, so that one swing plays no swing clip. `decide()` looks up `actions['attack.<style>']` first and falls back to `attack` (then the attack role), so a style a visual does not map plays the plain swing; the style clip gets the same variants and windup fit (`hitTime` on `hitTick`). A cast always has style 0. Innae: `attack.empowered` = `Charged_Slash` (draft `hitTime`, tune in the gallery); E itself has no cast clip.
- **Stale action:** an action is active on `[startTick, startTick + playLength / timeScale × TICK_RATE)`. Past its end the base shows, even though the `ActionView` still holds it (an attack view lasts through its recovery). Before its start (the render clock lags the sim) the base shows too. Casts with a cast time would take their duration from ability data (the view carries none); today's casts are instant and end with their clip.
- **Layer:** every action (attack and casts) is full body when standing or dashing, and plays its upper-body copy over the locomotion while moving, so the legs keep running instead of sliding in a strike pose (an attack's recovery and instant casts do not stop movement). `ClipMeta.layer: 'full'` is an override that keeps a clip full body even while moving; no shipped clip uses it.
- **`AnimationController(model, def, mixer?)`:** one per skinned unit, wrapping an `AnimationMixer`. `update(input, dt)` / `dispose()`, with `debug { role, action, clip, timeScale, actionClip, actionTimeScale }` for tools (`__debug.unitAnim` forwards it; the M8.2 e2e reads the action's clip and tempo from it).
  - **Full-body track:** one clip at a time (base role or full-body action). Any change, including a new `seq`, crossfades over `CROSSFADE_SECONDS` = 0.1 s (*draft*).
  - **Upper track:** fades in at `UPPER_LAYER_WEIGHT` = 50. three's mixer averages weights per bone, so the upper clip owns the spine and arms (≈ 98 %) while the legs, absent from it, keep the run.
  - **One-shots** use `LoopOnce` + `clampWhenFinished`, so death holds its last frame.
  - **Seeking:** actions, a starting hit and death (when its tick is known) start at the decided `time`, then run on the mixer clock. They are re-seeked if they drift more than `SEEK_TOLERANCE_SECONDS` (0.05 s × timeScale). Loops never seek.
  - Faded-out actions are stopped once their fade ends.
- **Tests:** `decide` with fixture durations (priority, walk/run threshold, the windup fit within 1/60 s at attack speeds 0.2/0.85/3.0, resume, stale, variant by `seq`, Q fit, attack/W/R upper while moving and full standing, the `full` override, hit); the controller with a fake mixer (crossfades, clamp, seek, drift, upper fade, hit latch) and with three's real mixer (the upper layer owns the spine, the legs keep the run).


**Design (target), of which the above is the first slice:**
- **`AnimationController`:** one per hero or boss view. It wraps an `AnimationMixer` and maps state to clips in three layers:
  - **locomotion:** `idle`/`run` (optionally `walk`). The ground-fitted `timeScale` follows the interpolated speed, capped by `maxTimeScale`.
  - **action:** `attack`/`cast`/`castChannel`, played full-body while standing. While moving, an upper-body variant plays: built at load by filtering the clip's tracks to the spine and up.
  - **reaction:** `hit` (additive), `stun` (loop), `death`.

  Crossfades are ~100 ms (*draft*).
- **Timing fit:** sim timing wins over clip timing.
  - The attack clip's `timeScale` is set so `hitTime / timeScale` equals the sim windup (`period × windupFrac`), so the strike lands when the damage does.
  - Cast clips scale to the cast time. Instant casts play at normal speed.
- **Driven by state, not by the server:**
  - locomotion from the interpolated speed
  - the action from the synced `ActionView { action, slot, seq, startTick, hitTick }` (no events: a new `seq` starts a clip, `hitTick` is where the attack hit lands, so a reconnect can seek into the clip; see [networking](../networking.md))
  - stun from synced `CcFlags`
  - death from `unitDied` (the view becomes a ghost until the death clip finishes)
- **Resumable:** one-shot actions seek to `now − startedAt`, and loops use the same phase. A reconnect or a late join shows the right frame.
- **Procedural overlays** run after `mixer.update`:
  - head look-at toward the current target
  - a slight lean into turns
  - an additive spine flinch on `damageDealt`

  They are cheap bone tweaks, not authored animation.
- **Creep crowds (`CrowdAnimator`, *my call*):**
  - Each creep visual's clips are baked offline into a float **animation texture** of bone matrices per frame.
  - One `InstancedMesh` per creep visual skins in the vertex shader from per-instance `clip`, `time` and `timeScale` attributes, at one draw call per visual.
  - The same state rules apply, evaluated per instance.
  - Fallback: a per-creep `SkinnedMesh` with a reduced mixer update rate and LOD.

### Runtime wiring (client)
*As built (M8):* `apps/client/src/render/animInputs.ts` (`AnimInputs`, `animTicks`) builds each skinned unit's `AnimInput` once per frame, and `UnitViews.update(dt)` runs the controllers.
- **Clock (`nowTick`).** Every tick in `AnimInput` is on the synced sim tick timeline (`ActionView`/`DashView` ticks). `StateMirror.renderTime(renderNow, delay)` is tick-time ms, so:
  - **remote units** animate at the interpolation render time, `renderAt / tickMs`, ~100 ms (2 ticks) behind the newest patch: the same instant their interpolated position is drawn at, so a swing and the unit's motion stay together;
  - **the own hero** (drawn at its predicted present) animates at `(renderAt + delay) / tickMs`: the latest server tick plus the time since it arrived. Its actions come from the server (no local prediction of casts), so a new `ActionView` starts at once, within a tick of its `startTick`.
  - Before the mirror's clock is calibrated: the latest patch tick (own) and the same delay behind it (remote).
- **Speed:** the own hero's from its predicted pose delta per frame, smoothed with a 0.06 s time constant (a jump over 3 u, a teleport or snap correction, is ignored); every other unit's from `InterpolationBuffer.velocity()` (the two newest snapshots).
- **Action:** the synced `ActionView` (`action` 1 = attack, 2 = cast with `slot` → `CASTABLE_SLOTS[slot]`; 0 = none → null), with its `seq`, `startTick`, `hitTick`.
- **Dash:** while a `dashView` exists, `{ startTick, durationTicks }` with `startTick` = the dash's first moving tick and `durationTicks = |pose when the view first appears → (toX, toY)| / speed × TICK_RATE`, kept for that dash. The pose is the drawn one (remote: interpolated, still before the dash; own: predicted, possibly a step into it).
- **Death:** `deadSinceTick` = the clock on the first frame `dead` is seen. A unit already dead on its first frame (late join, reconnect) gets `now − LATE_DEATH_TICKS` (60 s), so the fall is not replayed and the last frame shows. A dead skinned unit stays drawn (no ring, no bars); a dead placeholder is hidden.
- **Hurt:** the hp dropped since the unit's previous frame.
- **Facing:** the body root takes `facingToRotationY(shown)`, where `shown` is the unit's facing smoothed towards the sim one (the own hero: predicted facing; others: synced `facing`) by `FacingSmoother`/`stepYaw` in `UnitViews.setPose` (*as built, M8.1*): an exponential, frame-rate-independent turn the short way round, `halfLife = turnTime / log2(180 / 2)` so a 180 degree turn settles within 2 degrees after the visual's `turnTime` (default 0.15 s); it snaps on first sight, dash start, respawn or a position jump beyond `SNAP_DISTANCE`. Dash start and respawn come from `PoseEventTracker` (`render/poseEvents.ts`), which observes every unit once per frame whatever its body kind (a placeholder hero dashes too); each event is true for that frame only, and `AnimInputs.build` reads its `dashStarted` for the dash duration. Visual only: the sim facing is unchanged. The model's inner group adds `yawOffset`, so a model facing +Z in its own space looks along the sim facing.
- **Opacity:** untargetable units use `applyFade` on the unit's own material (0.5).
- **Lifecycle:** the roster's skinned visuals are preloaded and GPU-warmed at startup (`UnitViews.preload`, `createModelWarmer`: texture upload, `compileAsync`, then one real few-pixel draw per program, materials kept so the programs stay cached); placeholder until the template is loaded and warmed; a removed unit never attaches; a failed load keeps the placeholder (warned once per visual id); `remove` disposes the controller and the unit's material and bone texture; WebGL context loss disposes every skinned model, and restore re-instantiates them from the cached templates.

### Dev model gallery (as built, M8)
`apps/client/dev/models.html` + `apps/client/src/dev/modelGallery.ts` (pure list model in `galleryModel.ts`, unit-tested). It is a Vite dev-server page only: open **http://localhost:5173/dev/models.html** while `npm run dev` runs. `vite build` bundles only `index.html`, so the page and its code are not in `dist` (checked in M8).
- Lists every skinned visual of `VISUAL_DEFS` (a select) and one button per clip role and per action, attack variants expanded (`attack 1`, `attack 2`). It loads the model with the same `loadUnitModel`/`instantiate` as the game and drives a plain `AnimationMixer`: a clip plays over its data `range` (or the whole clip with the checkbox) and loops or holds at its end.
- A **timeScale** slider (raw; in the game `fit`/`speed` rescale it), and a **scrubber** showing the clip's length, the played range (blue) and the **hitTime** (yellow marker, flashes as the playhead crosses it).
- **Clip time and stepping (M8.2):** a numeric clip-time readout, **Pause**/**Resume**, **-1 frame**/**+1 frame** (1/60 s of clip time, wrapping a loop) and neutral-time marks on the scrubber: green = detected from the feet, orange = data `exitTimes`; the panel also prints the detected values as an `exitTimes: [...]` line to copy into data. **Walk (controller)** / **Stop now** drive the real `AnimationController` (the same deferral code, not a copy) with the visual's `run`/`walk` clip: Walk plays it, Stop now sets the speed to 0 so it continues to the next exit time and crossfades to idle; the readout shows the controller's role and the walk's clip time (pause and step work on it too).
- Axes and a red arrow along the sim facing (+x): the model must look along the arrow, which is how `yawOffset` is checked. A view-yaw slider turns the camera.
- Purpose: tune `hitTime`, `range`, `yawOffset` and `scale` in `packages/shared/src/data/visuals/<id>.ts` by eye.

## Other view systems
- **TelegraphSystem:** ground decals from `castStarted.telegraph` that fill over `castEndsAt` (enemy red, ally team colour).
- **AreaViewSystem / ProjectileViewSystem:** pooled meshes and particle emitters keyed by `visual` id (arc bolts, static fields, rune circles).
- **HealthBarSystem:** one instanced quad batch for every health bar (not DOM), plus status icons from an atlas.
- **GroundRingSystem:** one instanced batch of team-coloured rings under units, plus a selection highlight.
- **DamageNumberSystem:** pooled sprites with a pop-up tween. Big numbers are abbreviated (uncapped levels: `1.2k`).
- **VFX** (particles, trails, beams, glows) are code-defined emitters in `packages/visuals/vfx/`, triggered by events and attached to sockets.

## Look
- Stylized fantasy/sci-fi, readable from the ~55° camera at phone size: chunky proportions, clear silhouettes, saturated team-distinct palettes.
- `MeshToonMaterial` (3–4 step gradient) or Lambert with a palette texture, a **rim light** term for separation, and **emissive** accents (runes, energy cores) with a cheap bloom on the high tier only. Materials are replaced at load with the shared `MaterialPalette` variants (skinning enabled).
- Optional inverted-hull outline on heroes and bosses (medium and high tiers).
- Blob shadow decals under every unit. A real shadow map only on the desktop high tier.
- Arena: an arcane/tech battleground (rune-carved stone, glowing conduits, force-field boundary) generated from the map data, plus a few static set-dressing GLBs **outside** the playable zone (no obstacles in v1).

## Tests
- **`AnimationController` with a fake mixer:**
  - state and events select the right clip and layer
  - crossfades start
  - the death clip wins over everything
- **Timing fit:** for attack speeds 0.8 and 3.0, the attack clip's scaled `hitTime` equals the sim windup within one frame.
- **Resume:** seeking an action to `now − startedAt` gives the same pose as playing it from the start.
- **`CrowdAnimator`:** the texture row/column for (clip, time) is correct, and loop wrap and clamp behave at clip ends.
- **Pipeline validation script** runs on every GLB and clip pack in CI: bones, clip set, `hitTime`, budgets.
- **Visual smoke** (Playwright, `e2e/model.spec.ts`) of the dev gallery page `/dev/models.html`: it lists `c1_innae` with every role and action button, plays a clip and screenshots it. `galleryModel.test.ts` unit-tests the clip list.
- **In-game e2e** (`e2e/model.spec.ts`, desktop + Pixel 7 landscape, `?sandbox=1&hero=unit.innae`): skinned body, run/idle, attack, `cast.Q` and death through `__debug.unitAnim`, plus draw calls <= placeholder hero + 2 and a measured fps. M8.1 cases: while walking `unitAnim` reports `clip` `Walking` and `timeScale` <= `maxTimeScale`; a reversal sampled every animation frame through `__debug.unitYaw` has every frame's turn within the ease's analytic bound for that frame length (a 180 degree turn exceeds 90 degrees in one frame above ~23 ms at `turnTime` 0.15 s), no overshoot, settles within 5 degrees of its target within 250 ms and stays there; after a Q the shown yaw is within 5 degrees of the dash heading on the first frame the hero has moved. M8.2 cases: Q shows `cast.Q` with `Charged_Spell_Cast` (the fitted tempo is read from `actionTimeScale`) and, after a prior far right-click (desktop), she stands at the dash end; E shows no cast action and the next swing is `attack.empowered` (`Charged_Slash`), once, then `attack`; R shows `Skill_01`; after a stop the walk is held at most half a cycle (at the held tempo, plus slack) and then `idle`; the gallery has the clip time, pause/step, the neutral marks and a stop preview that ends in idle.

## Open questions
- **Non-humanoid rigs:** Meshy's quadruped/custom rigs or hand rigging in Blender? Decide on the first drone or beast creep.
- **Bone budget:** is ≤ 30 humanoid bones enough for capes and hair, or do those need a few spring bones driven in code?
- **Licensing:** confirm the Mixamo embedded-use terms and the Meshy plan licence before release (ADR 0012).
- **Outlines:** on creeps too, or only heroes and bosses? (*draft:* heroes and bosses)
