# Tick pipeline

> The simulation runs at a fixed **20 Hz** (`dt = 0.05 s`). One call to `simulation.step(intents)` advances exactly one tick.
> Location: `packages/shared/src/sim/`.

## Phases
Systems are registered with a `phase`. The pipeline runs phases in this **fixed order**; within a phase, systems run in registration order. `world.flush()` runs after every phase.

```mermaid
flowchart LR
  i[1 intents] --> a[2 ai] --> c[3 casting] --> m[4 movement] --> cb[5 combat] --> st[6 status] --> e[7 effects] --> s[8 stats] --> d[9 death] --> dir[10 director] --> sc[11 score]
```

| # | Phase | Systems | Responsibility |
|---|---|---|---|
| 1 | `intents` | `IntentIngestSystem` | Validates queued player intents with game rules (hero alive, owns the unit, …) and writes the `Intent` component |
| 2 | `ai` | `CreepBrainSystem`, `BossBrainSystem`, `AfkBrainSystem` | Writes the `Intent` component for AI-controlled units ([enemy-ai](systems/enemy-ai.md)) |
| 3 | `casting` | `ShopSystem`, `CastSystem` | Runs buy/sell (between rounds only); starts, advances, completes or interrupts casts and channels. On completion, **enqueues** effects ([abilities](systems/abilities.md)) |
| 4 | `movement` | `OccupancySystem`, `FlowFieldSystem`, `EngagementSlotSystem`, `PathSystem`, `ForcedMotionSystem`, `SteeringSystem`, `IntegrateSystem`, `CollisionSystem`, `SpatialIndexSystem` | Occupancy-aware A* (heroes) and flow fields (creeps), engagement slots, local avoidance, MOBA-style move resolution (slide or stay, never push), spatial index rebuild ([movement](systems/movement.md)) |
| 5 | `combat` | `AutoAttackSystem`, `ProjectileSystem`, `AreaSystem` | Attack timers, projectile travel and hits, area ticks. **Enqueues** effects ([combat](systems/combat.md)) |
| 6 | `status` | `StatusTickSystem`, `CcFlagsSystem` | Durations, periodic effects (**enqueue**), expiry and `onExpire`, dynamic modifiers; then status tags → `CcFlags` ([status-effects](systems/status-effects.md)) |
| 7 | `effects` | `EffectResolveSystem` | Drains the effect queue: runs handlers, fires triggers (which may enqueue more), with a depth guard ([triggers](systems/triggers.md)) |
| 8 | `stats` | `StatRecomputeSystem`, `RegenSystem` (the CC part of `CcFlagsSystem` is *planned*; M7 runs it in `status`) | Recomputes dirty stats, derives `canMove/canAttack/canCast`, and applies regeneration ([stats-modifiers](systems/stats-modifiers.md)) |
| 9 | `death` | `DeathSystem`, `RewardSystem`, `LifetimeSystem` | HP ≤ 0 → `unitDied` (heroes stay `Dead` until Prep), team XP + gold bounty, expired summons and areas ([progression](systems/progression.md)) |
| 10 | `director` | `MatchDirectorSystem` (its wave handler runs the chunk spawner), `TeamFightSystem` (M10) | Global match phases (Prep revives; per-team wave outcome: cleared, wiped or timed out), chunked spawning per team arena, team-fight orchestration ([match-director](systems/match-director.md)) |
| 11 | `score` | `ScoreSystem` | Turns this tick's events into score ([match-director](systems/match-director.md#score)) |

**As built (M6):** intents → `IntentIngestSystem` (buy/sell go to the shop queue, even for a dead hero); ai → `ChaserBrainSystem`; casting → `ShopSystem` (always open in M5: `ShopRules`), `CastSystem` (fires `onCast`); movement → spatial index, occupancy, flow field, engagement slots, path, steering, integrate, spatial index; combat → `AutoAttackSystem`, `ProjectileSystem`; status → `StatusTickSystem` (pulses, expiry); effects → `EffectResolveSystem` (DamageService fires damage triggers; their effects resolve in the same drain); stats → `StatRecomputeSystem`, `RegenSystem`; death → `DeathSystem` (`onKill`, bounty XP + gold through `RewardService`, timed statuses cleared on hero death); director → `RespawnSystem` (sandbox only), `MatchDirectorSystem` (match phases; the wave handler runs the chunk spawner and decides each team's outcome); score → `ScoreSystem` (reads this tick's events). Areas and the PvP phase are *planned*. **M7:** status → `StatusTickSystem` (pulses, expiry, dynamic modifiers via `refreshDynamic`), then `CcFlagsSystem` (tags and forced motion → `CcFlags`; a unit whose phasing ended moves to the nearest free spot). movement → `ForcedMotionSystem` runs after `PathSystem` and before `SteeringSystem`. It steps each dash with the shared `stepDash` (pillars and edges stop it) and enqueues `onPass` for the units it passes, which resolve in this tick's `effects`. A dash that ends inside units places its unit past them along the dash (`findFreeSpot` with the dash direction). Steering, path planning and auto-attack swings skip a dashing unit. A dash effect resolved in `effects` takes its first step two ticks later (`DASH_LEAD_TICKS`), once the `status` fold has made it phasing. `DeathSystem` ends a dying hero's dash.

