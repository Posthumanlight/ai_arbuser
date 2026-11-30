# Milestone 3: Stats system, bound to moving units

> **Goal:** every unit's numbers come from one stat pipeline: base + per-level growth + modifiers.
> - Units move at their **computed** `moveSpeed` on the server and in client prediction.
> - In dev builds you can level the team up, stack test haste and slow, hurt your hero and watch it regenerate. HP and mana bars and a stat panel show the result live.
>
> Design sources: [stats-modifiers.md](../architecture/systems/stats-modifiers.md), [progression.md](../architecture/systems/progression.md), [ADR 0003](../adr/0003-flat-stats-growth.md), [ADR 0008](../adr/0008-team-xp-level-scaled-abilities.md).
> Task plan: [2026-11-30-m3-stats.md](../superpowers/plans/2026-11-30-m3-stats.md).

## Owner decisions (2026-11-30)
- **Demo:** "debug stat play":
  - debug keys level up the team and add or remove test haste and slow
  - HP and mana bars over units
  - a panel with the own hero's final stats
  - speed visibly changes, and prediction stays in sync
- **Scope:** modifier pipeline + team level and growth + health and mana with regen. Crowd-control flags wait for the status system.
- **Units:** keep `unit.dummy` (hero) and `unit.chaser`, with full draft stat blocks. There are no launch-hero defs yet.
- **Percentage rule:** `%add` sources **sum**, so two +20% give ×1.4. `%mul` sources **compound**, so two +20% give ×1.2 × 1.2 = ×1.44. `%mul` applies after `%add`:

  `final = clamp((base + Σflat) × (1 + Σ%add) × Π(1 + %mul))`

## Calls made (*my call*)
- **Final stats are a `Float32Array`.** The synced `moveSpeed` (`f32`) is then bit-identical to the value the server steers with, so prediction stays exact.
- **Synced stats are a projection, `UnitStats { maxHp, maxMana, moveSpeed }`**, written only on recompute. The full stat list reaches the client only through the dev-only `debug:heroStats` message.
- **`TeamProgress` lives on a singleton match entity**, synced by the generic adapter. Every "unit" count (client mirror, tests, e2e) counts only entities with a `position`.
- **The avoidance reach bound is the live max final `moveSpeed`**, no longer the max base speed in the unit defs.
- **"Strongest slow only" waits for the status system.** Until then, slows are negative `%mul` and compound.
- **Debug actions apply only to the sender's own hero.**
- **Units with `maxMana = 0` have no `Mana` component.**
- **`Health` has no shield field** until shields exist.
- **A modifier added during tick N reaches movement on tick N+1** (recompute runs in the `stats` phase). The client prediction absorbs that one tick as a small blended correction.

## Scope
| Area | Deliverable |
|---|---|
| Math and data | `computeStat`, modifier types, `STAT_CLAMPS`, `UnitDef.stats = { base, growth? }`, registry validation |
| Service | `StatService` (add/remove modifiers by source, dirty recompute, `get`, `maxMoveSpeed`, breakdown) and `StatRecomputeSystem` |
| Progression | `TeamProgress` singleton, `ProgressService.grantTeamXp` (multi-level-up, `teamLevelUp` event), hero growth from team level |
| Resources | `Health`, `Mana`, the max-change rule, `RegenSystem` |
| Movement | Steering and the avoidance reach read computed stats |
| Net | `UnitStats`, `Health`, `Mana`, `TeamProgress` synced; integer rounding in the adapter; prediction reads the synced speed |
| Client | Instanced HP/mana bars; team level in the overlay |
| Debug | Grant a level, add or clear modifier stacks, hurt, `debug:heroStats`, keys L/H/M/K/N/U, a touch drawer, a stat panel |

## Draft numbers (source of truth: `packages/shared/src/data`)
- **Dummy base:**

  | Stat | Value |
  |---|---|
  | maxHp | 600 |
  | hpRegen | 4 |
  | maxMana | 300 |
  | manaRegen | 3 |
  | attackDamage | 50 |
  | armor | 20 |
  | magicResist | 20 |
  | attackSpeed | 0.8 |
  | attackRange | 1.5 |
  | critMultiplier | 1.75 |
  | moveSpeed | 5 |

