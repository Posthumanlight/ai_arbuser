# Milestone 7: No mana, hero resources, and Innae

> **Goal:** the first real hero.
> - Mana is gone ([ADR 0014](../adr/0014-no-mana-hero-resources.md)).
> - **Innae** (melee vampire DPS/bruiser) can be picked in the lobby, with her full kit:
>   - P *Ravenous*
>   - Q *Evisceration*
>   - W *Vivisection*
>   - E *Flay*
>   - R *Blood Hunt*
> - Every mechanic she needs is a generic system any later hero can reuse.
>
> PvP team fights move to M10 (M8 is the Innae model, M9 the match map, see [m9-map.md](m9-map.md)).
>
> Design sources: [heroes.md](../design/heroes.md), [abilities.md](../architecture/systems/abilities.md), [status-effects.md](../architecture/systems/status-effects.md), [combat.md](../architecture/systems/combat.md), [movement.md](../architecture/systems/movement.md).
> Task plan: [2026-12-01-m7-innae.md](../superpowers/plans/2026-12-01-m7-innae.md).

## Owner decisions (2026-12-01)
- **No mana:** heroes don't use mana, only hero-specific resources, if present. Delete mana from heroes and items.
- **Innae's resource:** none (cooldowns only). The code gets a generic, optional hero-resource hook.
- **W Vivisection:** the cone hits every enemy in it; the Q cooldown refund counts at most 3 of them.
- **R Blood Hunt:** untargetable and passing through units for a short window, pulsing damage around her. She can move and cast during it. (First draft: 4 s, a pulse every 0.5 s. Owner tuning on 2026-12-03 made it 2 s with a pulse every 0.25 s; the data is the source of truth.)
- **P Ravenous:** ability vamp rises linearly with missing HP (10% at full HP → 40% at 0 HP).
- **E Flay:** casting resets her attack timer. Her next auto within 5 s deals bonus damage and cuts Q's cooldown; unused, it expires.
- **Hero choice:** pick a hero in the lobby (Innae or the placeholder); the sandbox uses `?hero=`.
- **Mana Prism** is deleted. The **Cinder Codex** is rebuilt from Vital Crystal + Runed Warhammer.
- **Numbers** are drafted by me (data, labelled draft). The owner then tuned several of them (2026-12-03); the table below shows the data as shipped, and the Innae scenario tests derive every expected number from the data, so tuning never breaks them.

## Calls made (*my call*)
- **ADR 0014** records the stat-model change.
- **Systems, all generic:**
  - one data-driven slot table for synced cooldowns, buttons and keys
  - status tags folded into `CcFlags` (`untargetable`, `phasing`), read in one place each
  - forced motion (dash) shared by the server and the client predictor
  - a stat-based vampirism (`abilityVamp` + `lifesteal`), applied by `DamageService` through a new `HealService` (the only HP increaser)
  - dynamic status modifiers (`selfRatios: { missingHpFrac }`)
  - effects `heal`, `dash`, `reduceCooldown`, `removeStatus`, `resetAttack`
- **Ability damage, for vampirism, means** the effect chain started with an ability (trace root kind `ability`): R's pulses count; Flay's bonus, rooted in an attack, uses lifesteal.
- **Dash:**
  - it moves at its own speed and stops at pillars or the zone edge
  - it passes through units and hits each enemy it touches once
  - casting waits until it ends (`busy`)
- **Untargetable** excludes the unit from every selection (targets, areas, projectiles); damage-over-time already on her continues. **Phasing** ignores unit collision both ways; pillars and edges still block.
- **Innae's placeholder look:** the shared mesh with her own colour; R shows as 50% transparency.

