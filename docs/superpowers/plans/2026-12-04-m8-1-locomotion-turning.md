# M8.1 Walking Locomotion + Visual Yaw Smoothing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Innae walks with the `Walking` clip, sped up to her ground speed (capped).
- Every unit's model turns smoothly to its facing.

**Architecture:**
- **Locomotion:** the tempo cap and the optional walk role are generic `ClipMeta`/`SkinnedVisual` data. Natural clip speed is measured by forward kinematics and guarded by a pipeline test.
- **Turning:**
  - yaw smoothing is a pure `stepYaw`
  - it is applied once at the `UnitViews.setPose` fan-out for every body kind, with per-visual `turnTime` data and generic snap rules

**Tech Stack:** TypeScript strict ESM, three 0.187 (AnimationMixer in Node for FK), Vitest, Playwright.

**Spec:** [docs/milestones/m8-1-locomotion-turning.md](../../milestones/m8-1-locomotion-turning.md). Background: [rendering-animation.md](../../architecture/systems/rendering-animation.md), M8 ([m8-innae-model.md](../../milestones/m8-innae-model.md)).

## Global Constraints
- **TypeScript:** strict, no `any`.
- **Package purity:** `packages/shared` stays pure (no three/DOM/node). `packages/visuals` imports only three + `@arena/shared`.
- **Single sources:**
  - `VISUAL_DEFS` / `SKELETON_FAMILIES` are the only visual/skeleton tables
  - `groundTimeScale` is the only locomotion-tempo fit
  - `stepYaw` is the only yaw-smoothing math
  - `UnitViews.setPose` is the only place smoothing is applied
- **No character-specific code:** no hero ids or clip names in logic, only in data.
- **Draft values:**
  - `c1_innae` `run`: `{ clip: 'Walking', loop: true, speed: <measured>, maxTimeScale: 2.5 }`, with no `walk` and no `walkBelow`
  - `DEFAULT_TURN_TIME = 0.15` s
  - a 180° turn settles within 2° at `turnTime`
- **Gameplay facing unchanged:** sim facing, aim assist and prediction are untouched; smoothing is visual only.
- **Repo rules:**
  - No commits, no branch changes.
  - Don't kill processes on ports 2567/5173 you didn't start.
  - Vitest from PowerShell only.

## Review Focus
1. **Wrap-around:** facing crossing ±π (e.g. 179° → −179°) must turn 2°, not 358°. → T2 stepYaw test.
2. **Frame hitches:** a large dt (tab back from the background, dt capped at 0.1 s) must not overshoot or oscillate. → T2 test with dt = 0.1.
3. **Teleport / zone change / respawn:** the model faces the new facing at once, without a visible spin. → T2 UnitViews jump-snap + respawn-snap tests.
4. **Speeds near 0 and above the cap:** no NaN `timeScale`; the tempo is clamped. → T1 decide tests.
5. **A model without the foot bones** (a future non-humanoid): `measureStrideSpeed` reports "not measurable" and doesn't throw. → T1 test.

---

### Task 1: Locomotion — walking clip at measured speed

