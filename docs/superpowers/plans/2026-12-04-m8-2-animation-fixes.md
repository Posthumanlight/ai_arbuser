# M8.2 Innae Animation Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- E's empowered swing gets its own clip through a general attack-style mechanism.
- Q and R are remapped and E's cast animation is removed.
- Q cancels prior movement orders.
- The walk stops in a neutral pose.

**Architecture:**
- **Attack styles:** a status declares an attack style in data. The server writes it into the synced `ActionView.style` at swing start, and a visual maps `attack.<style>` to a clip.
- **Order cancelling:** a dash effect's `cancelOrders` flag drops orders at dash start, on the server and (via `DashView.cancelOrders`) in prediction.
- **Neutral stop:** locomotion clips have `exitTimes` (data, else auto-detected from the feet by FK). The controller defers the walk→idle crossfade to the next exit time.

**Tech Stack:** TypeScript strict ESM, three 0.187, Colyseus 0.18 schema sync, Vitest, Playwright.

**Spec:** [docs/milestones/m8-2-animation-fixes.md](../../milestones/m8-2-animation-fixes.md). Background: [rendering-animation.md](../../architecture/systems/rendering-animation.md).

## Global Constraints
- **TypeScript:** strict, no `any`.
- **Package purity:** `packages/shared` stays pure; `packages/visuals` imports only three + `@arena/shared`.
- **No hero-specific code:** no hero/ability/status ids or clip names in logic; data only.
- **Single sources:**
  - `ATTACK_STYLES` is the only style table
  - `setAttackAction` / `setAction` / `clearAction` / `clearAttackAction` are the only `ActionView` writers
  - one `dropOrders` helper for order cancelling
  - `groundTimeScale` is the only locomotion-tempo fit
- **Data:**
  - `c1_innae.actions`: `cast.Q = { clip: 'Charged_Spell_Cast', loop: false, fit: 'dash' }` (whole clip)
  - `cast.R = { clip: 'Skill_01', loop: false }`
  - no `cast.E`
  - `attack.empowered = { clip: 'Charged_Slash', loop: false, fit: 'windup', hitTime: <draft> }`
  - `innae.flay` gets `attackStyle: 'empowered'`
  - Innae's Q dash effect gets `cancelOrders: true`
- **Deterministic sim:** no `Math.random`/`Date.now` in `packages/shared/src/sim`. Never Colyseus `validate()`.
- **Repo rules:**
  - No commits, no branch changes.
  - Don't kill processes on ports 2567/5173 you didn't start.
  - Vitest from PowerShell only.

## Review Focus
1. **Flay lifetime vs swing timing:** E, then a swing that gets cancelled (target out of range) before hitting. The next swing must still be empowered (the status is still held), and the cancelled one shows no hit. → T1 scenario.
2. **Q cast while a windup is in progress:** the Q cast view must survive the attack cancel (`cancelAttack` only clears attack views). → T2 scenario.
3. **Prediction:** the own hero must not walk toward the old destination for even a frame after the dash. → T2 prediction harness.
4. **Stopping right after a turn or at a clip wrap:** `waitToExit` must handle an exit time just past the wrap. → T3 test.
5. **A unit with `exitTimes` but no feet (non-humanoid):** the data times are used and detection is skipped, without throwing. → T3 test.

---

### Task 1: Attack styles + clip remaps

**Files:**
- Create: `packages/shared/src/data/combat/attackStyles.ts` (or the nearest existing combat data folder)
- Modify:
  - `data/statuses/types.ts` (`attackStyle?`), `data/heroes/innae.ts` (`innae.flay.attackStyle`)
  - `data/visuals/types.ts` (`ActionKey` adds `` `attack.${AttackStyle}` ``), `data/visuals/c1_innae.ts`, `data/registry.ts`
  - `sim/combat/actionView.ts` (`style` field + sync u8; `setAttackAction(..., style)`)
  - `sim/combat/autoAttack.ts` (`attackStyleOf` at swing start)
  - `apps/client/src/render/animInputs.ts` (pass `style`)
  - `packages/visuals/src/animationCore.ts` (`AnimInput.action.style`, `actionMeta`)
- Tests: shared sim scenario, registry, `animationCore.test.ts`, the server sync test

**Interfaces:**
- Produces:
  - `ATTACK_STYLES = ['default', 'empowered'] as const`, `type AttackStyle`, `attackStyleIndex(style)`
  - `StatusDef.attackStyle?: AttackStyle`
  - `ActionViewData.style: number`
  - `setAttackAction(world, e, tick, startTick, hitTick, style: number)`
  - `attackStyleOf(world, ctx, e): number` (the first held status, in status order, that declares a style; else 0)
  - `AnimInput.action.style?: AttackStyle`

- [ ] **Step 1: Write the failing tests:**
  - **Sim:**
    - after E, the next swing's `ActionView.style` = `empowered`, and the swing after the hit = `default`
    - an unused Flay expiring → `default`
    - a windup cancelled before the hit keeps the style for the next swing (Review Focus 1)
    - casts have style 0
    - the hash is deterministic
  - **Registry:** an unknown `attackStyle` is an error, and so is an action key `attack.nope`.
  - **`decide()`:**
    - style `empowered` → key `attack.empowered`, clip `Charged_Slash`, windup fit (the strike on `hitTick` at attack speeds 0.85 and 3.0)
    - `default` → `attack`
    - an unmapped style → falls back to `attack`
    - a cast E → no action
    - cast Q → `Charged_Spell_Cast`, dash fit
    - cast R → `Skill_01`
  - **Server:** sync carries `style`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The `Charged_Slash` `hitTime` is a draft (comment it). Choose a plausible strike second; the owner tunes it in the gallery.
