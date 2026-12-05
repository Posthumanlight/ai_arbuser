# M8.2 — Innae animation fixes: Q/E/R clips, Q cancels orders, neutral stop

> **Superseded by M8.3:** the neutral stop described below (exit times, `exitTimes`, the held walk, the stop-hold assertions) was removed. A unit that stops now switches to idle in the same frame and the pose eases through a dead blend ([m8-3-dead-blending.md](m8-3-dead-blending.md)). The rest of M8.2 stands.

Status: done (after M8.1). The map is M9, PvP M10.

## Goal
1. **Q:** plays `Charged_Spell_Cast` (the whole clip) over the whole dash, fitted to the dash time. Casting Q cancels her previous movement orders.
2. **E:** no animation on the cast. Her empowered auto-attack (Flay) plays `Charged_Slash` instead of the normal swing.
3. **R:** plays `Skill_01`.
4. **Stopping:** the walk ends in a neutral pose before it crossfades to idle.

## Owner decisions (2026-12-04)
- **Q clip:** the whole clip, no trim range (it plays roughly 10× fast).
- **Q orders:**
  - On cast, the move goal, attack-move and attack target are dropped, on the server and in prediction.
  - Orders issued during the dash still run after it.
- **Neutral stop:** neutral moments are auto-detected from the feet (passing pose), and the owner can override them with `exitTimes` in data.
  - The walk continues to the next exit time, at most half a cycle, then crossfades to idle.
  - Feet may slide briefly during that wait (accepted).
- **E attack:** a general, data-driven attack-style mechanism (a status declares a style, and a visual maps the style to a clip), with nothing Innae-specific in code.

## Setting the stop moments by hand
1. Run `npm run dev` and open `http://localhost:5173/dev/models.html`.
2. Play `run` (`Walking`) and pause, or slow it to 0.1× and step.
3. Read the clip times where the legs pass each other.
4. Put them in `packages/shared/src/data/visuals/c1_innae.ts` as `run: { …, exitTimes: [s1, s2] }`, in seconds of the source clip.

## Acceptance
1. After E, exactly the next swing carries style `empowered` and plays `attack.empowered` (`Charged_Slash`), with the strike on the damage tick. Later swings are `default`. The E cast plays no action.
2. Q plays `Charged_Spell_Cast` over the whole dash, and R plays `Skill_01`.
3. After Q, prior move / attack-move / attack orders are gone and she stands at the dash end. An order given during the dash runs after it. Prediction shows no post-dash drift or correction > 0.05 u.
4. On stopping, the walk reaches the next neutral exit time (at most half a cycle), then crossfades to idle. Moving again during the wait continues the walk; an action, dash, hit or death interrupts at once.
5. The gallery shows the clip time, pause/step controls, the neutral-time marks and a stop preview.
6. `npm run assets && npm run typecheck && npm test && npm run lint && npm run build && npm run e2e` green.

## Results
Measured on the dev machine with headless Chromium on software GL (no GPU, no phone), through `e2e/model.spec.ts`.

**Detected neutral (exit) times of `Walking`** (1.0333 s clip, from the feet, no data override): **0.0114 s and 0.5311 s**, about half a cycle apart. `exitTimes` is not set in data; the gallery prints the copyable line `exitTimes: [0.011, 0.531]`.

**Q clip speed-up.** `Charged_Spell_Cast` is 2.667 s and plays whole (no `range`). A full Q dash is 6 u at 22 u/s = 5.45 ticks, plus 2 lead ticks = 7.45 ticks = 0.373 s, so the nominal fit is 2.667 / 0.373 = **about 7.2x**. The browser reported (`actionTimeScale`, mobile project, 5-7 sampled frames over about 0.2-0.3 s): 7.2 to 8.7x across runs, close to nominal. On the desktop project it reported 12.8 to 18.8x over 1 to 4 sampled frames (about 0.0 to 0.13 s): the client fits the clip from the pose where the `DashView` is first seen (`animInputs`, M8 behaviour, not changed here), so a dash seen late plays faster.  That the clip ends exactly with the dash is unverified (no test asserts it). Not tuned.

**After the final-review fix wave** (client compensation `durationTicks = max(0, nowTick - startTick) + remaining distance / speed`, unit-tested for a dash first seen mid-way and at its start): the browser now reports Q at 8.03x on mobile (8 frames over 0.300 s, dash 6.00 u) and still 13.0 to 14.9x on desktop (3 to 4 frames over about 0.1 s, dash 5.94 to 6.08 u). The fix is not effective on desktop: a debug log showed the own hero's `DashView` first seen with `nowTick` (84.9) still BEFORE its `startTick` (86) while the predicted pose was already about 4.3 of the 6 u along, so the elapsed term is 0 and only the remaining distance is counted. The own pose runs ahead of the tick clock. The compensation cannot know how far the dash has gone from ticks alone; a synced length or end tick on `DashView` (option b), or summing the own pose's dash-speed travel before the view arrives, would.

