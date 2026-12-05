# M8.3 Dead Blending Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace three.js `crossFadeTo` for every full-body animation switch with dead blending (frozen, velocity-extrapolated source pose, eased into the new clip), and remove M8.2's neutral stop.

**Architecture:**
- **Pure core:** pure math (`smoothstep`, `blendWeight`, `decayedOffset`) plus a `DeadBlender` that preallocates per-bone buffers and runs as a post-mixer pass over bone-local transforms.
- **Controller:** `AnimationController` stops the old full-body action at once and calls `blender.begin(blendFor(next))`. The upper layer keeps its fades.
- **Data:** tunables live in visual data, with defaults and per-clip overrides.

**Tech Stack:** TypeScript strict ESM, three 0.187 (AnimationMixer, Quaternion/Vector3), Vitest, Playwright.

**Spec:** [docs/milestones/m8-3-dead-blending.md](../../milestones/m8-3-dead-blending.md). Background: [rendering-animation.md](../../architecture/systems/rendering-animation.md); Holden, "Dead Blending" (2023).

## Global Constraints
- **TypeScript:** strict, no `any`.
- **Package purity:** `packages/visuals` imports only three + `@arena/shared`; `packages/shared` stays pure.
- **No character-specific code:** no clip names or hero ids in logic.
- **Single sources:**
  - `deadBlend.ts` is the only blend math
  - `blendFor` is the only resolution of blend params (clip override > visual > `DEFAULT_BLEND`)
  - `groundTimeScale` stays the only tempo fit
- **Hot path:** no per-frame allocation in `DeadBlender.apply`/`capture` or the controller.
- **Values:**
  - `DEFAULT_BLEND = { seconds: 0.25, decayHalfLife: 0.08 }` (*draft*)
  - the upper layer keeps a fade (rename to `UPPER_FADE_SECONDS`, value unchanged at 0.1)
- **Removal:** remove `exitTimes`, `neutralTimes`, `waitToExit`, `deferStop`, `heldTempo`, `HOLD_MIN_TIMESCALE` (code, data, registry, pipeline, loader, gallery, tests, exports). Keep `sampleFeet` (used by `measureStrideSpeed`).
- **Repo rules:**
  - No commits, no branch changes.
  - Don't kill processes on ports 2567/5173 you didn't start.
  - Vitest from PowerShell only.
  - Keep files valid UTF-8.

## Review Focus
1. **Velocity spike after a hitch, tab return, teleport or reconnect seek:** the frozen pose must not fling bones. Covered by velocity zeroed on an invalid dt plus a clamp. → T1 test.
2. **A transition during an active blend** (stop, then attack within 0.1 s): no visible jump. → T1 continuity test, T2 controller test.
3. **Quaternion sign flips:** the frozen-vs-target slerp must take the shortest arc. → T1 test.
4. **Death clamp and hit latch still work** with the full layer stopped at once instead of crossfaded. → T2 tests.
5. **Units removed or disposed mid-blend:** no leak, no write to disposed bones. → T2 test.

---

### Task 1: Dead-blend core + data

**Files:**
- Create: `packages/visuals/src/deadBlend.ts` (+ `deadBlend.test.ts`)
- Modify:
  - `packages/shared/src/data/visuals/types.ts` (`BlendParams`, `SkinnedVisual.blend?`, `ClipMeta.blend?`)
  - `packages/shared/src/data/visuals/index.ts` (`DEFAULT_BLEND`)
  - `packages/shared/src/data/registry.ts` (`0 < seconds ≤ 1`, `decayHalfLife > 0`), `packages/shared/src/index.ts`
  - `packages/visuals/src/index.ts` (exports)
- Tests: `deadBlend.test.ts`, `packages/shared/src/data/visuals/visuals.test.ts`

**Interfaces:**
- Produces:
  - `interface BlendParams { readonly seconds: number; readonly decayHalfLife: number }`
  - `DEFAULT_BLEND: BlendParams`
  - `smoothstep(x: number): number`
  - `blendWeight(t: number, seconds: number): number`
  - `decayedOffset(v: number, t: number, halfLife: number): number`
  - `class DeadBlender { constructor(bones: readonly Object3D[]); begin(p: BlendParams): void; apply(dt: number): void; capture(dt: number): void; readonly progress: number | null; reset(): void }`
  - `blendFor(def: SkinnedVisual, meta: ClipMeta | undefined): BlendParams`

- [ ] **Step 1: Write the failing tests:**
  - **`smoothstep` / `blendWeight`:**
    - 0 at t = 0, 1 at `seconds`, monotone
    - near-zero slope at both ends (finite differences)
    - clamped outside [0, seconds]
  - **`decayedOffset`:**
    - 0 at t = 0
    - initial slope ≈ v
    - t → ∞ gives `v·halfLife/ln2`
  - **`DeadBlender` on a synthetic 2-bone rig (plain `Object3D`s):**
    - a constant-velocity bone coasts after `begin` and converges
    - right after `begin` the output equals the frozen pose; at `seconds` it equals the mixer (target) pose
    - quaternion targets with an opposite sign take the shortest arc (Review Focus 3)
    - `capture` with dt > 0.1 or dt ≤ 0 zeroes velocity (Review Focus 1)
    - velocity is clamped to a named maximum
    - `begin` during an active blend leaves the output continuous across the call (Review Focus 2)
    - `apply`/`capture` allocate nothing (spy on `Vector3`/`Quaternion` constructors, or count via a wrapper)
  - **`blendFor`:** clip override > visual > default.
  - **Registry:** `seconds: 0`, `seconds: 2` and `decayHalfLife: 0` are errors.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Positions: `src = frozen + vel · decayedFactor(t)`.
  - Rotations: angular velocity in axis-angle (from consecutive outputs, shortest arc); `src = exp(ω · decayedFactor(t)) · frozenQ`.
  - Output: lerp/slerp `src` toward the current bone (mixer) value by `blendWeight(t)`.
  - Preallocate `Float32Array`s and scratch objects.
