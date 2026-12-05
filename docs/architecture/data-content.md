# Data and content

> Location: `packages/shared/src/data/`. All content and **every balance number** lives here ([principles](principles.md#1-single-sources-of-truth-dry)).

## Goals
- Add a hero, creep, item or status **without touching core code** (OCP).
- Content is plain typed TS objects, which are easy to generate with AI and easy to review in diffs.
- Mistakes are caught at **compile time** (types) or at **load/test time** (cross-reference validation), never mid-match.

## Layout

```
data/
  ids.ts                # branded id types + helpers
  scalar.ts             # Scalar type + evaluateScalar()
  stats.ts              # STAT_CLAMPS (the stat list is STAT_KEYS in sim/stats)
  units/                # M3 grey-box units: UnitDef { stats: { base, growth? } } (growth = per team level, heroes)
  debug.ts              # dev-only stat presets (haste/surge/slow), hurt fraction
  scalar.ts             # Scalar + evaluateScalar (M4)
  combat.ts             # damage types, RESPAWN_SECONDS, effect depth/budget (M4)
  abilities/            # AbilityDef data (M4: arcBolt) + index (ABILITY_DEFS, which also joins each hero's co-located abilities)
  resources/            # ResourceDef data (ADR 0014; none ships yet) + index (RESOURCE_DEFS)
  economy.ts            # ECONOMY: inventory slots, sell ratio, max components, debug gold (M5)
  items/                # ItemDef data (M5: components.ts, advanced.ts) + index (ITEM_DEFS, shop order)
  statuses/             # StatusDef data (M5: cinderBurn, cinderCodexPassive; M8.2: optional `attackStyle`, one of `ATTACK_STYLES`, which a visual maps through `actions['attack.<style>']`; a dash effect's optional `cancelOrders` drops the caster's move/attack orders when it resolves) + index (STATUS_DEFS, which also joins each hero's co-located statuses)
  heroes/
    innae.ts            # M7: hero def + its abilities + its statuses (co-located; INNAE_ABILITIES / INNAE_STATUSES)
    index.ts            # explicit list of heroes (HERO_DEFS, no glob magic)
  creeps/  bosses/                      # planned; shared statuses (stun, slow, …) join statuses/
  rounds.ts  waves.ts  duels.ts  score.ts  progression.ts  scaling.ts   # rounds: chunk lists; waves: chunk release + timers; duels: team-fight rules
  visuals/              # M8: the single visual table (VISUAL_DEFS) — ADR 0012. types.ts (VisualDef = placeholder | skinned, ClipMeta: loop, hitTime, range, fit, layer, keepRoot, speed, maxTimeScale, variants, blend; M8.2's `exitTimes` was removed in M8.3 together with the neutral stop; `walkBelow` is optional (without it every moving speed plays `run`; `maxTimeScale` caps the ground-fitted tempo, Innae 2.5, `speed` = the clip's measured natural ground speed, guarded by a pipeline test); `turnTime` (optional, both visual kinds, > 0, default `DEFAULT_TURN_TIME` = 0.15 s) is the seconds a 180 degree visual turn takes to settle; `blend` (optional, on a skinned visual and per clip = blending INTO that clip; `BlendParams { seconds, decayHalfLife }`, registry: 0 < seconds ≤ 1, decayHalfLife > 0) tunes the M8.3 dead blend of full-body switches, resolved only by `blendFor` (clip > visual > `DEFAULT_BLEND` = 0.25 s / 0.08 s, draft); families.ts: SKELETON_FAMILIES = feet + upper-body root per skeleton family), c1_innae.ts (model path, scale, yawOffset, clip map; hitTime/range are draft), index.ts (VISUAL_DEFS, visualDef). `actions` keys are `attack`, `attack.<AttackStyle>`, `cast` or `cast.<CastableSlot>` (the registry rejects any other key); `StatusDef.attackStyle` (one of `ATTACK_STYLES` in `data/combat.ts`) makes a unit's swings play `attack.<style>` while the status is held. The registry checks every unit's `visual` exists and the skinned rules (id pattern, idle/run/death, attack hitTime, range 0 ≤ start < end); clip lengths are checked by the asset pipeline. The client's unitLooks reads this table.
  registry.ts           # buildRegistry(): compile + validate
```

## Definitions
Definitions use `as const satisfies` so ids stay literal types and shapes are checked:

```ts
export const shockMine = {
  id: 'voltshot.shock-mine' as AbilityId,
  slot: 'W',
  targeting: { kind: 'point' },
  range: { base: 8 },
  cost: { base: 50, perLevel: 2 },
  cooldown: { base: 12, perLevel: -0.15, min: 7 },  // seconds in data → ticks in registry
  castTime: 0.2,
  effects: [
    { type: 'spawnArea', shape: { kind: 'circle', radius: 2 }, delay: 0.8,          // arming delay = telegraph
      effects: [{ type: 'select', selector: { kind: 'areaContents', filter: { team: 'enemy' } },
                  effects: [
                    { type: 'damage', damageType: 'magic', amount: { base: 30, perLevel: 6, ratios: { abilityPower: 0.6 } } },
                    { type: 'applyStatus', status: 'status.root', duration: { base: 1 } },
                  ] }] },
  ],
  visual: { castClip: 'cast', vfx: 'vfx.shock-mine' },
} as const satisfies AbilityDef;
```

### Ids
- Branded string ids (`HeroId`, `AbilityId`, `StatusId`, `ItemId`, `CreepId`, `BossId`, `VisualId`), namespaced by owner: `'voltshot.shock-mine'`, `'status.stun'`, `'item.swiftstep-greaves'`.
- Ids are **stable**: they appear in sync and in replays. Renaming an id is a migration, not a refactor.

### Scalar: numbers that scale
```ts
interface Scalar {
  base?: number;                             // flat part (default 0)
  perLevel?: number;                         // × level (team level for heroes, spawn round for enemies)
  ratios?: Partial<Record<StatKey, number>>; // × source's final stat
  targetRatios?: Partial<Record<StatKey, number>>;              // × target's live final stat (damage amounts only, M5)
  selfRatios?: Partial<Record<'hpFrac' | 'missingHpFrac', number>>; // × the status holder's HP state (status modifiers only, M7)
  min?: number; max?: number;                // clamps (required when perLevel < 0)
}
// value = clamp(base + perLevel × level + Σ ratio × stat + Σ targetRatio × targetStat + Σ selfRatio × holderState, min, max)
evaluateScalar(s, { level, stats }): number
```
- Used for damage, heal, shield, cooldown, cost, range, duration and anything else that scales. There is one evaluator (DRY).
- There are **no ability ranks** ([ADR 0008](../adr/0008-team-xp-level-scaled-abilities.md)). Abilities get stronger through `perLevel` and `ratios`. Example (owner's): `damage = 5 × level + attackDamage` → `{ perLevel: 5, ratios: { attackDamage: 1 } }`.
- **No formula strings and no `eval`.** If something needs more than a Scalar, it's a new effect type or a `script`.

## Registry: compile then validate
`buildRegistry(rawData): DataRegistry` runs once per process, and once in tests:

1. **Compile:**
   - seconds → ticks (`secondsToTicks`, rounded, minimum 1 for non-zero values)
   - `StatKey` strings → numeric `StatId` indices
   - freeze everything (`Object.freeze`, deep)
2. **Validate** (throws an aggregated error listing every problem):
   - Every referenced id exists (statuses in `applyStatus`, abilities in items and AI, visuals, creeps in rounds).
   - A Scalar that decreases with level (`perLevel < 0`) has a `min`. Cooldowns, durations and ranges stay positive at levels 1–100 (sampled).
   - No status applies itself in its own `onApply` trigger without `maxDepth`. Trigger cycles are detected with a graph check.
   - *Planned:* every hero has Q, W, E, R and a passive; R has `unlockLevel`. *As built (M7):* a unit's `abilities` may name only the castable slots Q, W, E, R (`CASTABLE_SLOTS`): slot P holds no ability, because a passive is a permanent status listed in `UnitDef.passives`, and every id there must be a known **permanent** status.
   - Targeting kinds a slot may use: `point` (clamped to `range`), `direction`, `none` (aim ignored) and `unit`. `unlockLevel` is a team level. The synced cooldown fields per slot are generated from `ABILITY_SLOTS`, so a data change never needs a schema edit.
   - *Planned (bosses):* every boss phase threshold is in decreasing order.
   - Every number is finite and inside the stat clamps.
3. Expose a read-only `DataRegistry` interface:

```ts
interface DataRegistry {
  hero(id: HeroId): CompiledHeroDef;
  ability(id: AbilityId): CompiledAbilityDef;
  status(id: StatusId): CompiledStatusDef;
  item(id: ItemId): CompiledItemDef;
  creep(id: CreepId): CompiledCreepDef;
  boss(id: BossId): CompiledBossDef;
  rounds(): readonly CompiledRoundDef[];
  visual(id: VisualId): VisualDef;
  tuning: CompiledTuning;   // score weights, xp curve, scaling, chunk release rules, wave timers, team-fight rules, share radius…
}
```

The client uses the same registry for tooltips, ranges and aim indicators, so it never hard-codes numbers.

## Adding content (recipes)

**New hero:**
0. A hero is a `UnitDef` with `selectable: true` and a display `name` (registry checks: kind `hero`, a non-blank name; the lobby hero picker shows it); `registry.heroes()` lists them in data order for hero select. `UNIT_DEFS` includes `HERO_DEFS`.
1. Create `data/heroes/<hero>.ts`: the hero def (base stats, growth, attack type, `abilities` per castable slot, `passives`: its permanent passive statuses) plus its abilities and statuses. `spawnUnit` applies the passives (trace root `passive:<unit id>`); being permanent, they survive death and revive.
2. Add the hero to `heroes/index.ts`, and its abilities and statuses to `ABILITY_DEFS` / `STATUS_DEFS` (M7 example: `data/heroes/innae.ts`, scenarios in `innae.scenario.test.ts`).
3. Add a visual: a GLB with provenance ([rendering-animation](systems/rendering-animation.md)) or a procedural recipe.
4. Run `npm test`. Data validation and the hero smoke scenario run automatically for every hero.

**New creep:** a creep def (stats, attack, abilities with AI usage rules), a procedural visual recipe, and a reference from `rounds.ts`.

**New item:** an item def (cost, modifiers, optional passive status, optional active ability, recipe components), added to `items/index.ts`.

**New mechanic** (the data can't express it): add an effect, trigger, selector or behavior tree node type plus its handler, as described in the relevant system doc. Prefer that over a `script` effect.

## Open questions
- Hot reload of data in dev (server restart vs live registry swap)? (*draft: restart*)
- Should designers ever edit JSON/sheets instead of TS? If so, generate TS from sheets; keep TS as the source of truth.