**Neutral stop.** In the browser, after her last moved frame the walk was held 0.20 to 0.57 s over three full runs (limit: half a cycle at the held tempo, 0.52 s, plus 0.3 s slack), then idle. After the fix wave the held walk plays at her cruise tempo (below), and the browser held it 0.183 s (desktop) and 0.333 s (mobile) after the last moved frame.

**Bug found by the e2e, fixed:** the held walk's tempo is the ground speed, which decays towards 0 as she stops, so the wait (`half cycle / timeScale`) could stretch to many seconds (desktop stayed in `run` for more than 8 s). The held tempo was first floored at 1 (`HOLD_MIN_TIMESCALE`); the fix wave replaced the constant with her cruise tempo, `max(groundTimeScale(role, meta, moveSpeed), 1)` (`heldTempo`, `animationController.ts`), so she no longer steps in place in slow motion. Unit tests fail if the hold regresses to 1 or to the decayed speed.

**Draw calls / fps** (placeholder hero vs one Innae, same test as M8.1): 

| | draw calls | fps |
|---|---|---|
| Desktop, placeholder | 11 | - |
| Desktop, 1 Innae | 12 (+1, as in M8 and M8.1) | 20.5 to 28.4 over three full runs (M8.1: 21.7 to 26.5) |
| Pixel 7 landscape, placeholder | 12 | - |
| Pixel 7 landscape, 1 Innae | 13 (+1, as in M8 and M8.1) | 22.1 to 22.6 (M8.1: 18.8 to 22.2) |

During the Q cases the page reported 12 draw calls. Draw calls are unchanged; fps is within run-to-run noise on software GL.

**Acceptance**
| # | Item | Result |
|---|---|---|
| 1 | E: exactly the next swing is `empowered` / `attack.empowered` (`Charged_Slash`), later swings `attack`; the cast plays no action | pass: unit tests (Task 1) and the e2e (exactly one `attack.empowered` run, clip `Charged_Slash`, then `attack`, no `cast.*` action), both projects. The strike-on-damage-tick timing is the draft `hitTime` 1.0 s, not tuned by eye |
| 2 | Q plays `Charged_Spell_Cast` over the whole dash, R plays `Skill_01` | pass: e2e reads `actionClip` for `cast.Q` and `cast.R`, both projects. The Q tempo is about 8x on mobile but 13 to 15x on desktop for the own hero (late-seen `DashView`); see above |
| 3 | After Q the prior orders are gone, she stands at the dash end, orders given during the dash run after; no post-dash drift or correction > 0.05 u | pass for the orders (with a known flake, see row 6): unit tests (server and predictor) and the e2e (desktop, far right-click in the dash direction, she stood still after the dash, moved less than 0.1 u over 1 s). The 0.05 u prediction bound is checked by the Task 2 prediction tests only, not in the browser. `innae.spec` "a Q dash is predicted smoothly" failed in 2 of 3 full runs on the 0.2 u step limit (0.204 once) and passed 8 of 8 alone: the known flake, not changed |
| 4 | Stop: walk to the next neutral time (at most half a cycle), then idle; moving again continues; action/dash/hit/death interrupt at once | pass: unit tests and the e2e (held 0.20 to 0.57 s before the fix wave, 0.18 and 0.33 s after it; limit half a cycle at the held tempo plus 0.3 s slack, then idle). The e2e does not cover moving again or interrupts (unit tests do) |
| 5 | Gallery: clip time, pause/step, neutral marks, stop preview | pass: e2e (both detected marks present, "Stop now" ends with the controller in `idle`); screenshot `.superpowers/sdd/2026-12-04-m8-2-animation-fixes/screens/gallery-stop-preview.png` |
| 6 | `npm run assets && typecheck && test && lint && build && e2e` | pass with a known flake: assets, typecheck, lint, build green; vitest 874 tests (one run had a one-off failure of `movement.test.ts` "edge-to-outside clicks" under load that passed alone and on rerun); e2e: 1 of 3 full runs fully green (45 passed, 31 skipped); the other 2 (44 passed, 31 skipped, 1 failed) failed only `innae.spec` Q smoothness, 0.204 vs 0.2 u, which passes 8/8 alone |

**Notes**
- Known issue (accepted): E resolving in the very tick of the hit (Flay applied after that tick's combat, consumed by the hit in the same effects pass) leaves the cast view on that swing, so it plays no swing clip. Pinned by a test; E in any earlier windup tick now shows `attack.empowered` through the hit and recovery (offset sweep test, base and fast attack speed).
- Known issue: the own hero's Q clip is still too fast on desktop (see above).
- A training post dies in about three swings, so the E case presses E before engaging the post.
- The gallery's stale "attack 2" button highlight remains after the stop preview starts (cosmetic, dev page).