- [ ] **Step 4: Run** the gate and `npm run build`. Expected: green.

### Task 2: Controller integration + removal of the neutral stop

**Files:**
- Modify:
  - `packages/visuals/src/animationController.ts` (`setFull` switch → stop old + `blender.begin`; frame order mixer → apply → capture; `debug.blending`; `UPPER_FADE_SECONDS`; remove `deferStop` / `heldTempo` / `HOLD_MIN_TIMESCALE` / walk / `stopLeft` / the `exitTimes` hook)
  - `packages/visuals/src/animationCore.ts` (constant names)
  - `packages/visuals/src/loadUnitModel.ts` (remove `exitTimes`; expose the skeleton bones for the blender if needed)
  - `packages/visuals/src/index.ts`
  - `packages/shared/src/data/visuals/types.ts` + `registry.ts` (remove `exitTimes`)
  - `tools/model-pipeline/src/validate.ts` + `pipeline.test.ts` (remove `exitTimes` checks)
  - `apps/client/src/dev/modelGallery.ts` (drop the exit marks; keep compiling — the full gallery rework is T3)
- Delete: `packages/visuals/src/neutralTimes.ts`, `neutralTimes.test.ts`, `waitToExit.ts`, `waitToExit.test.ts`
- Tests: `animationController.test.ts`, a new real-mixer integration test

**Interfaces:**
- Consumes: T1 `DeadBlender`, `blendFor`.
- Produces: `AnimationController.debug.blending: number | null`.

- [ ] **Step 1: Write the failing tests:**
  - **Controller (fake mixer + spy blender):**
    - every full-body switch (walk→idle, idle→walk, action→idle, hit, death) calls `begin` with `blendFor(def, meta)` and stops the previous action at once (no `crossFadeTo`)
    - walk→idle switches in the same frame `decide()` returns idle
    - upper-layer `fadeIn`/`fadeOut` are unchanged
    - death clamps on its last frame and the hit latch still holds (Review Focus 4)
    - dispose mid-blend: no further bone writes (Review Focus 5)
  - **Integration (three `AnimationMixer` + `DeadBlender` on a tiny 2-bone rig with a "walk" swinging clip and an "idle" still clip):**
    - after the stop, no bone keeps oscillating
    - each bone approaches the idle pose monotonically after the coast and reaches it by `seconds`
  - **Removal:** `exitTimes` is gone from data types / registry / pipeline (compile + existing tests adapted).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run assets`, the gate and `npm run build`. Expected: green.

### Task 3: Gallery, e2e, docs, results

**Files:**
- Modify:
  - `apps/client/src/dev/modelGallery.ts` + `galleryModel.ts`: the "stop now" preview through the real controller; "blend seconds" / "decay half-life" sliders overriding the visual live; a copyable `blend: { seconds: …, decayHalfLife: … }` line
  - `apps/client/src/render/viewFactory.ts` (`unitAnim` debug gains `blending`)
  - `e2e/model.spec.ts` (replace the M8.2 stop-hold assertions)
- Docs:
  - `docs/architecture/systems/rendering-animation.md`: dead blending; neutral stop removed; foot IK as future work
  - `docs/architecture/data-content.md`: `blend`; `exitTimes` removed
  - `docs/milestones/m8-2-animation-fixes.md`: a note that its neutral stop is superseded by M8.3
  - `docs/milestones/m8-3-dead-blending.md` Results

- [ ] **Step 1: Write the failing e2e** (desktop + Pixel 7 landscape, `?sandbox=1&hero=unit.innae`, after `waitSkinned`):
  - **Stop:** after the last moved frame, `unitAnim(own).role === 'idle'` within 2 frames; the clip is never `Walking` after it; `blending` goes from a value < 1 to null within `seconds` + 1 frame.
  - **Other switches:** an attack→idle and a cast each show `blending`.
  - **Gallery:** the stop preview ends in idle; the blend sliders exist.
  - **Draw calls:** unchanged.
- [ ] **Step 2: Run** `npm run e2e`. Expected: the new cases FAIL until the hooks exist.
- [ ] **Step 3: Implement** the hooks + gallery; write the docs and Results (the blend defaults; per-unit blend cost in the gallery's `?count=12` scene; draw calls / fps vs M8.2).
- [ ] **Step 4: Run** `npm run assets && npm run typecheck && npm test && npm run lint && npm run build && npm run e2e` (full, both projects, at least twice). Expected: green except the known `innae.spec` Q-smoothness flake, reported honestly.
