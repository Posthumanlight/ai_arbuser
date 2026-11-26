# Stats and modifiers

> **Phase:** `stats` (`StatRecomputeSystem`, `CcFlagsSystem`, `RegenSystem`) · **Location:** `shared/src/sim/stats/`
> **Rules:** [design/heroes.md](../../design/heroes.md#stats) · **Decision:** [ADR 0003](../../adr/0003-flat-stats-growth.md)

## Purpose
This is the one way every unit's numbers are computed: heroes, creeps, bosses and summons. Levels, items, statuses and difficulty scaling all feed in as **modifiers**. Nothing else writes final stats.

## Stat list

```ts
export const STAT_KEYS = [
  'maxHp', 'hpRegen', 'maxMana', 'manaRegen',
  'attackDamage', 'abilityPower', 'armor', 'magicResist',
  'attackSpeed', 'attackRange', 'critChance', 'critMultiplier',
  'moveSpeed', 'abilityHaste', 'lifesteal',
  'damageAmp', 'damageReduction',
] as const;
export type StatKey = typeof STAT_KEYS[number];
export type StatId = number & { __brand: 'StatId' };   // index into STAT_KEYS, compiled at registry load
```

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
| `Stats` | `base: Float64Array`, `final: Float64Array`, `dirty: boolean` | `maxHp`, `maxMana`, `moveSpeed`, `attackRange` (for HUD, prediction and indicators) |
| `Modifiers` | `list: Modifier[]` (pooled entries) | no |
| `Health` | `hp`, `shield` (sum of shield instances, for display) | yes (`u32`: levels are uncapped) |
| `Mana` | `mp` | yes |
| `CcFlags` | `canMove`, `canAttack`, `canCast`, `targetable`, `damageable`, `ccImmune` (derived) | `canMove` and `canCast` only |

## Data

```ts
type ModOp = 'flat' | 'pctAdd' | 'pctMul';
interface Modifier { stat: StatId; op: ModOp; value: number; source: ModSourceKey }
// ModSourceKey: 'level' | `item:${slot}` | `status:${instanceId}` | 'scaling' | 'duel-handicap'
interface StatBlockDef { [K in StatKey]?: number }               // base values in hero/creep defs
interface GrowthDef    { [K in StatKey]?: number }               // per level (heroes)
```

## Formula (the single source)

There is no per-unit `Level` component. Heroes read the shared **team level** from `TeamProgress` via `LevelSource` ([progression](progression.md)). Enemies use their spawn round as their level and get their scaling from modifiers.

```
base(s)  = def.base[s] + def.growth[s] × (level − 1)          // level = team level (heroes)
final(s) = clamp( (base(s) + Σ flat(s)) × (1 + Σ pctAdd(s)) × Π (1 + pctMul(s)) )
```
- `pctAdd` stacks additively (most item and buff percentages). `pctMul` stacks multiplicatively (rare: scaling, enrage, the boss slow-resistance factor).
- **Slows** are `pctMul` on `moveSpeed` with negative values, so they compound but never reach zero. Only the **strongest** slow applies (*draft*). That rule is implemented in the status system, which tags slow modifiers and keeps only the maximum.
- `abilityHaste` is used as `cooldownTicks × 100 / (100 + haste)`, evaluated where the cooldown is set.

`computeStat(base, mods, statId, clamps): number` is a **pure function**, tested in isolation.

## Algorithm
- A team level-up marks **every hero** dirty (one level, many heroes).
- Anything that changes modifiers (item add/remove, status apply/remove/stack change, scaling) calls `StatService.addModifiers(e, mods)` / `removeBySource(e, source)` and sets `Stats.dirty = true`. They never write `final` directly.
- `StatRecomputeSystem` (phase `stats`): for dirty entities only, recompute every stat in a single pass over the modifier list (accumulate into scratch arrays, so there are no allocations).
- **HP/mana on max change:** if `maxHp` increases, add the delta to `hp` (so buying HP heals by that amount); if it decreases, clamp `hp`. The same applies to mana.
- `RegenSystem`: `hp += hpRegen × dt`, unless the unit is dead. No regen in duel countdowns.
- `CcFlagsSystem`: derives the flags from the entity's active status **tags** ([status-effects](status-effects.md#crowd-control-tags)). Flags are recomputed only when the status set changed (a dirty flag shared with stats).

## Read API (ISP)

```ts
interface ReadonlyStats { get(e: EntityId, s: StatId): number }   // what effect handlers & AI get
```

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
- Strongest-slow-only vs. compounding slows? (*draft: strongest only*)
- Should armor and magic resist penetration stats exist in v1? (*draft: no*)
