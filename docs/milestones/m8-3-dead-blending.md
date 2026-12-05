# M8.3 — Dead blending for every full-body transition

Status: done (after M8.2). It supersedes M8.2's "neutral stop". The map is M9, PvP M10.

## Why
M8.2's neutral stop made Innae walk in place:
- The walk kept playing up to half a cycle after the sim stopped her (0.18–0.33 s measured).
- It played at the 2.5× capped tempo.
- It exited on a lifted foot.
- It then made a short (0.1 s) **linear** crossfade while the old clip kept playing.

## Goal
Use **dead blending** (Holden, 2023) for every full-body animation switch: walk↔idle, action end, hit, death.
- At the switch, the old clip stops at once.
- Its last output pose is frozen and extrapolated with exponentially decaying per-bone velocity.
- That pose is blended into the new clip with an eased weight (smoothstep, ~0.25 s).

She stops at once, her limbs settle naturally, and nothing walks in place.

## Owner decisions (2026-12-05)
- **Scope:** all full-body switches. Upper-body layer fades stay as they are (her legs keep the base clip).
- **Neutral stop:** remove the M8.2 machinery entirely: `deferStop`, `waitToExit`, `heldTempo`, `exitTimes` data + detection, registry and pipeline rules, gallery exit marks.
- **Walk tempo while moving (2.5× cap):** out of scope, revisited separately.
- **Tunables:** data per visual, `blend = { seconds, decayHalfLife }`, with defaults and an optional per-clip override (for blending into that clip). The gallery has live sliders.

## Calls made (*my call*; *draft* values in `packages/shared/src/data/visuals`)
- `DEFAULT_BLEND = { seconds: 0.25, decayHalfLife: 0.08 }`.
- **Velocity guards:** bone velocities are clamped, and zeroed after an invalid frame (dt > 0.1 s) or a re-pose.
- **Scope of the blend:** it acts on bone-local transforms only; the sim owns position.
- **Known limitation:** the feet may still slide during the blend when the idle stance differs. Foot IK / locking is future work.

## Acceptance
1. **Pure math:** `smoothstep`/`blendWeight` and `decayedOffset` behave as specified. `DeadBlender`:
   - coasts and converges
   - equals the frozen pose at t = 0 and the target at `seconds`
   - takes the shortest arc for rotations
   - guards velocity
   - stays continuous when it begins again mid-blend
   - allocates nothing per frame
2. **Controller:**
   - every full-body switch stops the old action at once and begins a dead blend with the right parameters (clip override > visual > default)
   - locomotion→idle happens in the same frame the sim stops
   - upper-layer fades are unchanged
3. **Removal:** no `exitTimes` / `neutralTimes` / `waitToExit` / `deferStop` remains in code, data, the registry, the pipeline or tests.
4. **Browser (desktop + Pixel 7 landscape):**
   - after she stops, the role is `idle` within 2 frames, no `Walking` plays, and the blend completes within `seconds` + 1 frame
   - attack and cast endings blend too
   - draw calls are unchanged
5. **Gallery:** the stop preview runs through the real controller, with blend sliders and a copyable `blend` line.
6. `npm run assets && npm run typecheck && npm test && npm run lint && npm run build && npm run e2e` green.

## Results
**Blend defaults.** `DEFAULT_BLEND = { seconds: 0.25, decayHalfLife: 0.08 }` (*draft*). Innae sets no `blend` and no clip override, so every one of her switches uses the defaults; tune them live in the gallery sliders and paste the `blend: { … },` line into `c1_innae.ts`.

**What changed beyond the plan**
- **Own-hero stop latency (`animInputs.ts`).** The own hero's animation speed was an exponential smoothing (`OWN_SPEED_SMOOTH_SECONDS` = 0.06 s) of her drawn pose delta, so after she stopped the run clip kept playing for about 0.25 s until the smoothed speed fell below the standing speed (first e2e: idle 5-6 frames after the last moved frame). Now two consecutive frames at the standing speed (`STAND_FRAMES`) set the speed to its raw value at once. A first version dropped it after one frame; the mobile locomotion e2e then caught an idle flicker at the start of a walk (a single stalled frame of prediction jitter), hence the two frames.
- **The e2e measures the drawn pose.** "Last moved frame" uses `__debug.predictedPosition()` (the pose she is drawn at), not `ownPosition()` (the 20 Hz server state, which stops about four frames earlier: the drawn pose eases onto it).
- **Controller fix from the Task 2 review:** `retire()` now runs before `mixer.update`, so a retiring upper action cannot leave a stale pose for the next `restore` (test fails when moved back).
- **Gallery** disposes its preview controller when a clip or visual is chosen; `?count=N&ctl=1` drives the crowd with real controllers for the cost measurement below.

