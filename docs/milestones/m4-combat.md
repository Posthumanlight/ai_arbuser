# Milestone 4: Combat core (auto-attacks, skill infrastructure, demo skillshot)

> **Goal:** heroes and chasers fight with the M3 stats.
> - Heroes auto-attack (idle auto-acquire, focus, attack-move) and cast a Q skillshot that hits the first enemy on its path.
> - Chasers attack back. Dead chasers are removed, and a dead hero respawns.
> - Skills are data on a reusable effect pipeline, with one shared toolkit for finding, selecting and counting targets.
>
> Design sources: [combat.md](../architecture/systems/combat.md), [abilities.md](../architecture/systems/abilities.md), [ADR 0005](../adr/0005-data-driven-effect-pipeline.md), [controls-ux.md](../design/controls-ux.md).
> Task plan: [2026-11-30-m4-combat.md](../superpowers/plans/2026-11-30-m4-combat.md).

## Owner decisions (2026-11-30)
- **Both sides fight.** Chasers auto-attack heroes. A dead chaser is removed. A dead hero respawns after a few seconds at a spawn point. This is a demo rule until Prep exists.
- **Skill input:**
  - **Desktop:** Q casts toward the cursor (smart-cast).
  - **Mobile:** an on-screen Q button.
    - Drag to aim, with a line indicator. Release to cast. Drag back onto the button to cancel.
    - A tap quick-casts toward the nearest enemy (aim assist).
- **Auto-attack:**
  - An idle hero attacks the nearest enemy in range.
  - Right-clicking an enemy (desktop) or tapping it (mobile) focuses it.
  - Desktop attack-move: press A, then left-click.
  - Moving cancels the attack.
- **Skill infrastructure:** the effect-pipeline core:
  - `AbilityDef` data
  - `Scalar` formulas
  - an effect queue with `damage` / `spawnProjectile` / `select` handlers
  - a shared target toolkit: circle, cone, line, first-on-ray; filter, sort, max, count

  Statuses, areas and dashes come later as new handlers.

## Calls made (*my call*)
- **Attack commands use the input channel; casts use a message.** `attackUnit` and `attackMove` travel on the movement input channel, with new `MoveInput.cmd` and `target` fields, so they stay ordered with moves and prediction replays them. Casts are a hand-parsed `cast` message and are not predicted. Recorded in ADR 0011.
- **Idle auto-acquire never walks.** It only picks enemies already in range. Focus and attack-move do walk.
- **Melee auto-attacks only.** Ranged attacks will reuse `spawnProjectile` later.
- **Projectile collision.** Skillshots stop at pillars and at the zone edge, and pass through allies.
- **Kills give team XP.** The chaser has a bounty of 20 XP. There is no gold yet.
- **Left out of this milestone:**
  - crowd-control flags
  - shields
  - lifesteal and heal
  - hit flash
  - damage numbers
  - attack animation

  Feedback is HP bars, projectiles and removal on death.
- **The ability button is plain DOM**, like the debug controls. Preact comes with the full HUD.
- **A client "unit" is an entity with `unitKind`.** Projectiles also have positions, so position alone no longer identifies a unit.

## Scope
| Area | Deliverable |
|---|---|
| Data | `Scalar` + `evaluateScalar`. `UnitDef` gains `attack`, `abilities` and `bounty`. `AbilityDef`, `EffectDef` (damage, spawnProjectile, select), `TargetFilter`. Registry validation. |
| Targeting | `TargetEnv` (implemented over the world and over the client mirror), `canInteract`, `selectTargets` (circle, cone, line; sort, max), `countTargets`, `firstOnRay` |
| Effects | `EffectQueue`, `EffectResolveSystem` (depth 4, budget 2000/tick), typed handler registry, `DamageService` (scalar, crit on attacks, amp and reduction, armor/MR, `Dying`) |
| Life | `Dying`/`Dead`, `isActive` across the movement, AI and targeting systems. `DeathSystem` (creep despawn, hero dead, kill XP). `RespawnSystem` (5 s). |
| Attacks | `AutoAttack`/`AttackState`, `attack`/`attackMove` intents, windup/recovery with a fractional carry. Chasers attack. |
| Projectiles | `Projectile`, `ProjectileSystem` (swept first hit, pillar and zone stop, max distance), the `spawnProjectile` handler |
| Abilities | `AbilitySet`, `validateCast`, `CastSystem` (mana, cooldown with haste, cast time), the `cast` intent, Arc Bolt on the dummy's Q |
| Net | `MoveInput.cmd`/`target`, the `cast` message. Synced: `Dead`, `AbilityCooldowns`, `ProjectileView`, `UnitStats.attackRange`. Prediction for attack commands and death. ADR 0011. |
| Client | Unit picking, right-click attack, A + click attack-move, Q at the cursor. Mobile tap-to-focus and the Q button (drag, cancel, tap with aim assist). Projectile rendering, aim indicator, respawn banner, cooldown sweep. |