- **Dummy growth per team level:**

  | Stat | Per level |
  |---|---|
  | maxHp | 85 |
  | hpRegen | 0.4 |
  | maxMana | 30 |
  | manaRegen | 0.2 |
  | attackDamage | 3 |
  | armor | 3 |
  | magicResist | 1.5 |

- **Chaser:**

  | Stat | Value |
  |---|---|
  | maxHp | 220 |
  | attackDamage | 18 |
  | armor | 5 |
  | attackSpeed | 1 |
  | attackRange | 0.6 |
  | moveSpeed | 4 |

- **Clamps:**

  | Stat | Clamp |
  |---|---|
  | moveSpeed | 1.5–9 |
  | attackSpeed | 0.2–3 |
  | critChance | 0–1 |
  | damageReduction | 0–0.8 |
  | others | ≥ 0 |

- **XP to next level:** `100 + 60 × level`.
- **Debug presets** (one stack per press, at most 5 stacks each):

  | Preset | Effect |
  |---|---|
  | `haste` | moveSpeed %add +0.2 |
  | `surge` | moveSpeed %mul +0.2 |
  | `slow` | moveSpeed %mul −0.3 |

  Hurt sets HP and mana to 30%.

## Acceptance
1. **Percentage rule:** `computeStat` tests cover it (two %add 20% give ×1.4, two %mul 20% give ×1.44, mixed, flat first, clamps).
2. **Speed is applied:** a hero with +20% %add covers 1.2× the distance of an unmodified hero in the same ticks; with two %mul +20% it covers 1.44×. Clamped at 9.
3. **Level-up:** one level raises the dummy's maxHp to 685 and heals it by 85. At level 100 every stat stays finite and inside its clamp.
4. **Regen:** from 30% HP, the hero regenerates to full and stops at max.
5. **Prediction:** prediction moves at the synced speed. A speed change mid-move corrects below the snap distance.
6. **Bandwidth:** an idle full-HP crowd writes no stat fields per tick. Fractional regen writes only when the rounded value changes.
7. **Performance:** movement bench p95 ≤ 2 ms (105 units). ≤ 150 draw calls with 100 chasers, bars included.
8. **E2E:** debug stat play works end to end (`e2e/stats.spec.ts`). The existing e2e suite stays green.
9. `npm run typecheck && npm test && npm run lint && npm run e2e` green.

## Results (2026-11-30)
- **Tests:** `npm test` passes (43 files, 237 tests). `typecheck` and `lint` are clean.
- **E2E:** `npm run e2e` gives 10 passed and 10 skipped. Every skip is by device, desktop-only or mobile-only. `stats.spec.ts` covers:
  - haste + surge → 7.2 and ≥ 1.3× measured speed
  - level-up → maxHp 685
  - hurt → regen
  - the mobile S drawer
- **Acceptance 1–6, 8, 9:** met. Unit and scenario tests cover them. The prediction test asserts that the first predicted step is 7.2 × 0.05 before any server correction arrives.
- **Draw calls:** 11 with 21 units on both desktop and Pixel 7 landscape: units 4, bars 4, the rest is the scene. The crowd e2e still asserts ≤ 150 with 100 chasers.
- **Acceptance 7, the bench, is NOT met on this machine:** movement p95 is 2.40 ms, mean 1.72 ms.
  - A/B on the same machine and day, using the pre-M3 tree: p95 1.98–2.32 ms (mean 1.25–1.34).
  - The same pre-M3 tree with entity ids shifted by one: p95 2.35–2.47 ms (mean 1.66–1.68).
  - The bench's fixed crowd scenario changes with the chasers' think stagger (`entity % 4`). The match singleton entity is created first and shifts every id by one, which produces that change. The stats code itself is within noise.
  - The 2 ms budget has less headroom than in M2 (where p95 was 1.68–1.79 ms on a quieter run).
- **Not verified:** a real phone over LAN, and a throttled-network session (`COLYSEUS_LATENCY=150`). The prediction harness covers 150 ms round-trip latency in unit tests.