- [ ] **Step 4: Run** the gate and `npm run build`. Expected: green.

### Task 2: Q cancels prior movement orders

**Files:**
- Modify:
  - `data/abilities` types (`DashEffect.cancelOrders?: boolean`), `data/heroes/innae.ts` (Q dash `cancelOrders: true`)
  - `sim/movement/forcedMotion.ts` (`startDash` → `dropOrders`; `DashView.cancelOrders` u8)
  - `sim/combat/autoAttack.ts` or `sim/intents/goals.ts` (`dropOrders` helper next to `stopMoving`/`cancelAttack`)
  - `apps/client/src/net/predictDash.ts` / `predictHero.ts` (drop the predicted goal at the own hero's dash start with the flag)
- Tests: shared movement/dash scenarios, `apps/client/src/net/prediction.test.ts`

**Interfaces:**
- Produces:
  - `dropOrders(world, e): void` (`stopMoving` + `cancelAttack`; keeps a cast `ActionView`)
  - `DashView.cancelOrders: number`

- [ ] **Step 1: Write the failing tests:**
  - **Server:**
    - a far move order then Q → after the dash: `Motion.goal` is null, no attack-move, she stands
    - an attack target then Q → no target, no chase after the dash
    - a move order during the dash → walked to after it
    - a dash without the flag keeps orders
    - a Q cast during a windup keeps the cast view (Review Focus 2)
  - **Prediction harness:** after Q with a prior far move order, the predicted hero stops at the dash end, with no frame moving toward the old destination (Review Focus 3) and no correction > 0.05 u.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gate. Expected: green.

### Task 3: Neutral stop (exit times)

**Files:**
- Modify:
  - `data/visuals/types.ts` (`ClipMeta.exitTimes?`), `data/registry.ts` (within the clip; loop clips only)
  - `packages/visuals/src/strideSpeed.ts` (or a sibling `neutralTimes.ts` reusing its FK sampling: `findNeutralTimes`)
  - `packages/visuals/src/loadUnitModel.ts` (`template.exitTimes(clipName)`: data, else detected)
  - `packages/visuals/src/animationController.ts` (deferred locomotion→idle crossfade)
  - `packages/visuals/src/animationCore.ts` (or a small pure module: `waitToExit`)
  - `apps/client/src/dev/modelGallery.ts` + `galleryModel.ts` (clip time readout, pause/step, exit-time marks, "stop now")
- Tests: `packages/visuals` unit tests, the controller fake-mixer tests, a pipeline/visuals guard on `Walking`

**Interfaces:**
- Produces:
  - `findNeutralTimes(root: Object3D, clip: AnimationClip, feet: readonly string[]): number[]`
  - `waitToExit(time: number, timeScale: number, exitTimes: readonly number[], duration: number): number` (seconds; capped at half a cycle)
  - `UnitModelTemplate.exitTimes(clip: string): readonly number[]`

- [ ] **Step 1: Write the failing tests:**
  - **`findNeutralTimes`:** a synthetic walk with known passing times returns them within 1 frame; missing feet → `[]`.
  - **`waitToExit`:**
    - the wrap across the clip end (Review Focus 4)
    - the cap at half a cycle
    - an exit time exactly now → 0
  - **Controller:**
    - a stop keeps the walk until the exit time, then crossfades to idle
    - moving again during the wait → no crossfade or restart
    - an action, dash, hit or death during the wait → immediate
    - data `exitTimes` override detection; a visual with data `exitTimes` but no feet works (Review Focus 5)
  - **Guard:** the real `Walking` clip yields 2 neutral times per cycle.
  - **Registry:** `exitTimes` outside the clip, or on a non-loop clip, is an error.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The gallery shows the detected times so the owner can copy them into data.
- [ ] **Step 4: Run** `npm run assets`, the gate and `npm run build`. Expected: green. Report the detected `Walking` exit times.

### Task 4: E2E, docs, results

**Files:**
- Modify: `e2e/model.spec.ts`
- Docs:
  - `docs/architecture/systems/rendering-animation.md`
  - `docs/architecture/networking.md` (`ActionView.style`, `DashView.cancelOrders`), `docs/architecture/data-content.md`
  - `docs/design/heroes.md` (Innae Q: cancels previous movement orders; E's empowered swing animation)
  - `docs/milestones/m8-2-animation-fixes.md` Results

- [ ] **Step 1: Write the failing e2e** (desktop + Pixel 7 landscape, `?sandbox=1&hero=unit.innae`, after `waitSkinned`):
  - **Q:** action `cast.Q` and clip `Charged_Spell_Cast` during the dash. With a prior far right-click, she ends at the dash end and doesn't walk on.
  - **E:** the cast shows no action; the next swing on a post shows `attack.empowered` / `Charged_Slash`, and the following one shows `attack`.
  - **R:** clip `Skill_01` (level up with L first).
  - **Stop:** after stopping, the role stays `run` ≤ half a cycle, then `idle`.
  - **Draw calls:** unchanged.
- [ ] **Step 2: Run** `npm run e2e`. Expected: the new cases FAIL until the hooks and data are in.
- [ ] **Step 3: Implement** the hooks; write the docs and Results (detected exit times, the Q speed-up factor, draw calls / fps).
- [ ] **Step 4: Run** `npm run assets && npm run typecheck && npm test && npm run lint && npm run build && npm run e2e` (full, both projects, at least twice). Expected: green.