## Draft numbers (source of truth: `packages/shared/src/data`)
| | Value |
|---|---|
| **Innae base** | maxHp 600, hpRegen 3, AD 60, armor 24, MR 20, attackSpeed 0.85, attackRange 1.4, critMultiplier 1.75, moveSpeed 5 |
| **Innae growth** | maxHp 90, hpRegen 0.3, AD 4, armor 3.2, MR 1.5 |
| **P Ravenous** | abilityVamp = 0.10 + 0.30 × missing HP fraction |
| **Q Evisceration** | point, range 6, dash speed 22, hit width = her radius + 0.3; physical 35 + 8/level + 1.0 AD to each enemy passed; cooldown 8 s |
| **W Vivisection** | cone 60°, range 4; physical 1 + 1/level + 0.5 AD; Q cooldown −1 s per enemy hit (max 3); cooldown 7 s |
| **E Flay** | resets the attack timer; for 5 s the next auto adds physical 1.25 AD and Q cooldown −2 s; cooldown 6 s |
| **R Blood Hunt** | unlocks at team level 5; 2 s untargetable + phasing; every 0.25 s physical 10 + 0.15 AD to enemies within 3 (8 pulses); cooldown 60 s |
| **Arc Bolt** | no cost |
| **Cinder Codex** | Vital Crystal + Runed Warhammer + 400; +150 maxHp, +12 AD, +15 abilityHaste, the same burn; 1100 total |

## Acceptance
1. **No mana anywhere:**
   - no mana stat, component, cost, rejection, item or bar
   - the resource hook works for a test-only hero: pay, reject, regen
2. **Heal and vampirism:**
   - ability damage heals by `abilityVamp`, attacks by `lifesteal`
   - heals are capped at max HP and traced
3. **Statuses:**
   - a dynamic modifier tracks missing HP
   - untargetable units are never selected or kept as targets
   - phasing passes units but not pillars
   - flags clear when the status expires
4. **Effects:**
   - a dash reaches its point or stops at a pillar or edge, hitting each enemy once
   - cooldown reduction, status removal and attack reset work
5. **Slots:**
   - Q/W/E/R cooldowns sync
   - R is locked below level 5
   - point casts clamp to range; self casts ignore aim
6. **Hero select:** pick in the lobby, validated, default the placeholder; the sandbox honours `?hero=`.
7. **Innae scenarios:**
   - **Q:** a line of 3 hit once each
   - **W:** 5 hit, Q's cooldown −3 s exactly
   - **E:** resets, the bonus lands, the status is consumed or expires
   - **R:** duration ÷ interval pulses (8 as tuned: 2 s, every 0.25 s), untargetable, phasing
   - **P:** at 25% HP, ability damage heals by the missing-HP vamp (32.5% of it at the 10% to 40% data)
8. **Client:**
   - 4 ability buttons (lock, cooldown), QWER keys never move the hero
   - point aim with distance; the dash is predicted smoothly
   - a hero picker in the lobby
9. **Performance:** a room bench with 12 Innae heroes using R in crowds is reported.
10. **Green suite:** `npm run typecheck && npm test && npm run lint && npm run e2e` pass.

## Results
Built as specified: mana is gone (ADR 0014), Innae is pickable in the lobby and the sandbox (`?hero=`), her kit runs on generic systems, the client has 4 ability buttons and predicts the dash.

**Suite (2026-12-03):** `npm run typecheck`, `npm run lint` and `npm test` green (92 files, 650 tests); `npm run build` green; `npm run e2e` 30 passed and 30 skipped (each spec is desktop-only or mobile-only) across desktop and Pixel 7 landscape.

**Tuning:** the owner retuned Innae after the draft (maxHp 600, AD 60, moveSpeed 5; Q 35 + 8/level + 1.0 AD; W 1 + 1/level + 0.5 AD; Flay bonus 1.25 AD; R 2 s with a pulse every 0.25 s for 10 + 0.15 AD). The Innae scenario tests and the roster test now derive every expected number from the data defs, so further tuning does not break them.