## Draft numbers (source of truth: `packages/shared/src/data`)
- **Arc Bolt (Q):**
  - direction targeting
  - range 10
  - projectile speed 18, radius 0.3
  - damage `{ perLevel: 5, ratios: { attackDamage: 1 } }`, physical: the owner formula `5 × level + AD`
  - cost 30 mana
  - cooldown 4 s
  - cast time 0 (instant)
- **Melee attacks:** `windupFrac` 0.3. The period is `1 / attackSpeed` seconds.
- **Mitigation:** `mitigate(r) = r ≥ 0 ? 100/(100+r) : 2 − 100/(100−r)`.
- **Respawn:** 5 s. **Chaser bounty:** 20 XP.
- **Effects:** depth limit 4, at most 2000 requests per tick.
- **Mobile tap:** ≤ 250 ms and inside the joystick dead zone. **Ability button:** 64 px.

## Acceptance
1. **Scalar formula:** `evaluateScalar` gives `5 × level + AD` at levels 1, 10 and 40, with clamps. The `mitigate` table includes negative armor.
2. **Target toolkit:**
   - `selectTargets` handles circle, cone and line boundaries, filters by team, zone and alive, sorts and caps.
   - `countTargets` equals the number of selected units.
   - `firstOnRay` hits the nearest unit, is blocked by pillars and ignores allies.
3. **Damage:** amounts are exact after armor. Crits are deterministic per seed. `true` damage ignores armor. The depth guard and the budget hold.
4. **Death and respawn:**
   - A chaser at 0 HP is removed and gives 20 XP exactly once.
   - A dead hero neither blocks nor gets targeted.
   - It respawns at 5 s with full HP and mana.
5. **Auto-attacks:**
   - The attack count is correct over 10 s at attack speeds 0.8 and 3.0.
   - Moving during windup cancels the hit.
   - Idle auto-acquire never moves the hero.
   - Focus chases, then hits. Attack-move engages, then continues.
   - A ring of chasers kills an idle hero.
   - A hero fighting back escapes a ring.
6. **Skillshot:**
   - Arc Bolt damages only the first enemy in line.
   - It passes through allies, stops at pillars and expires at range 10.
   - It does not tunnel through a unit.
   - Cooldown, mana and rejection reasons work.
7. **Net:**
   - Attack commands over the input channel focus and converge under prediction.
   - A malformed `cast` is dropped without a disconnect.
   - Death and respawn snap without a long blend.
8. **Controls:**
   - Desktop: right-click an enemy, A + click, Q at the cursor.
   - Mobile: tap-to-focus, and the Q button drag, cancel and tap.
   - None of these moves the unit unless it means to.
9. **Performance:**
   - ≤ 150 draw calls with 100 chasers fighting.
   - The movement bench is reported against the M3 baseline (p95 2.40 ms), and the combat phase cost is reported.
10. **Green suite:** `npm run typecheck && npm test && npm run lint && npm run e2e` pass.

## Results (2026-11-30)
- **Tests:** `npm test` passes (57 files, 321 tests, including the final-review fix tests). `typecheck` and `lint` are clean.
- **E2E:** `npm run e2e` gives 16 passed and 16 skipped; every skip is device-specific (desktop-only or mobile-only). The new `combat.spec.ts` covers:
  - right-click kills a post and team XP rises
  - Q hits only the first post in line
  - attack-move engages
  - an idle hero in a ring dies and respawns
  - mobile Q-button drag casts
  - mobile tap focuses an enemy
- **Acceptance 1–8 and 10:** met. Unit tests and scenario tests cover them.
- **Draw calls:** 11–12 with about 63 units fighting, on desktop and on Pixel 7 landscape: units 4, bars 4, projectiles 1, aim line 1, and the scene. The crowd e2e still asserts ≤ 150 with 100 chasers.
- **Acceptance 9, performance:**
  - **Combat cost:** the combat → death phases cost mean 0.19 ms and p95 0.33 ms after the final-review allocation fix (0.28–0.30 / 0.58–0.69 ms before). That's with 5 heroes casting and 100 chasers fighting (`combat.bench.ts`, report only).
  - **Movement bench:** now combat-free, the M2/M3 scenario. It is over the 2 ms p95 gate on this machine, at p95 2.6–4.0 ms.
  - **Movement A/B:** the T4 snapshot and the current tree were alternated three times on the same machine. The current tree is consistently 0.1–0.3 ms slower on the mean, though no movement-phase system changed after T4. The cause is not isolated. Candidates:
    - more component types (ECS lookups, JIT polymorphism)
    - GC from other phases

    This is flagged for the owner, together with the M3 bench decision.
- **Not verified:** a real phone over LAN, and a manual throttled session (`COLYSEUS_LATENCY=150`). The prediction harness covers the attack command at a 150 ms round trip in unit tests.
