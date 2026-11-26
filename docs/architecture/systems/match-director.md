# Match director: rounds, waves, duels and score

> **Phase:** `director` (`MatchDirectorSystem`, `SpawnerSystem`, `DuelSystem`), `score` (`ScoreSystem`) · **Location:** `shared/src/sim/match/`
> **Rules:** [design/match-flow.md](../../design/match-flow.md), [design/duels.md](../../design/duels.md) · **Decision:** [ADR 0004](../../adr/0004-coop-score-race.md)

## Purpose
Orchestrate the match from the first Prep to Victory/Defeat inside the simulation. The **room** handles Waiting and HeroSelect (connections, picks), then creates the sim with the chosen heroes ([networking](../networking.md#rooms)). This split keeps the sim free of connection logic (SRP).

## State (singleton entity `Match`)

| Component | Data | Synced (`MatchInfo`) |
|---|---|---|
| `MatchState` | `phase: MatchPhase`, `round`, `phaseEndsAt`, `readyVotes: Set<PlayerId>`, `phaseLog` (durations for pacing) | `phase`, `round`, `phaseEndsAt` |
| `TeamProgress` | `xp`, `level` ([progression](progression.md)) | yes |
| `WaveState` | `pendingSpawns: SpawnCursor[]`, `alive: number`, `bossId?` | `alive` (HUD "N left") |
| `DuelState` | `schedule: Pairing[][]`, `current?: { a, b, endsAt, snapshot }`, `queue` | `current.a`, `current.b`, `endsAt` |
| `Score` (per hero) | `damage, healing, kills, bossPoints, duelPoints, bonus, total` | yes |

```ts
type MatchPhase = 'prep' | 'wave' | 'duel' | 'victory' | 'defeat';
```

## State machine (State pattern, data-driven)

```ts
interface PhaseHandler {
  enter(m: MatchCtx): void;
  tick(m: MatchCtx): MatchPhase | null;   // return next phase to transition
  exit(m: MatchCtx): void;
}
const phases: { [P in MatchPhase]: PhaseHandler } = { prep, wave, duel, victory, defeat };
```
`MatchDirectorSystem` calls `phases[current].tick()`. On a transition it calls `exit` → `enter` and emits `matchPhaseChanged`. Each handler lives in its own file (SRP). A future "lives/retry" rule would be one new phase handler plus a changed transition in `wave`; nothing else changes.

| Phase | enter | tick → transition | exit |
|---|---|---|---|
| `prep` | Revive all `Dead` heroes (full HP and mana, team spawn, `unitRespawned`), open the shop, `phaseEndsAt = now + prep` | Timer or all ready → `wave` | Close the shop |
| `wave` | Load `rounds[round]` into `WaveState`; boss rounds spawn the boss | Spawner drains cursors. **All heroes dead → `defeat`.** `alive == 0 && no pending` → reward round clear, then: final round → `victory`; `round.duelAfter` → `duel`; else `round++` → `prep` | — |
| `duel` | Build this phase's pairings, open the shop for non-duelists, start the first duel | See [duel orchestration](#duel-orchestration). Queue empty → `round++` → `prep` | Restore all duelists, close the shop |
| `victory` / `defeat` | Emit `matchEnded` and freeze the AI | Terminal (the room closes after the clients have seen the scoreboard) | — |

## Rounds data (`data/rounds.ts`)

```ts
interface RoundDef {
  kind: 'wave' | 'boss';
  spawns: { creep: CreepId; count: number; at: SpawnPointId; delay: number; interval: number }[];
  boss?: { id: BossId; at: SpawnPointId };
  duelAfter?: boolean;
  final?: boolean;
}
```
- 12 rounds (*draft*): bosses at 4, 8 and 12 (final); `duelAfter` on 3, 6 and 9. Pacing target ~20 min ([design](../../design/match-flow.md#round-table-draft)).
- `SpawnerSystem` advances the cursors: when `tick ≥ cursor.nextAt`, it spawns via the **one** `spawnUnit(def, at, team, zone)` factory that heroes, creeps, bosses and summons all use (DRY).
- **Spawn count** is scaled by player count (`scaling.ts`). **Stats** are scaled by the `status.enemy-scaling` status ([enemy-ai](enemy-ai.md#difficulty-scaling)).
- `WaveState.alive` is maintained from `unitSpawned` and `unitDied` events for enemies.
- `phaseLog` records the actual duration of each phase. It is reported at match end for pacing tuning.

## Wipe = game over
- **Wipe check** in `wave.tick`: every hero entity has `Dead`, counting disconnected heroes. A disconnected hero under AFK AI is alive unless it died.
- A wipe moves straight to `defeat`. There are no lives (*for now*, [ADR 0004](../../adr/0004-coop-score-race.md)).

## Duel orchestration
1. **Schedule** (match start): `buildDuelSchedule(playerIds, phasesCount, rng)` is a pure function. Round-robin with a rotating bye: each phase yields 2 pairings for 5 players, run **one after the other**. It is recomputed for the remaining phases if the player count changes.
2. **Start a duel:**
   - Store `snapshot` (position, zone) for both heroes.
   - Teleport them to the duel spawn points and set `Zone = 'duel'`.
   - Full HP and mana, reset cooldowns, remove non-permanent statuses.
   - Apply `status.duel-lock` (root + silence + disarm, 3 s).
   - Emit `duelStarted`.
3. **Isolation is free:** `canInteract` requires the same zone, so selectors, auto-attack, collision and the gold radius ignore cross-zone units. Spectators stay in `'arena'`. No duel-specific checks are scattered through systems (DRY/OCP).
4. **End:** the first `unitDied` of a duelist, or the timer (40 s). On timeout, compare HP% (< 5% difference = draw).
   - Death in a duel does **not** add `Dead`. `DeathSystem` checks the `InDuel` marker and the director handles it.
   - `RewardService` grants gold only. Emit `duelEnded`.
5. **Cleanup:**
   - Despawn summons, areas and projectiles in zone `'duel'`.
   - Restore the snapshot position, set zone `'arena'`, full heal.
   - Start the next duel, or leave the phase.
6. **Absent player** at duel start (disconnected): forfeit. The opponent counts as a winner with no fight.

## Score
`ScoreSystem` (phase `score`) is a **pure event consumer** (Observer). It reads this tick's events and adds to `Score` using the weights in `data/score.ts` ([design table](../../design/match-flow.md#score)):

| Event | Score |
|---|---|
| `damageDealt` (enemy target) | `damage` |
| `healed` / `shieldAbsorbed` on an ally | `healing` |
| `unitDied` (enemy, hero in share radius) | `kills` |
| boss `unitDied` | `bossPoints` from the boss `DamageLog` share + participation |
| `duelEnded` | `duelPoints` |
| round clear without dying | `bonus` |

A new score source means a new weight plus a branch here. Gameplay systems never call into score.

## Events
Emits `matchPhaseChanged`, `duelStarted`, `duelEnded`, `matchEnded`, `unitSpawned` (via `spawnUnit`), `unitRespawned` (Prep revive). Consumes `unitDied`, `damageDealt`, `healed`, `shieldAbsorbed`.

## Tests
- A full scripted match on a short test round table (3 rounds, a duel after round 1, a boss at round 3) with bots → `victory`, and every phase transition in order.
- Wipe during a wave → `defeat` immediately. A wipe is impossible during a duel phase.
- Dead heroes stay dead through the wave and are revived on Prep enter.
- Duel isolation: an arena creep can't target or collide with duelists, and a duelist's area doesn't hit spectators.
- Duel timeout tie-break, draw threshold, forfeit on disconnect. Non-duelists can shop during the duel phase, but duelists can't.
- `buildDuelSchedule` fairness: across 3 phases with 5 players, no player gets more than one bye, and there are no rematches.
- Score sums match the event totals.

## Open questions
- Should a disconnected hero's death count toward the wipe? (*draft: yes; AFK AI keeps it fighting*)
- Should a short "round intro" phase be added for boss rounds (cinematic camera)? (*draft: banner only*)
