# Rendering, rigid-part models and code-driven animation

> **Runs on:** client only (per frame) · **Location:** `packages/figurines/` (building blocks), `apps/client/src/view/` (view systems)
> **Rules:** CLAUDE.md "Rendering & art" · **Decision:** [ADR 0007](../../adr/0007-code-driven-animation.md)

## Purpose
Turn mirrored sim state and cosmetic events into stylized fantasy/sci-fi characters that walk, strike, cast and fall. All motion comes from a shared **preset library** in code that works on any model.

"Figurine" in code names means **a model built from rigid, separable parts** (the action-figure analogy that makes code-only animation of AI-generated models possible). It does not describe the art style.

## Rigid-part convention (the contract)

```ts
type PartName = 'body' | 'head' | 'armL' | 'armR' | 'weapon' | 'legL' | 'legR' | `extra${string}`;

interface FigurineParts {
  root: THREE.Object3D;                       // world transform (sim position/facing)
  parts: Partial<Record<PartName, THREE.Object3D>>;   // each pivoted at its joint
  rest: Partial<Record<PartName, PartTransform>>;     // rest pose captured at build
  height: number;                             // for health bar / VFX anchors
}
interface PartTransform { px: number; py: number; pz: number; rx: number; ry: number; rz: number; sx: number; sy: number; sz: number }
```

- `body` is required. Every other part is optional; presets must tolerate missing parts (a swarmling may have no arms, a drone no legs).
- `extra*` parts (capes, shoulder plates, floating crystals, backpack thrusters) get **secondary motion** automatically: a damped spring on the parent's motion. This is cheap and hides rigidity.
- Pivots: arms at the shoulders, head at the neck, weapon at the grip, legs at the hips. The pivot convention is checked by a validation script for GLBs.
- The team-coloured **ground ring** is a separate decal (shared instanced batch), not a model part.

## Two asset sources, one interface
1. **AI-generated GLB (heroes, bosses):** offline pipeline in `tools/figurine-pipeline/`:
   1. generate in the stylized fantasy/sci-fi direction (record the tool, model version and prompt in `assets/<id>/provenance.json`)
   2. decimate to the triangle budget
   3. split or name parts per the convention (manual or assisted)
   4. set pivots
   5. bake to a small palette/atlas texture
   6. mark emissive regions (runes, energy cores)
   7. meshopt/Draco compress
   8. validate (names, pivots, triangle count, texture size, bounding box)

   At runtime, `loadFigurine(glbUrl)` returns `FigurineParts`.
2. **Procedural (creeps, props, placeholders):** `buildFigurine(recipe)` composes low-poly shapes (bevelled boxes, capsules, cones, crystals) from a `FigurineRecipe` in `data/visuals.ts`: shape, size, palette, accessories and emissive accents. Geometries are cached per recipe part, and materials come from the shared `MaterialPalette`. Any creep can switch to a GLB by changing its visual def ([ADR 0007](../../adr/0007-code-driven-animation.md) style-risk note).

`ViewFactory.create(visualId)` picks the source from `data/visuals.ts`. Callers never know which one it was (LSP/OCP).

**Budgets (*draft*):**

| Unit | Triangles | Texture |
|---|---|---|
| Hero | ≤ 4k | ≤ 512² palette/atlas |
| Boss | ≤ 8k | ≤ 1024² |
| Creep | ≤ 800 | Shared 256² atlas |

## Animation preset library

```ts
type AnimPreset = (t: number, p: AnimParams, out: PoseAccumulator) => void;
// t: seconds since preset start (or loop phase); p: { speed, intensity, dir, seed, duration }
// out: additive per-part offsets (no allocation): out.add('armR', { rx: …, }), out.addRoot({ py: … })
```

