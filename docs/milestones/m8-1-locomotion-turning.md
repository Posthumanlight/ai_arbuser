# M8.1 — Innae's walking locomotion + general visual yaw smoothing

Status: done (M8.1). The map is M9, PvP M10.

## Goal
1. Innae's locomotion uses the **walking** clip, sped up to her ground speed with her feet planted, and capped.
2. **Visual yaw smoothing for every unit.** When a unit's facing changes, its model turns over a short time instead of snapping. The sim facing is unchanged.

## Owner decisions (2026-12-04)
- **Walk tempo:** feet planted: `timeScale = speed / natural walk speed`, capped. Innae's move speed is now 4.
- **Turning:** snappy, about 0.15 s for 180°.
- **Turn clips:** none. Pivoting in place is fine.
- **Scope:** all units, as a general, data-driven system, with nothing character-specific in code.

## Calls made (*my call*; *draft* values in `packages/shared/src/data/visuals`)
- **Generic locomotion data:**
  - `ClipMeta.maxTimeScale` caps the ground-fitted tempo (Innae: 2.5).
  - `walkBelow` is optional: without it, every moving speed plays `run`.
  - Innae's `run` = `Walking`.
- **Measured natural speed:** the natural walk speed is measured from the clip by forward kinematics (`measureStrideSpeed`, with the foot bones from `SKELETON_FAMILIES`). A pipeline test keeps the data within ±10 % of the measurement.
- **Smoothing mechanism:** a pure `stepYaw` (shortest arc, exponential, frame-rate independent). It is applied once in `UnitViews.setPose` for every body kind.
- **Turn time:** `VisualDef.turnTime` per visual, default 0.15 s.
- **Snaps:** the first pose, a position jump > `SNAP_DISTANCE`, dash start, and respawn.

## Acceptance
1. While moving, Innae plays `Walking` at `speed / natural speed`, capped at `maxTimeScale`. There is no walk/run role flip.
2. The measured natural `Walking` speed is within ±10 % of the data (pipeline test).
3. `stepYaw`:
   - takes the shortest arc across ±π
   - settles 180° within 2° at `turnTime`
   - is frame-rate independent
   - never overshoots
4. Every unit (placeholder and skinned) turns smoothly. The first pose, jumps, dash start and respawn snap. Gameplay facing is unchanged.
5. In the browser (desktop + Pixel 7 landscape):
   - the own hero walks with the clip capped
   - a reversal turns gradually within ~0.25 s, with no single-frame jump > 90°
   - Q faces its direction at once
   - draw calls are unchanged
6. `npm run assets && npm run typecheck && npm test && npm run lint && npm run build && npm run e2e` green.

## Results

**Final-review fix wave (2026-12-04):** (I1) the dev gallery computes clip time itself (`advanceWindow`, pure and tested) and only calls `mixer.update(0)`, so a one-shot holds at its end, a loop wraps to its range start and the hit flash fires on wrapping frames; (M4/M5) the registry rejects a `range` on a looping clip and on `death`; (M2) `naturalGroundSpeed` = measured stride x `def.scale`, shared by the pipeline guard and the gallery; (M3) the synthetic stride test now uses a planted fraction of 0.6, a 0.01-scaled parent and an axis-sign case; (M1) the gallery calls `groundTimeScale`; (M6) the `SNAP_DISTANCE` rationale corrected. M7-M9 deferred.
Measured in headless Chromium on software GL (no GPU); fps numbers are a floor and only comparable with each other.

**Locomotion**
- Measured natural `Walking` speed: **1.41 u/s** (`measureStrideSpeed`; the pipeline test keeps the data within 10 % of it).
- Move speed 4 asks for `timeScale` 4 / 1.41 = **2.84**, so it is capped at `maxTimeScale` **2.5**: at full speed the feet slide about 12 % (planted-feet speed would need 2.84; 2.5 / 2.84 = 0.88). Below speed 3.5 the feet are planted.
- In the browser (every animation frame over about 0.5 s of walking, both projects): role `run`, clip `Walking`, `timeScale` <= 2.5, no `walk` role, no idle frame between the first run frame and the end of the sample. A few frames dip below 2.5 (e.g. 1.55 to 2.2) when the predicted pose stalls for a frame at a reconcile; they were seen in the traces, not asserted.

**Turning**
- Reversal (both projects): sampled every frame. Each frame's change of the shown yaw is at most what the exponential ease allows for that frame's length and the arc left (`remaining x (1 - 2^(-frameMs / halfLife))` + 0.03 rad, `halfLife = turnTime / log2(90)`, `turnTime` read from the visual's data), the shown yaw never crosses the target, and once within 5 degrees of it, it stays there. It settled within 5 degrees about 130 ms after the target flipped (limit 250 ms).
- **Deviation from the spec's "no single-frame jump > 90 degrees":** with `turnTime` 0.15 s a 180 degree turn covers more than 90 degrees in one frame whenever the frame is longer than about 23 ms (below about 43 fps); headless runs at 20-30 fps (140 degrees of 180 in one 50 ms frame was seen). The 90 degree criterion and the 0.15 s feel conflict on slow devices; owner decision 2026-12-04: keep `turnTime` 0.15 s (accepted).
- Q: on the first frame the hero has moved at all (more than 0.05 u; she was idle, so that is the dash's first frame) the shown yaw is within 5 degrees of the dash heading, and she was facing the opposite way before. The dash start itself is not exposed to the browser, so "first moved frame" stands in for "the frame the dash starts".
- Snap generalisation: dash start and respawn are derived by `PoseEventTracker` (`render/poseEvents.ts`) for every unit, not only skinned ones, and are true for that frame only.

**Draw calls / fps** (`e2e/model.spec.ts`, 1 Innae vs the placeholder hero; the M8 baseline was identical)

| | draw calls | fps |
|---|---|---|
| Desktop, placeholder | 11 | - |
| Desktop, 1 Innae | 12 (+1, as in M8) | 21.7 to 26.5 over five runs (M8: 22.6) |
| Pixel 7 landscape, placeholder | 12 | - |
| Pixel 7 landscape, 1 Innae | 13 (+1, as in M8) | 18.8 to 22.2 (M8: 21.1) |

Draw calls are unchanged. fps is within run-to-run noise on software GL: no change measured, and no GPU or phone number exists.

**Acceptance**
| # | Item | Result |
|---|---|---|
| 1 | `Walking` at `speed / natural`, capped, no walk/run flip | pass (e2e, both projects) |
| 2 | Natural speed within 10 % of data | pass (pipeline test) |
| 3 | `stepYaw` shortest arc, 2 degrees at `turnTime`, frame-rate independent, no overshoot | pass (unit tests) |
| 4 | Every unit turns smoothly; snaps on first pose, jump, dash start, respawn | pass (unit tests incl. placeholder dash/respawn; browser only checked for Innae) |
| 5 | Browser: capped walk, gradual reversal (no single-frame jump > 90 degrees), Q faces at once, draw calls unchanged | pass (owner decision 2026-12-04: keep turnTime 0.15 s; a 180-degree turn exceeds 90 degrees in one frame below ~43 fps - accepted); the e2e checks the ease's analytic per-frame bound |
| 6 | Full gate and e2e green | `npm run assets`, typecheck, 807 unit tests, lint, build green; the last two full `npm run e2e` runs: 37 passed, 31 skipped, 0 failed (an earlier run hit one `stats.spec.ts` flake) |

