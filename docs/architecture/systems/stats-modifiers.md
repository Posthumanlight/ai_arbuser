# Stats and modifiers

> **Phase:** `stats` (`StatRecomputeSystem`, `RegenSystem`) · **Location:** `shared/src/sim/stats/`
> **Status (M3):** built: modifiers, team-level growth, clamps, health with regen (mana removed, ADR 0014), sync, debug stat play. *Planned:* shields, the strongest-slow rule (status system).
> **Status (M7):** `StatService.replaceModifier(e, mod)` sets the value of the modifier with the same (source, stat, op), or adds it; dynamic status modifiers use it ([status-effects](status-effects.md#dynamic-modifiers)). `CcFlags` (`targetable`, `phasing`) is built, folded in phase `status` by `CcFlagsSystem` ([status-effects](status-effects.md#as-built-m7)).
> **Rules:** [design/heroes.md](../../design/heroes.md#stats) · **Decision:** [ADR 0003](../../adr/0003-flat-stats-growth.md)

## Purpose
This is the one way every unit's numbers are computed: heroes, creeps, bosses and summons. Levels, items, statuses and difficulty scaling all feed in as **modifiers**. Nothing else writes final stats.

## Stat list

```ts
export const STAT_KEYS = [
  'maxHp', 'hpRegen',
  'attackDamage', 'abilityPower', 'armor', 'magicResist',
  'attackSpeed', 'attackRange', 'critChance', 'critMultiplier',
  'moveSpeed', 'abilityHaste', 'lifesteal', 'abilityVamp',
  'damageAmp', 'damageReduction',
] as const;
export type StatKey = typeof STAT_KEYS[number];
export type StatId = number & { __brand: 'StatId' };   // index into STAT_KEYS, compiled at registry load
```

`lifesteal` is the share of **attack** damage dealt (any hit whose effect chain started with an auto-attack, on-hit procs included) that heals the attacker. `abilityVamp` is the share of **ability** damage dealt (any hit whose effect chain started with an ability) that heals the caster. Both are applied by `DamageService` through `HealService` ([combat](combat.md#damage-pipeline-damageserviceapply)); both are open-ended (min 0).

Clamps live in `data/stats.ts` (*draft*):

| Stat | Clamp |
|---|---|
| `attackSpeed` | 0.2–3.0 |
| `moveSpeed` | 1.5–9 |
| `critChance` | 0–1 |
| `damageReduction` | ≤ 0.8 |
| others | ≥ 0 |

## Components

| Component | Data | Synced |
|---|---|---|
| `Stats` | `base`, `growth: Float64Array` (from the def), `final: Float32Array`, `dirty: boolean` | no (see `UnitStats`) |
| `UnitStats` | `maxHp`, `moveSpeed`, `attackRange`: a projection of `final`, written only by recompute | yes (`u32`, `f32`, `f32`) |
| `Modifiers` | `list: Modifier[]` | no |
| `Health` | `hp` (float in the sim) | yes (`u32`, rounded by the adapter: levels are uncapped) |
| `HeroResource` | `id`, `cur`, `max`; only heroes whose def declares a resource have it ([ADR 0014](../../adr/0014-no-mana-hero-resources.md)); written only by `ResourceService` (check, pay, regen, reset) | yes (`str`, `u16`, `u16`) |
| `CcFlags` | Built (M7): `targetable`, `phasing` (derived from status tags; `sim/status/ccFlags.ts`). *Planned:* `canMove`, `canAttack`, `canCast`, `damageable`, `ccImmune` | yes: `targetable`, `phasing` (`bool`); *planned:* `canMove`, `canCast` |

- **`final` is a `Float32Array`** (*my call*, M3): the synced `f32` `moveSpeed` is then bit-identical to the value the server steers with, so client prediction is exact.
- **`UnitStats`** keeps the wire small: clients get only what the HUD and prediction need. The full stat list reaches the client only through the dev-only `debug:heroStats` message.
- Shields are not in `Health` yet (no shields exist). `attackRange` will join `UnitStats` when indicators need it.

## Data

```ts
type ModOp = 'flat' | 'pctAdd' | 'pctMul';
interface Modifier { stat: StatKey; op: ModOp; value: number; source: string }
// source: `item:${slot}` | `status:${instanceId}` | 'scaling' | 'duel-handicap' | `debug:${preset}:${n}`
interface StatBlockDef { [K in StatKey]?: number }               // base values in hero/creep defs
interface GrowthDef    { [K in StatKey]?: number }               // per level (heroes)
```

## Formula (the single source)

There is no per-unit `Level` component. Heroes read the shared **team level** from `TeamProgress` via `LevelSource` ([progression](progression.md)). Enemies use their spawn round as their level and get their scaling from modifiers.

```
base(s)  = def.base[s] + def.growth[s] × (level − 1)          // level = team level (heroes)
final(s) = clamp( (base(s) + Σ flat(s)) × (1 + Σ pctAdd(s)) × Π (1 + pctMul(s)) )
```
- **Owner rule (2026-11-30):** `pctAdd` sources **sum**; `pctMul` sources **compound** and apply **after** `pctAdd`. Most item and buff percentages are `pctAdd`; `pctMul` is for scaling, enrage, the boss slow-resistance factor.
- **Worked example** (dummy hero, base `moveSpeed` 5): two `pctAdd` +0.2 → 5 × (1 + 0.4) = **7**. Add two `pctMul` +0.2 → 7 × 1.2 × 1.2 = 10.08 → clamped to **9**. One of each → 5 × 1.2 × 1.2 = **7.2**.
- **Slows** are `pctMul` on `moveSpeed` with negative values, so they compound but never reach zero. Only the **strongest** slow applies (*draft*). That rule belongs to the status system (tag slow modifiers, keep only the maximum); until statuses exist (M3), slows compound like any `pctMul`.
- `abilityHaste` is used as `cooldownTicks × 100 / (100 + haste)`, evaluated where the cooldown is set.

`computeStat(base, flat, addSum, mulProd, clamp): number` is a **pure function**, tested in isolation.

## Algorithm
- A team level-up marks **every hero** dirty (one level, many heroes).
- Anything that changes modifiers (item add/remove, status apply/remove/stack change, scaling) calls `StatService.addModifier(e, mod)` / `removeBySource(e, source)`, which set `Stats.dirty`; a dynamic status modifier changes its value with `replaceModifier(e, mod)` (dirty only when the value changed). Nothing else writes `final`.
- `StatRecomputeSystem` (phase `stats`): for dirty entities only, recompute every stat in a single pass over the modifier list (accumulate into scratch arrays, so there are no allocations). `spawnUnit` recomputes immediately, so a new unit has valid stats on its first tick.
- **Timing:** recompute runs in `stats`, after `movement`. A modifier added during tick N reaches movement on tick N+1; client prediction absorbs that tick as a small blended correction.
- **`maxMoveSpeed()`:** the fastest final `moveSpeed` among living units (cached; rescanned when a `moveSpeed` changes or a unit despawns). Steering uses it as the avoidance reach bound; the client predictor uses the max synced `moveSpeed` the same way.
- **HP on max change:** if `maxHp` increases, add the delta to `hp` (so buying HP heals by that amount); if it decreases, clamp `hp`.
- `RegenSystem`: `hp += hpRegen × dt`, unless the unit is dead. No regen in PvP fight countdowns.
- `CcFlagsSystem`: derives the flags from the entity's active status **tags** ([status-effects](status-effects.md#crowd-control-tags)). As built (M7) it runs in phase `status`, after `StatusTickSystem`, and folds every unit each tick (status lists are a few entries long).

## Read API (ISP)

```ts
interface ReadonlyStats { get(e: EntityId, k: StatKey): number; maxMoveSpeed(): number }   // what systems, effect handlers & AI get
```
`StatService` (`ctx.services.stats`, also `sim.stats`) adds `addModifier`, `replaceModifier`, `removeBySource`, `modifiers`, `markDirty`, `markHeroesDirty`, `recompute`, and `breakdown(e, k, out)` (base, Σflat, Σ%add, Π%mul, final: for tooltips and the dev panel).

## Events
None. Stats are derived state. The client sees `maxHp` etc. through sync.

## Extension points
- **New stat:** add it to `STAT_KEYS`, plus a clamp, plus wherever it is consumed. The registry compiles indices automatically.
- **New modifier source:** a new `ModSourceKey` prefix.

## Tests
- `computeStat` table tests: flat only; pctAdd stacking; pctMul compounding; clamps; strongest-slow rule.
- A team level-up recomputes every hero and heals each by its delta. Selling an HP item clamps HP.
- At team level 100, every final stat is finite and within its clamp (uncapped growth guard).
- Removal by source removes only that source's modifiers.

## Open questions
- Strongest-slow-only vs. compounding slows? (*draft: strongest only, built with the status system; M3 compounds*)
- Should armor and magic resist penetration stats exist in v1? (*draft: no*)
