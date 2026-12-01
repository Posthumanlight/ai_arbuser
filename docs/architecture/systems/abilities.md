# Abilities and the effect pipeline

> **Phases:** `casting` (`CastSystem`), `effects` (`EffectResolveSystem`) · **Location:** `shared/src/sim/abilities/`, `shared/src/sim/effects/`
> **Rules:** [design/heroes.md](../../design/heroes.md#kit-structure) · **Decisions:** [ADR 0005](../../adr/0005-data-driven-effect-pipeline.md), [ADR 0008](../../adr/0008-team-xp-level-scaled-abilities.md)

> **Status (M4):** built: `AbilityDef` data, `Scalar`/`evaluateScalar`, `validateCast` (shared by server and HUD), `CastSystem` (resource cost via `ResourceService`, cooldown with haste, cast time, aim: direction to the clicked point, the facing when the point is on the caster, clamped to range), the effect queue with handlers `damage`, `spawnProjectile`, `select`, and the target toolkit (`selectTargets` circle/cone/line with sort and max, `countTargets`, `firstOnRay`). Demo ability: Arc Bolt (Q). *Planned:* unit targeting, channels, statuses, areas, motion, triggers, scripts.

> **Status (M5):**
> - `EffectContext` carries `trace` (root cause first; `origin` is its last step) and `deriveContext(parent, origin, …)` builds trigger and status steps (`formatTrace` prints `kind:id > …`).
> - `Scalar.targetRatios` scale by the **target's** live final stats when the effect resolves (`{ targetRatios: { maxHp: 0.1 } }` = 10% of the target's max HP); the registry allows them only in damage amounts.
> - New effect `applyStatus { status, to? }`; `onCast` fires on cast completion.
> - **M7:** new effect `heal { amount: Scalar, to?: 'target' | 'source' }` (default: the context target) applied through `HealService`; the registry validates its amount (no `targetRatios`).
> - The registry validates every effect tree (abilities, status pulses, trigger effects) with one recursive walk, including `applyStatus` status ids.
> - **M7:** `Scalar.selfRatios` (`hpFrac`, `missingHpFrac`) scale by the HP state of the unit **holding** a status; the registry allows them only in status modifier values ([status-effects](status-effects.md#dynamic-modifiers)). `evaluateScalar` stays the one evaluator.
> - **M7:** `canInteract` also requires the unit to be **targetable** (`TargetEnv.targetable`, from `CcFlags`), except for the seeker itself: an `untargetable` unit leaves every other unit's selections (circle, cone, line, first-on-ray, auto-acquire, attack orders, creep brains).

## Purpose
One data-driven model for **everything that does something**:
- hero abilities
- item actives
- creep and boss abilities
- status periodic effects
- trigger reactions

Abilities own *when and at what* (targeting, cost, cooldown, cast time). **Effects** own *what happens*.

## Components

| Component | Data | Synced |
|---|---|---|
| `AbilitySet` | `slots: Record<AbilitySlot, { abilityId, readyAt: tick }>`; slots `P, Q, W, E, R` (heroes), `A1..A4` (enemies); item actives are referenced through the inventory | ids, `readyAt` |
| `Casting` | `slot`, `abilityId`, `target?`, `point?`, `startedAt`, `castEndsAt`, `channelEndsAt?` | `abilityId`, `startedAt`, `castEndsAt`, `channelEndsAt` (cast bar, animation) |

## AbilityDef

```ts
interface AbilityDef {
  id: AbilityId;
  slot: AbilitySlot;                  // informational for heroes; enemies use A1..A4
  unlockLevel?: number;               // team level required (R: 5); default 1
  targeting: TargetingDef;
  range: Scalar;
  cost?: { resource: string; amount: Scalar };  // hero-specific resource (ADR 0014); omitted = free
  cooldown: Scalar;                   // seconds → ticks; abilityHaste applied when set
  castTime?: number;                  // seconds; 0 = instant
  channel?: { duration: number; interruptible: boolean; tickEffects?: EffectDef[]; interval?: number };
  effects: EffectDef[];               // run when cast completes
  tags?: AbilityTag[];                // 'movement' | 'ultimate' | 'basic' | 'aoe' (filters, UI, AI)
  aiHints?: AiUsageHint[];            // when AI should use it (see enemy-ai.md)
  telegraph?: TelegraphShape;         // enemy abilities: shown during castTime
  visual?: { castClip?: ClipName; vfx?: VfxId };
}

type TargetingDef =
  | { kind: 'none' }                                  // self-cast / around self
  | { kind: 'unit'; filter: TargetFilter }
  | { kind: 'point'; minRange?: number }
  | { kind: 'direction' };

interface TargetFilter {
  team: 'enemy' | 'ally' | 'any';
  includeSelf?: boolean;
  kinds?: UnitKindTag[];               // 'hero' | 'creep' | 'boss' | 'summon'
}
```

## Scaling and unlocks
- **No ranks and no ability points.** Every number in an ability is a `Scalar` ([data-content](../data-content.md#scalar-numbers-that-scale)) evaluated at use time:
  ```
  value = clamp(base + perLevel × level + Σ ratio × casterStat, min, max)
  ```
  `level` is the **team level** (`LevelSource`). Enemies use their spawn round as their level, so the same formulas scale enemy abilities (DRY).
- The owner's example `damage = level × 5 + attack power` is written `{ perLevel: 5, ratios: { attackDamage: 1 } }`.
- Cooldowns and costs may scale too (e.g. `cooldown: { base: 10, perLevel: -0.1, min: 6 }`). **Always clamp** decreasing values, because levels are uncapped. The registry rejects a decreasing Scalar without `min`.
- **Snapshot rule (M4):** the source's stats and the level are snapshotted once, when the attack or cast first enqueues (`EffectContext.sourceStats`); nested effects share the snapshot. A projectile therefore still resolves after its caster died, and a buff gained mid-flight doesn't change a bolt already fired. Statuses snapshot `level` at application, so a DoT doesn't change mid-way.
- **Unlock:** `CastSystem` rejects a cast while `teamLevel < unlockLevel` (`castRejected { reason: 'locked' }`). The HUD greys out the button and shows the unlock level.

## Cast lifecycle (`CastSystem`)
1. A `cast` intent arrives. It is validated by the shared `validateCastTarget(view, caster, ability, target)`:
   - alive
   - unlocked
   - `canCast`
   - not already casting (unless the new ability is `instant`)
   - ready (`readyAt ≤ tick`)
   - `ResourceService.canPay` for the cost (rejection `resource`); no cost = always payable
   - target matches the filter and `canInteract` (team, zone, targetable)
   - in range (+ a small leeway)

   **Unit target out of range:** the caster walks into range, then casts (the intent persists).
2. **Start:** pay the cost and set `readyAt = tick + cooldownTicks(haste)`. *Draft:* cooldown starts at cast start, and an interrupt refunds nothing. Emit `castStarted` (with `telegraph` for enemies). Face the target.
3. **Cast time:** while `castEndsAt > tick`. A stun or silence → `castInterrupted`. A move intent cancels only before 50% of the cast time (*draft*).
4. **Complete:** enqueue `effects` with the context below and emit `castCompleted`. With a channel, keep `Casting` until `channelEndsAt` and enqueue `tickEffects` every `interval`.
5. Item actives use the **same** lifecycle; the inventory slot resolves to an `AbilityDef` (DRY).

**EffectContext** is passed down every effect:
```ts
interface EffectContext {
  source: EntityId;                // caster (or projectile/area's source)
  origin: { kind: 'ability' | 'item' | 'status' | 'attack' | 'trigger' | 'boss'; id: string };
  level: number;                   // team level (heroes) or spawn round (enemies), snapshotted at enqueue
  target?: EntityId; point?: Vec2; dir?: Vec2;
  depth: number;                   // trigger recursion guard
}
```

## EffectDef: atomic, composable actions

```ts
type EffectDef =
  // HP / resources
  | { type: 'damage'; amount: Scalar; damageType: DamageType; isAttack?: boolean }
  | { type: 'heal'; amount: Scalar }
  | { type: 'shield'; amount: Scalar; duration: number }
  // statuses
  | { type: 'applyStatus'; status: StatusId; duration?: Scalar; stacks?: number }
  | { type: 'dispel'; tags: StatusTag[]; team: 'ally' | 'enemy' }
  // motion
  | { type: 'dash'; distance: Scalar; speed: number; onArrive?: EffectDef[]; passThrough?: EffectDef[] }
  | { type: 'knockback'; distance: Scalar; speed: number; from: 'source' | 'point' }
  | { type: 'pull'; distance: Scalar; speed: number }
  | { type: 'teleport'; to: 'point' | 'target' }
  // delivery (spawn runtime entities that later run nested effects)
  | { type: 'spawnProjectile'; speed: number; radius: number; range: Scalar; homing?: boolean; pierce?: number; visual: VisualId; onHit: EffectDef[] }
  | { type: 'spawnArea'; shape: AreaShape; delay?: number; duration?: number; interval?: number; filter?: TargetFilter; visual?: VisualId; effects: EffectDef[] }
  | { type: 'summon'; unit: CreepId; count: number; duration?: number }
  // composition
  | { type: 'select'; selector: TargetSelector; effects: EffectDef[] }       // run effects per selected unit
  | { type: 'chance'; p: number; effects: EffectDef[] }                       // ctx.rng
  | { type: 'ifTarget'; filter: TargetFilter; then: EffectDef[]; else?: EffectDef[] }
  // escape hatch
  | { type: 'script'; scriptId: ScriptId; params?: Record<string, number> };
```

**Selectors** (single implementation `selectTargets`, also used by AI, aim assist and auto-acquire):
```ts
type TargetSelector =
  | { kind: 'self' } | { kind: 'target' }
  | { kind: 'circle'; radius: Scalar; center: 'source' | 'target' | 'point'; filter: TargetFilter; max?: number; sort?: 'nearest' | 'lowestHp' | 'random' }
  | { kind: 'cone'; angleDeg: number; range: Scalar; filter: TargetFilter; max?: number }
  | { kind: 'line'; length: Scalar; width: number; filter: TargetFilter; max?: number }
  | { kind: 'areaContents'; filter: TargetFilter };                          // inside the current Area
```
Every selector applies `canInteract(source, unit, filter)`: team, **same zone**, targetable and alive. Team-arena and PvP isolation therefore come for free ([match-director](match-director.md#teams-and-arenas)).

**As built (M4):** `selectTargets(env, query, out)` works over a `TargetEnv` interface implemented on the server (world + spatial hash) and on the client (mirror, for aim assist): one implementation, both sides. A unit is inside a shape when its body overlaps it. `nearest` sorts from the shape's origin; ties go to the lower entity id. `firstOnRay` sweeps a circle along a segment and reports the first unit it touches, unless a pillar or the zone edge comes first (skillshots, line checks). Cast rejections are a unit-addressed `castRejected { unit, slot, reason }` event (`noAbility`, `dead`, `locked`, `cooldown`, `mana`, `busy`).

## Effect resolution (`EffectResolveSystem`)
- Every producer (casts, attacks, projectiles, areas, statuses, triggers, the boss phase `onEnter`) **enqueues** `EffectRequest { effect, ctx }` into the `EffectQueue` service.
- The `effects` phase drains the queue FIFO. Each request is dispatched to `handlers[effect.type](request, effectApi)`.
- Handlers may enqueue more requests (composites, triggers). Two guards:
  - `ctx.depth` is limited to 4.
  - At most 2,000 requests are processed per tick. On overflow, log, drop the rest and count it in metrics.
- **The handler registry is exhaustively typed:**
  ```ts
  const handlers: { [K in EffectDef['type']]: EffectHandler<Extract<EffectDef, { type: K }>> } = {
    damage: damageHandler, heal: healHandler, /* … compile error if one is missing */
  };
  ```
- `EffectApi` (ISP), given to handlers:
  - `damage`, `heal`, `addShield`, `applyStatus`, `dispel`
  - `startForcedMotion`, `spawnProjectile`, `spawnArea`, `summon`
  - `select`, `stat`, `enqueue`, `rng`

  Handlers never touch the `World` directly.

## Worked examples

**1. Point-and-click stun (Runeguard Q, "Shield Slam"), using the owner's formula:**
```ts
{ id: 'runeguard.shield-slam', slot: 'Q',
  targeting: { kind: 'unit', filter: { team: 'enemy' } }, range: { base: 2.2 },
  cost: { base: 40, perLevel: 2 }, cooldown: { base: 10, perLevel: -0.15, min: 6 }, castTime: 0.15,
  effects: [
    { type: 'damage', damageType: 'physical', amount: { perLevel: 5, ratios: { attackDamage: 1 } } },   // 5 × level + AD
    { type: 'applyStatus', status: 'status.stun', duration: { base: 0.9, perLevel: 0.02, max: 1.6 } },
  ] }
```

**2. Piercing skillshot that leaves a slowing field (Voltshot Q, "Piercing Bolt"):**
```ts
{ id: 'voltshot.piercing-bolt', slot: 'Q',
  targeting: { kind: 'direction' }, range: { base: 10 }, cost: { base: 35, perLevel: 1.5 }, cooldown: { base: 8, perLevel: -0.1, min: 4 },
  effects: [{ type: 'spawnProjectile', speed: 18, radius: 0.4, range: { base: 10 }, pierce: 3, visual: 'vfx.arc-bolt',
    onHit: [
      { type: 'damage', damageType: 'physical', amount: { base: 20, perLevel: 6, ratios: { attackDamage: 0.8 } } },
      { type: 'spawnArea', shape: { kind: 'circle', radius: 1.8 }, duration: 2.5, interval: 0.5,
        filter: { team: 'enemy' }, visual: 'vfx.static-field',
        effects: [{ type: 'select', selector: { kind: 'areaContents', filter: { team: 'enemy' } },
                    effects: [{ type: 'applyStatus', status: 'status.slow-30', duration: { base: 0.6 } }] }] },
    ] }] }
```

**3. Ultimate gated by team level (Voltshot R, "Storm Barrage"):** `unlockLevel: 5`, a channel of 2 s with `tickEffects` (a `select` cone → damage) every 0.25 s.

## Extension points
- **New mechanic:** add a union member to `EffectDef` plus a handler. TypeScript forces the registry entry.
- **New selector shape:** extend `TargetSelector` plus a `selectTargets` branch.
- **`script`:** register `scripts[scriptId] = (ctx, api, params) => void`. Use it only for one-offs, and leave a TODO proposing a generic effect if it recurs.

## Tests
- `validateCastTarget` table (each rejection reason, including `locked`), shared by the client indicator tests.
- `evaluateScalar` table: base / perLevel / ratios / clamps. The owner's example gives `5 × level + AD` at levels 1, 10 and 40.
- Each effect handler has a focused test. Composite nesting (`spawnProjectile → spawnArea → select → applyStatus`) has a scenario.
- Depth guard: a self-retriggering effect stops at depth 4 without throwing.
- Haste reduces the cooldown by the formula, never below the Scalar `min`. A silence interrupts a cast, and the cooldown is still consumed (*draft*).
- Per-hero generated smoke test: every ability can be cast on a dummy at team levels 1, 5, 20 and 40 without errors or non-finite numbers.

## Open questions
- Does the cooldown start at cast start or cast completion, and is an interrupt refunded? (*draft: start, no refund*)
- Should abilities have charges (multiple uses per cooldown)? Not in v1 unless a hero needs it.
