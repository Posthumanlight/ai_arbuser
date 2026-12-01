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
1. **Generate** in Meshy.ai in the stylized fantasy/sci-fi direction. Record the tool, model version and prompt in `assets/<id>/provenance.json`.
2. **Rig** with Meshy auto-rigging, or with Mixamo for humanoids. Record which one in provenance.
3. **Clips:** pick from the Mixamo/Meshy libraries to fill the family's standard clip set, then:
   - trim
   - set the loop flags
   - mark `hitTime`
   - resample and quantise keyframes

   Shared clips go into the family clip pack, and signature clips into the unit's own GLB.
4. **Decimate** to the triangle budget, bake a small palette/atlas texture and mark the emissive regions (runes, energy cores).
5. **Export** GLB: a Blender script converts Mixamo FBX and normalises bone names. Compress with meshopt/Draco. Raw downloaded FBX files are never shipped (ADR 0012 licensing note).
6. **Validate:**
   - bone names and count
   - the complete clip set
   - `hitTime` present on attack and cast clips
   - triangle count, texture size and bounding box

At runtime:
- `loadUnitModel(glbUrl)` returns a `UnitModel`.
- `loadClipPack(family)` loads each family's clips once. Clips are shared `AnimationClip` objects bound per model.
- `ViewFactory.create(visualId)` picks the GLB, family and clip metadata from `data/visuals.ts`. Callers never know whether the unit is a single skinned unit or part of an instanced crowd (LSP/OCP).

**Budgets (*draft*):**

| Unit | Triangles | Bones | Texture |
|---|---|---|---|
| Hero | ≤ 4k | ≤ 30 | ≤ 512² palette/atlas |
| Boss | ≤ 8k | ≤ 40 | ≤ 1024² |
| Creep | ≤ 800 | ≤ 20 | Shared 256² atlas |

## Animation
- **`AnimationController`:** one per hero or boss view. It wraps an `AnimationMixer` and maps state to clips in three layers:
  - **locomotion:** `idle`/`run`. `run`'s `timeScale` follows the interpolated speed.
  - **action:** `attack`/`cast`/`castChannel`, played full-body while standing. While moving, an upper-body variant plays: built at load by filtering the clip's tracks to the spine and up.
  - **reaction:** `hit` (additive), `stun` (loop), `death`.

  Crossfades are ~100 ms (*draft*).
- **Timing fit:** sim timing wins over clip timing.
  - The attack clip's `timeScale` is set so `hitTime / timeScale` equals the sim windup (`period × windupFrac`), so the strike lands when the damage does.
  - Cast clips scale to the cast time. Instant casts play at normal speed.
- **Driven by state, not by the server:**
  - locomotion from the interpolated speed
  - the action from synced `AttackState.phase` / `Casting` plus the `attackStarted`/`castStarted` events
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
- **Visual smoke** (Playwright screenshot) of the dev gallery page `/dev/models`, showing every model with every clip, for reviewing generated assets side by side.

## Open questions
- **Non-humanoid rigs:** Meshy's quadruped/custom rigs or hand rigging in Blender? Decide on the first drone or beast creep.
- **Bone budget:** is ≤ 30 humanoid bones enough for capes and hair, or do those need a few spring bones driven in code?
- **Licensing:** confirm the Mixamo embedded-use terms and the Meshy plan licence before release (ADR 0012).
- **Outlines:** on creeps too, or only heroes and bosses? (*draft:* heroes and bosses)