**Files:**
- Modify:
  - `packages/shared/src/data/visuals/types.ts` (`ClipMeta.maxTimeScale`, `SkinnedVisual.walkBelow?`)
  - `packages/shared/src/data/visuals/c1_innae.ts`
  - `packages/shared/src/data/registry.ts` (`maxTimeScale ≥ 1`)
  - `packages/visuals/src/animationCore.ts` (`groundTimeScale` cap; no walk role when `walkBelow` is absent)
  - `packages/visuals/src/loadUnitModel.ts` (the upper-body root from `SKELETON_FAMILIES`)
  - `apps/client/src/dev/modelGallery.ts` (show the measured natural speed + `timeScale` at the unit's move speed)
- Create:
  - `packages/shared/src/data/visuals/families.ts` (`SKELETON_FAMILIES`)
  - `packages/visuals/src/strideSpeed.ts` (+ test)
  - a guard test in `tools/model-pipeline/src/`

**Interfaces:**
- Produces:
  - `SKELETON_FAMILIES: Record<SkeletonFamily, { feet: readonly string[]; upperBodyRoot: string }>`
  - `measureStrideSpeed(root: Object3D, clip: AnimationClip, feet: readonly string[]): number | null` (u/s along the model's forward axis +Z; `null` when the feet are missing or no planted phase is found)

- [ ] **Step 1: Write the failing tests:**
  - **`decide()`:**
    - with `walkBelow` absent, speeds 0.5, 1.5, 4 → role `run` (no flip)
    - `timeScale = speed / run.speed` below the cap, `= maxTimeScale` above it
    - speed 0 → idle with no NaN
    - a dash plays `run` at ≥ 1×
  - **`measureStrideSpeed`:**
    - a synthetic rig whose planted foot sweeps back at 1.2 u/s measures 1.2 ± 0.05
    - missing feet → `null`
  - **Registry:** `maxTimeScale: 0.5` → error.
  - **Pipeline guard:** process the real `c1_innae` source, load it with `GLTFLoader` + `MeshoptDecoder` in Node, measure `Walking` with `SKELETON_FAMILIES.humanoid.feet`, and assert `c1_innae.clips.run.speed` is within ±10 %.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Set `run.speed` in `c1_innae` to the measured value (rounded to 0.01) with a comment naming the guard test.
- [ ] **Step 4: Run** `npm run assets`, the gate, and `npm run build`. Expected: green. Report the measured speed and the `timeScale` at move speed 4.

### Task 2: General visual yaw smoothing

**Files:**
- Create: `packages/visuals/src/yaw.ts` (+ test), `apps/client/src/render/facingSmoother.ts` (+ test)
- Modify:
  - `packages/shared/src/data/visuals/types.ts` + `index.ts` (`turnTime?`, `DEFAULT_TURN_TIME`)
  - `packages/shared/src/data/registry.ts` (`turnTime > 0`)
  - `apps/client/src/render/viewFactory.ts` (`beginFrame(dt)`, smoothing in `setPose`, explicit `snap`)
  - `apps/client/src/render/animInputs.ts` (dash-start / respawn flags)
  - `apps/client/src/bootstrap.ts` (`beginFrame`, pass `snap`, DEV `__debug.unitYaw`)

**Interfaces:**
- Consumes: `facingToRotationY` (`render/coords.ts`), the `UnitViews` fan-out.
- Produces:
  - `stepYaw(current: number, target: number, dt: number, turnTime: number): number`
  - `class FacingSmoother { beginFrame(dt): void; facing(id, x, y, target, turnTime, snap?): number; remove(id): void }`
  - `SNAP_DISTANCE` (a named constant)
  - `UnitViews.beginFrame(dt)`, `UnitViews.setPose(id, x, y, facing, snap?: boolean)`
  - `__debug.unitYaw(id): { shown: number; target: number } | null` (DEV only)

- [ ] **Step 1: Write the failing tests:**
  - **`stepYaw`:**
    - 170° → −170° turns 20° the short way
    - a 180° turn is within 2° of the target after `turnTime` (both directions)
    - 60 fps vs 20 fps reach the same yaw at t = 0.15 s within 0.5°
    - dt = 0.1 never overshoots
    - a NaN current or target returns the target
  - **`FacingSmoother` / `UnitViews`:**
    - the first pose returns the target
    - a later pose eases
    - a position jump > `SNAP_DISTANCE` snaps; `snap` snaps
    - placeholder and skinned bodies receive the same yaw
    - a visual's `turnTime` is used, else `DEFAULT_TURN_TIME`
    - remove + re-add starts fresh
  - **`animInputs`:** the dash-start and respawn frames report `snap`.
  - **Registry:** `turnTime: 0` → error.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The half-life comes from `turnTime` so that 180° settles within 2°: `halfLife = turnTime / log2(180 / 2)`.
- [ ] **Step 4: Run** the gate and `npm run build`. Expected: green.

### Task 3: E2E, docs, results

**Files:**
- Modify/Create:
  - `e2e/model.spec.ts` (locomotion + turning cases)
  - `apps/client/src/render/viewFactory.ts` (`unitAnim` debug gains `clip` and `timeScale`, if not already present)
- Docs:
  - `docs/architecture/systems/rendering-animation.md`, `docs/architecture/client.md`, `docs/architecture/data-content.md`
  - `docs/milestones/m8-1-locomotion-turning.md` Results

- [ ] **Step 1: Write the failing e2e** (desktop + Pixel 7 landscape, `?sandbox=1&hero=unit.innae`, after `waitSkinned`):
  - **Locomotion:** while moving, `unitAnim(own).clip === 'Walking'` and `timeScale ≤ maxTimeScale`.
  - **Reversal:** after a right-click that reverses direction:
    - sampling `unitYaw(own)` every frame shows no single-frame change > 90°
    - `|shown − target|` < 5° within 0.25 s
  - **Q:** after a Q, the shown yaw equals the dash direction within 1 frame.
  - **Draw calls:** unchanged from the M8 baseline.
- [ ] **Step 2: Run** `npm run e2e`. Expected: the new cases FAIL until the debug hook/fields exist.
- [ ] **Step 3: Implement** the hooks; write the docs and Results (measured walk speed, `timeScale` at move speed 4, draw calls / fps).
- [ ] **Step 4: Run** `npm run assets && npm run typecheck && npm test && npm run lint && npm run build && npm run e2e`. Expected: green.
