# Principles: DRY, SOLID and the hot path

> These rules are binding for all code. When two rules conflict, the hot-path rules win inside per-tick loops, and SOLID wins at module boundaries.

## 1. Single sources of truth (DRY)

Every concept below has **exactly one** implementation. If you find yourself writing a second one, extend the first.

| Concept | Single source | Used by |
|---|---|---|
| Game content and balance numbers | `shared/src/data` via the `DataRegistry` | Sim, client tooltips, tests |
| Stat calculation | `computeStat()` in [stats-modifiers](systems/stats-modifiers.md) | Heroes, creeps, bosses, scaling, items, statuses |
| HP changes | `DamageService` / `HealService` ([combat](systems/combat.md)) | Attacks, abilities, items, statuses, periodic effects |
| Gameplay actions | Effect handlers ([abilities](systems/abilities.md)) | Abilities, items, statuses, triggers, boss phases |
| Targeting and range validation | `validateCastTarget()` / `selectTargets()` | Server validation, client aim indicator, mobile aim assist, AI |
| Commands | `Intent` union ([tick-pipeline](tick-pipeline.md#intents)) | Player input, AI brains, AFK bots, load-test bots, replays |
| Network shape | Component `sync` specs ([networking](networking.md)) | Server Schema, client mirror |
| Message validation | Valibot schemas in `shared/src/net` | Server validation; client typing |
| Time conversion | `secondsToTicks()` applied once at registry load | Every duration in data |
| Spatial queries | `SpatialIndex` ([movement](systems/movement.md)) | Selectors, AI perception, separation, rewards share radius |
| Unit interaction rules (team, zone, targetable) | `canInteract(a, b, filter)` | Selectors, auto-attack, AI, team-arena and PvP isolation |

DRY is about **knowledge**, not text. Two systems that happen to look alike but change for different reasons are not duplicates; don't merge them.

## 2. SOLID, mapped to this codebase

**S: Single Responsibility.**
- A component is data only, with no methods.
- A system does one job (`AutoAttackSystem` does not apply damage; it enqueues an effect).
- A service owns one kind of mutation (only `DamageService` writes `Health.hp` downwards).
- Files stay small. If a file needs "and" in its description, split it.

**O: Open/Closed.**
- New **content** means new data, with no code change.
- New **mechanics** mean registering a new handler: an effect type, trigger type, behavior tree node, view factory or clip mapping.
- Core systems dispatch through **registries keyed by a discriminated union**, typed so a missing handler is a compile error:
  ```ts
  type EffectHandlers = { [K in EffectDef['type']]: EffectHandler<Extract<EffectDef, { type: K }>> };
  ```
- Forbidden: a growing `switch (ability.id)` or `if (hero === 'runeguard')` in a system.

**L: Liskov Substitution.**
- Interfaces at boundaries must be fully swappable:
  - `Rng` (seeded / fixed for tests)
  - `InputSource` (touch / keyboard-mouse / replay / bot)
  - `Transport` (Colyseus / in-memory for tests)
  - `AssetSource` (procedural / GLB)
- An implementation may not throw "not supported" for part of its interface.

**I: Interface Segregation.**
- Systems and handlers receive **narrow views**, not the whole world:
  - An effect handler gets an `EffectApi` (`damage`, `heal`, `applyStatus`, `spawn`, `stat`).
  - The client HUD reads a read-only store, never the Three.js scene.
- Read-only types (`Readonly<…>`, `ReadonlyStats`) for consumers that must not mutate.

**D: Dependency Inversion.**
- The sim depends on abstractions it defines: `Rng`, `DataRegistry`, `EventSink`, `NavGrid`.
- Apps provide the concretes in a **composition root** ([overview](overview.md#composition-roots)).
- No singletons and no module-level mutable state. Tests construct everything explicitly.

## 3. Hot-path rules (per-tick and per-frame code)
SOLID at module boundaries must not cause garbage-collector stutter on phones.

- **No allocations in per-tick loops:** no `map`/`filter`/spread/closures/temporary `{x,y}` in systems that iterate entities. Use preallocated scratch vectors and reused arrays.
- **Object pools** for projectiles, areas, damage numbers and VFX.
- **Store numbers, not objects:** stats in a `Float64Array` indexed by numeric `StatId`; timers as integer ticks.
- **No polymorphic class hierarchies for units.** Behaviour comes from components plus systems, and dispatch from registries (one lookup per effect, not per entity per frame).
- **No `Math.random()`/`Date.now()` in `shared/src/sim`.** Use `ctx.rng` and `ctx.tick`.
- **Iteration order** must be deterministic: ECS query order, never `for…in` on objects whose keys look like integers (JS sorts them).
- **Client per-frame code** must not touch Preact state. The HUD store updates at ≤10 Hz.

## 4. Guardrails against over-engineering
- **No interface with a single implementation** unless it is a boundary (network, rendering, input, randomness, data).
- **No abstract base classes, no inheritance deeper than one level** (and preferably none).
- **No generic plugin/event frameworks** beyond the registries described here.
- **YAGNI list:** not now, but keep it unblocked:
  - accounts and persistence
  - ranked play
  - lockstep determinism
  - Web Workers for the sim
  - a server-side spectator mode
  - modding
  - localization beyond string keys
- **Prefer a little duplication over the wrong abstraction.** Extract on the third occurrence when the cases genuinely change together.

## 5. Code style quick list
- TS `strict`, ESM, no `any`, `unknown` plus narrowing at boundaries.
- Discriminated unions with `type`/`kind` tags. Exhaustive `switch` with an `assertNever` default where a switch is local and closed.
- Branded ids (`EntityId`, `AbilityId`, …).
- Pure functions for formulas (`computeStat`, `mitigate`, `xpToNext`) that can be unit-tested in isolation.
- Name systems `XxxSystem` and keep one per file. Name handlers after their effect `type`.
