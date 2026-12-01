# ADR 0012: Skinned skeletal animation (Meshy.ai + Mixamo)

**Status:** accepted (owner decision, 2026-11-30). **Supersedes [ADR 0007](0007-code-driven-animation.md).**

## Context
- [ADR 0007](0007-code-driven-animation.md) built every unit from rigid, separable parts. All motion came from code presets, and skeletal rigs were ruled out. Its reasoning was that rigs and keyframed clips don't scale with AI-generated meshes.
- That reasoning no longer holds. Meshy.ai generates the model and can auto-rig it and attach clips from its motion library. Mixamo auto-rigs humanoids and has a large free clip library. Rigging a generated model now takes minutes, not an artist's day.
- ADR 0007's main risk was rigid-part motion looking stiff next to the skinned animation players expect from a Heroes of the Storm-like game. Skinned animation removes that risk.

## Decision
- **Every unit is a skinned GLB** (`THREE.SkinnedMesh`) on a standard skeleton. This covers heroes, bosses and creeps.
  - **Generate in Meshy.ai.**
  - **Rig with Meshy auto-rigging or Mixamo.**
  - **Clips come from the Mixamo and Meshy libraries.**
  - **Record provenance:** the generator, prompt, rig tool and clip sources go in `assets/<id>/provenance.json`.
- **One bone naming per skeleton family.**
  - Humanoids use Mixamo bone names, normalised by the pipeline (prefix stripped, finger bones dropped). So one **shared humanoid clip pack** drives every humanoid model, which keeps ADR 0007's "every animation works on every model" property.
  - Non-humanoids (quadrupeds, drones) get their own family and clip pack.
- **A standard clip set per family:** `idle`, `run`, `attack` (one or more variants), `cast`, `castChannel`, `hit`, `stun`, `death`, `spawn`, `victory`. Each clip has metadata in `data/visuals.ts`: loop flag and `hitTime` (the strike moment).
- **Three.js `AnimationMixer` plays the clips.** This replaces ADR 0007's ban on mixers and rigs.
- **Code still decides what plays and when.** The `AnimationController` maps synced sim state and events to clips:
  - It sets `timeScale` so `run` matches the interpolated speed, and so the `attack` clip's `hitTime` lands at the end of the sim windup.
  - It crossfades between clips.
  - It seeks an action to `now − startedAt`, so a reconnect resumes mid-clip.

  Small procedural overlays after the mixer update are allowed: head look-at, lean into turns, an additive hit flinch. VFX stay code.
- **Creep crowds use baked animation textures** (*my call*, to prove early in the animation milestone):
  - Bone matrices per clip frame are baked into a float texture.
  - One `InstancedMesh` per creep visual skins in the vertex shader from per-instance clip and time attributes. Draw calls stay one per visual.
  - Heroes and bosses use per-unit `SkinnedMesh` + `AnimationMixer`.
- **Retired:** the rigid-part convention, the `(t, params) → part transforms` preset library and procedurally built creeps. The "figurine" name goes with them. The planned `packages/figurines` becomes **`packages/visuals`**: the model loader, animation controller, crowd animator and VFX primitives (*my call*).

Details are in [rendering-animation.md](../architecture/systems/rendering-animation.md).

## Consequences
- **+** Fluid, industry-standard motion that fits the art target.
- **+** No animation is authored in code.
- **+** Every unit comes from one pipeline. This also removes ADR 0007's second risk: primitive creeps clashing with AI-generated heroes.
- **+** Off-the-shelf tooling: GLB import, `AnimationMixer` and crossfades are mature in Three.js.
- **−** **Mobile cost.**
  - Skinning costs more than rigid transforms.
  - Bone counts are budgeted (*draft:* ≤ 30 bones per humanoid after dropping fingers).
  - The creep crowd path, baked textures plus a custom vertex shader, is a tooling and shader task that must hit the 100-creep, < 150-draw-call budget.
  - Fallback if baking slips: a per-creep `SkinnedMesh` with a reduced mixer update rate and LOD.
- **−** **Download size.** Clips add bytes. Clip packs are shared per skeleton family and loaded once, with quantised keyframes and meshopt compression, to stay inside the < 10 MB initial budget.
- **−** **Clip timing differs from sim timing.** Library clips have their own strike frames. `hitTime` metadata plus `timeScale` fitting align them. Very fast attack speeds may need a dedicated short clip.
- **−** **Non-humanoid rigs are less proven.** Meshy lists quadruped and custom rigs, and Mixamo is humanoid-only. *Verify* quality on the first non-humanoid creep.
- **−** **Licensing (*verify* before release).**
  - Mixamo content is royalty-free when embedded in a game, but redistributing the raw files isn't allowed. A browser game serves its GLBs publicly, so clips ship only inside our own processed, compressed GLBs, never as the downloaded FBX. Confirm against Adobe's current terms.
  - Meshy free-tier output is CC BY 4.0 (attribution required). Paid plans give a private licence. Confirm the plan and terms used for shipped assets.