| Preset | Kind | Motion |
|---|---|---|
| `idleBreathe` | loop | Slow body rise and fall, a slight head turn, weapon sway |
| `strideWalk` | loop, speed-scaled | Legs swing, body bobs and leans into the direction, arms counter-swing |
| `hoverGlide` | loop | For units without legs (drones, spirits): bob plus tilt into motion |
| `heavyStomp` | loop | Slow, weighty walk with a body drop on each step (brutes, bosses) |
| `attackSwing` | one-shot (windup/strike/recover timed to attack phases) | Weapon arm arcs with overshoot, body twists |
| `attackLunge` | one-shot | Root lunges forward and back (unarmed creeps) |
| `attackShoot` | one-shot | Recoil on the arm and body, muzzle flash anchor on `weapon` |
| `castChannel` / `castRaise` / `castForward` | one-shot, cast-time-scaled | Arms raise or thrust; channel holds the pose with an energy shimmer |
| `hitFlinch` | one-shot, additive | Short knock-back tilt plus an emissive flash |
| `stunReel` | loop while stunned | Head lolls, body sways, stun VFX above the head |
| `deathCollapse` | one-shot | Knees buckle, the body falls, parts settle (bosses: parts scatter), then dissolve |
| `spawnWarpIn` | one-shot | Portal/teleport materialisation (scale and emissive ramp) |
| `victoryPose` | one-shot | Weapon raised, a short flourish |

- Presets are **pure functions of time**, so they are deterministic, testable and resumable after a reconnect.
- **Anti-stiffness rules:** every one-shot uses eased curves with overshoot and follow-through, and `extra*` parts get spring-based secondary motion. Strike frames are emphasised with VFX (trails, sparks) rather than more limb motion.
- **Layering:** `AnimationController` keeps per-entity layers. `locomotion` (idle/walk by speed) comes first, then an `action` layer (attack/cast, overrides the arms and body), then `additive` (flinch, stun reel). The final pose is `rest + Σ layer offsets × weights`, with short (~80 ms) weight crossfades.
- **Driven by state, not by the server:**
  - locomotion from the interpolated speed
  - action from synced `AttackState.phase` / `Casting` plus the `attackStarted`/`castStarted` events
  - stun from synced `CcFlags`
  - death from `unitDied` (the view becomes a ghost until the collapse finishes)
- **Instanced creeps:** the same presets write to a per-instance matrix buffer (one `InstancedMesh` per part per visual). The `PoseAccumulator` interface hides whether the target is an `Object3D` or an instance slot.

## Other view systems
- **TelegraphSystem:** ground decals from `castStarted.telegraph` that fill over `castEndsAt` (enemy red, ally team colour).
- **AreaViewSystem / ProjectileViewSystem:** pooled meshes and particle emitters keyed by `visual` id (arc bolts, static fields, rune circles).
- **HealthBarSystem:** one instanced quad batch for every health bar (not DOM), plus status icons from an atlas.
- **GroundRingSystem:** one instanced batch of team-coloured rings under units, plus a selection highlight.
- **DamageNumberSystem:** pooled sprites with a pop-up preset. Big numbers are abbreviated (uncapped levels: `1.2k`).
- **VFX** (particles, trails, beams, glows) are code-defined emitters in `packages/figurines/vfx/`, triggered by events.

## Look
- Stylized fantasy/sci-fi, readable from the ~55° camera at phone size: chunky proportions, clear silhouettes, saturated team-distinct palettes.
- `MeshToonMaterial` (3–4 step gradient) or Lambert with a palette texture, a **rim light** term for separation, and **emissive** accents (runes, energy cores) with a cheap bloom on the high tier only.
- Optional inverted-hull outline on heroes and bosses (medium and high tiers).
- Blob shadow decals under every unit. A real shadow map only on the desktop high tier.
- Arena: an arcane/tech battleground (rune-carved stone, glowing conduits, force-field boundary) generated from the map data, plus a few static set-dressing GLBs **outside** the playable zone (no obstacles in v1).

## Tests
- Each preset: `t = 0` and the end of a one-shot return near-rest offsets, and output is finite for random params (property test).
- Missing parts don't throw. `PoseAccumulator` with an instanced target and with an `Object3D` target gives the same matrices.
- Pipeline validation script runs on all GLBs in CI.
- Visual smoke (Playwright screenshot) of the dev gallery page (`/dev/figurines`) showing every model with every preset, for reviewing AI-generated assets and procedural creeps side by side.

## Open questions
- If rigid-part animation still reads as too stiff for the Heroes of the Storm-like target after the first hero, switch to procedural skinned animation (code-driven bones, same preset API)? That would need a new ADR.
- Outlines on creeps too, or only heroes and bosses? (*draft: heroes and bosses*)