**Browser (e2e, desktop + Pixel 7 landscape, `?sandbox=1&hero=unit.innae`), after the last moved frame of a walk**
- Idle on the same frame or up to 2 frames later: 0 to 2 frames (0 to 167 ms, the 167 on a slow mobile frame) in every stop recorded after the `STAND_FRAMES` fix (the e2e runs plus eight repeats); the limit is 2 frames.
- `Walking` never plays after the switch.
- The blend shows progress < 1 on the switch frame and is null 200 to 267 ms later (data 0.25 s; the first frame already carries one frame of progress, so a frame of up to one more is allowed and a cut-short blend fails the test).
- An attack ending and a cast (Q) each show `blending` at some frame.
- Gallery: "Stop now" ends in `idle` and the blend progress reads `dead blend: N %` then `-`; both sliders and the copyable line exist and update.

**Draw calls / fps** (placeholder hero vs one Innae, the M8.1 test; software GL, noisy)
| | draw calls | fps over the full runs |
|---|---|---|
| Desktop, placeholder / 1 Innae | 11 / 12 (+1, as in M8.2) | 21.8 to 27.0 (M8.2: 20.5 to 28.4) |
| Pixel 7 landscape, placeholder / 1 Innae | 12 / 13 (+1, as in M8.2) | 10.1, then 18.3 to 22.5 (M8.2: 22.1 to 22.6); the 10.1 was one run, cause not investigated |
Draw calls are unchanged from M8.2; fps is within the noise of software GL except that one mobile sample, which I did not investigate or repeat.

**Blend cost per unit** (dev gallery, `?count=12` = 12 models, 16 draw calls in every variant; the animation time per frame of the 11 crowd copies, measured in the page around the update loop, two runs each, both projects)
- Bare mixers (the M8.2 crowd): 0.23 to 0.30 ms per frame.
- Controllers with a dead blender, walk and stand alternating every 0.8 s so that 3 to 6 of 11 are mid-blend at any moment: 0.40 to 0.46 ms per frame.
- That is about +0.17 to +0.2 ms per frame for 11 units, so roughly 0.015 to 0.02 ms per unit (a mid-blend unit costs more than an idle-state one; capture runs every frame for all). fps in both variants was 15 to 22 on software GL and indistinguishable. Not measured: a real GPU or a phone.

**Known limits.** The Q-smoothness test of `innae.spec` (known flake) failed in one of the four full runs (maxBack 0.236 > 0.2), untouched. That run (the second) also had one mobile M8.1 locomotion failure, which was the one-frame stall flicker fixed by `STAND_FRAMES = 2` (final-code runs: 47 passed, 31 skipped, 0 failed, twice). A re-seek beyond tolerance resets the blender (an active blend snaps; rendering-animation.md). Feet may slide during the blend; foot IK is future work.

**Acceptance**
| # | Item | Result |
|---|---|---|
| 1 | Pure math, `DeadBlender` | pass (Task 1 unit tests, 889 tests in the gate) |
| 2 | Controller: every switch stops the old clip and begins a blend with the right params; locomotion to idle in the stop frame; upper fades unchanged | pass (unit tests with a fake mixer and spy, and with three's real mixer) |
| 3 | Removal of `exitTimes` / `neutralTimes` / `waitToExit` / `deferStop` | pass (grep finds them only in historical docs and plans) |
| 4 | Browser: idle within 2 frames, no `Walking`, blend within `seconds` + 1 frame, attack and cast blend, draw calls unchanged | pass (above) |
| 5 | Gallery: stop preview through the real controller, sliders, copyable line | pass: e2e; screenshot `.superpowers/sdd/2026-12-05-m8-3-dead-blending/screens/gallery-stop-preview.png` |
| 6 | `npm run assets && typecheck && test && lint && build && e2e` | pass (see the Task 3 report for each full e2e run) |