**Why this order:**
- Decisions (1–2) come before actions (3–5).
- Every action *enqueues* effects, and those resolve together in one place (7), so the order of mutations is centralised.
- Stats and crowd-control flags (8) are recomputed after effects, so they apply consistently from the next tick.
- Death (9) is evaluated once, after all damage.
- Director and score (10–11) observe the settled state.

A status applied in tick *N* affects actions from tick *N+1* (50 ms latency). That's acceptable.

## Intents
One command format for every controller: players, AI, AFK bots, load-test bots and replays (DRY).

```ts
type Intent =
  | { type: 'moveTo'; x: number; y: number }
  | { type: 'moveDir'; dx: number; dy: number }          // joystick; (0,0) = stop
  | { type: 'stop' }
  | { type: 'attack'; target: EntityId }
  | { type: 'attackMove'; x: number; y: number }
  | { type: 'cast'; slot: AbilitySlot; target?: EntityId; x?: number; y?: number }
  | { type: 'useItem'; slot: number; target?: EntityId; x?: number; y?: number }
  | { type: 'buyItem'; itemId: ItemId }
  | { type: 'sellItem'; slot: number }
  | { type: 'ready' };                                    // skip Prep timer vote
```

- The network layer wraps intents as `{ seq, unit, intent }`. `seq` is echoed to the owner for reconciliation ([networking](networking.md#prediction-and-reconciliation)).
- Validation has two layers:
  1. **Shape**: the Valibot schema at the room boundary.
  2. **Rules**: `IntentIngestSystem`, using shared validators such as `validateCastTarget`.

  Invalid intents are dropped and produce an `intentRejected` event for the owner (UI feedback).
- There is no "level up ability" intent: abilities scale with the team level automatically ([ADR 0008](../adr/0008-team-xp-level-scaled-abilities.md)).
- **Instant intents** (`buyItem`, `sellItem`, `ready`) are applied immediately by their systems. **Persistent intents** (`moveTo`, `attack`, …) stay in `Intent.current` until they are replaced or completed.

## Events
Each tick has a typed **event queue**, cleared at the start of `step`. It is returned in `StepResult` so the server can forward cosmetic events to clients.

```ts
type SimEvent =
  | { type: 'unitSpawned'; unit: EntityId }
  | { type: 'unitDied'; unit: EntityId; killer?: EntityId }
  | { type: 'unitRespawned'; unit: EntityId }
  | { type: 'castStarted'; unit: EntityId; ability: AbilityId; endsAtTick: number; telegraph?: TelegraphShape }
  | { type: 'castCompleted'; unit: EntityId; ability: AbilityId }
  | { type: 'castInterrupted'; unit: EntityId; ability: AbilityId }
  | { type: 'attackStarted'; unit: EntityId; target: EntityId }
  | { type: 'damageDealt'; source?: EntityId; target: EntityId; amount: number; damageType: DamageType; crit: boolean }
  | { type: 'healed'; source?: EntityId; target: EntityId; amount: number }
  | { type: 'shieldAbsorbed'; target: EntityId; amount: number }
  | { type: 'statusApplied' | 'statusRemoved'; target: EntityId; status: StatusId }
  | { type: 'teamLevelUp'; level: number }
  | { type: 'goldGained'; player: PlayerId; amount: number; reason: GoldReason }
  | { type: 'itemBought' | 'itemSold'; player: PlayerId; item: ItemId }
  | { type: 'intentRejected'; player: PlayerId; reason: RejectReason }
  | { type: 'matchPhaseChanged'; phase: MatchPhase; round: number }
  | { type: 'teamWaveCleared'; team: TeamId; round: number; timeLeft: number }
  | { type: 'teamWaveFailed'; team: TeamId; round: number; reason: 'wipe' | 'timeout' }
  | { type: 'teamFightStarted'; a: TeamId; b: TeamId }
  | { type: 'teamFightEnded'; winner?: TeamId; loser?: TeamId; draw: boolean }
  | { type: 'bossPhaseChanged'; boss: EntityId; phase: number }
  | { type: 'matchEnded'; placings: TeamId[] };   // 1st → 4th by team score
```

**Rules:**
- Events are for **observers**: score, rewards, the director's wave counter and client VFX/UI. **Gameplay chains don't use events.** They use **triggers**, which resolve synchronously inside the `effects` phase ([triggers](systems/triggers.md)).
- A system may only consume events from **earlier phases of the same tick**.
- Events are facts in the past tense. Adding an event type means adding a union member; consumers handle the cases they care about.

## Adding a system (checklist)
1. Pick the phase by asking "does it decide, act, resolve, derive, or observe?"
2. Define the components it owns in the same folder, with a `sync` spec if clients need them.
3. Create it with a factory that takes explicit dependencies. Don't reach for globals.
4. Keep the per-tick loop allocation-free ([principles](principles.md#3-hot-path-rules-per-tick-and-per-frame-code)).
5. Add a headless scenario test ([testing](testing.md)).
6. Register it in `createSimulation()` and update the phase table above.