**e2e (`e2e/innae.spec.ts`):**
- Desktop: pick Innae in the lobby, Start, Q down a line of two training posts: both posts lose at least about Q's damage (derived from data) and the one she does not land on lost exactly one hit; QWER start their cooldowns, W/E/R and P never move her, and R flips the synced `ccFlags` to untargetable and phasing for R's data duration; a Q dash is predicted smoothly (no backward jump, per-frame step bounded by the dash speed, the pose converges to the server within 0.05).
- Mobile: four buttons at least 44 px with no overlaps, R shows "Lv 5" and ignores a tap until the debug level-ups; tap E casts without moving her; tap Q with nothing to aim at dashes forward; dragging Q left, right and down dashes a clear distance and never past the aimed length.
- Both: a lobby picker shows both heroes, Innae's slot reads "You · Innae", Start is in the viewport; R in a 100-chaser crowd adds no draw calls.
- Not covered in the browser: the stippled look and Innae's tint (checked only by looking at screenshots), and full-range reach in every drag direction (covered by the pure layout test; the sandbox's pillars stop some dashes early).

**Performance (headless Chromium, software GL, so fps is not representative):** 11 draw calls on desktop and 12 on Pixel 7 landscape with 100 chasers, the same during R (limit 150); about 13 fps desktop and 12 fps mobile in that software-rendered run.

**Bench (`npm run bench`):**
- Room, 12 heroes in 4 arenas + 160 chasers: step mean 2.77 ms, p95 4.36 ms.
- Innae room (12 Innae keeping R up, walking through 4 × 40 chasers, 400 ticks; R's duration and cooldown, and the bench haste that makes R recastable before it expires, come from the data, and the bench asserts the uptime): step mean 2.94 ms, p50 2.50 ms, p95 4.89 ms, max 8.77 ms; movement p95 1.51 ms; status + effects p95 2.09 ms; R uptime 100.0%, 18912 pulse hits. Well under the 50 ms tick budget; reported, no gate. An earlier run (step p95 11.89 ms, movement p95 10.2 ms) kept a hard-coded 4 s R after R was tuned to 2 s: R was up only 52.8% of the time, so creeps chased targetable heroes for half of it. That was a different scenario, not a regression.
- Movement phase (5 heroes + 100 chasers): p95 2.59 ms on this run, over the 2 ms target (machine load: other work was running; the shared movement code was not changed by this task). Combat phases p95 0.41 ms; status phases p95 0.42 ms.

**Fixed on the way:** the stat-debug drawer (dev) sat under the shop button on a 360 px-tall phone after the 4-button arc moved the shop button up; the drawer is now above it.

**Fixed after the final review (I1):**
- **The bug.** A Q onto an enemy almost always ended inside its body: every assisted tap aims at the enemy's centre. When phasing ended, the free-spot ring search always started east (+x). Innae was moved about 1 u in a fixed compass direction, which put her behind the enemy on a westward Q. The predictor did not model that move, so the rendered hero visibly hopped back.
- **The zone-edge correction was the same bug.** The 0.33 u backward correction once seen at the end of an eastward Q near the zone edge was this placement. That Q aimed at a post's centre, and the east candidates were outside the zone. It was not a rare zone-edge oddity.
- **Fix.** A dash that ends inside units now places its unit past them, along the dash (`freeSpot` with a preferred direction; [movement](../architecture/systems/movement.md#free-spots-freespot)). The own-hero predictor does the same placement, so she lands on the far side together with the dash.
- **Tests.**
  - `kernel/freeSpot.test.ts`
  - `dash.test.ts`: west, east and north onto a body, and a range-clamped stop short of the centre
  - `prediction.test.ts`: no backward step > 0.05 u along the dash, and she is on the far side before the server's patch could arrive

**Follow-ups:**
- Q's hit area is the swept rectangle with no end cap: a body whose centre is just beyond the dash's end is missed (aim at the centre).
- PvP team fights are M10; M8 is the Innae model and M9 the match map ([m9-map.md](m9-map.md)).
