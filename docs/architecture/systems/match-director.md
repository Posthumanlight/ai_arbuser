# Match director: rounds, chunked waves, team fights and score

> **Phase:** `director` (`MatchDirectorSystem`, whose wave handler runs the chunk spawner; `TeamFightSystem` in M10), `score` (`ScoreSystem`) · **Location:** `shared/src/sim/match/`
> **Rules:** [design/match-flow.md](../../design/match-flow.md), [design/duels.md](../../design/duels.md), [design/enemies.md](../../design/enemies.md#waves-in-chunks) · **Decision:** [ADR 0013](../../adr/0013-four-teams-team-score-race.md)

> **Status (M6):** built:
> - teams `team1`…`team4`, MATCH_MAP (4 arenas + `pvp`), team entities (`TeamProgress`, `TeamWave`, `TeamScore`)
> - `MatchState` and `MatchService` (phase handlers prep / wave / pvp-stub / end, `startMatch(rosters)` (rosters of `{ player, heroId? }`; no `heroId` = the default hero, an id that is not a selectable hero throws), `skipPhase`, match shop rules)
> - the chunk spawner inside the wave handler (`chunkSpawner.ts`; the cap counts alive + still to spawn; only `WaveMember` creeps count, so debug spawns never do)
> - scaling at spawn (`scaling.ts`, modifiers with source `scaling`)
> - wave outcomes: a same-tick last-creep-and-last-hero death is a **wipe**
> - round-clear rewards (`RewardService.roundClear`)
> - `ScoreSystem` (reads `ctx.eventLog`), `rankTeams`, `TeamScore.place`, `matchEnded`
> - a sandbox mode (free play, 5 s respawn) for development and tests
>
> **Status (M7):** hero select is built: each lobby slot carries a hero pick (`LOBBY_MSG.hero`, validated against `registry.heroes()`; the default hero when nobody picks), and `startMatch(rosters)` spawns the picked heroes. The sandbox honours `?hero=`.
>
> Not built yet:
> - **M10:** the PvP phase (fights, pairing). M9 is the match map (hub, 4 team arenas, 2 PvP arenas), see [m9-map.md](../../milestones/m9-map.md)
> - **Later:** reconnect tokens (a leaver's hero stays and holds position)

## Purpose
Orchestrate the match from the first Prep to the final ranking inside the simulation, for **4 teams of 3** that each play their own arena. The **room** handles Waiting and HeroSelect (connections, team slots, picks), then creates the sim with the chosen heroes and teams ([networking](../networking.md#rooms)). This split keeps the sim free of connection logic (SRP).

## Teams and arenas
- `TeamId` becomes `'team1' | 'team2' | 'team3' | 'team4' | 'enemies'`. Heroes of different teams are enemies of each other (`canInteract` with filter `enemy` = a different team), which is exactly what PvP needs.
- **Zones:**
  - `arena1`…`arena4`: one per team, the same layout instanced from one map template with an offset
  - `pvp`: the team-fight arena

  `canInteract`, collision, selectors, flow fields and the gold share radius already require the same zone, so arenas are isolated without arena-specific checks (DRY/OCP).
- **One team entity per team** holds that team's state; the match singleton holds the global phase.

## State

| Entity | Component | Data | Synced |
|---|---|---|---|
| Match singleton | `MatchState` | `phase: MatchPhase`, `round`, `phaseEndsAt`, `readyVotes`, `phaseLog` (durations for pacing) | `phase`, `round`, `phaseEndsAt` |
| Match singleton | `FightState` | `pairs: [TeamId, TeamId][]` (this phase), `current?: { a, b, endsAt, snapshot }`, `history` (past pairings, to avoid rematches) | `current.a`, `current.b`, `endsAt` |
| Team entity (×4) | `TeamProgress` | `xp`, `level`, `xpToNext` ([progression](progression.md)) | yes |
| Team entity (×4) | `TeamWave` | `chunks: ChunkCursor[]`, `nextChunkAt`, `alive`, `lastChunkSize`, `outcome: 'fighting' \| 'cleared' \| 'wiped' \| 'timedOut'`, `clearedAt?` | `alive`, `outcome` (HUD standings) |
| Team entity (×4) | `TeamScore` | `total`, per-source totals | yes |
| Hero | `Score` | this player's contribution per source (MVP breakdown) | yes |

```ts
type MatchPhase = 'prep' | 'wave' | 'pvp' | 'end';
```

## State machine (State pattern, data-driven)

```ts
interface PhaseHandler {
  enter(m: MatchCtx): void;
  tick(m: MatchCtx): MatchPhase | null;   // return next phase to transition
  exit(m: MatchCtx): void;
}
const phases: { [P in MatchPhase]: PhaseHandler } = { prep, wave, pvp, end };
```
`MatchDirectorSystem` calls `phases[current].tick()`. On a transition it calls `exit` → `enter` and emits `matchPhaseChanged`. Each handler lives in its own file (SRP). Phases are **global**: all teams are in the same phase; inside `wave`, each team's `TeamWave` advances on its own.

| Phase | enter | tick → transition | exit |
|---|---|---|---|
| `prep` | Revive every `Dead` hero in its team arena (full HP, `unitRespawned`), open the shop, `phaseEndsAt = now + prep` | Timer or all ready → `wave` | Close the shop |
| `wave` | For each team: load `rounds[round]` into its `TeamWave` (chunk counts scaled by that team's heroes at wave start), `phaseEndsAt = now + waveTimer` | Per team, see [team wave outcome](#team-wave-outcome). **All teams done** (cleared, wiped or timed out) → final round → `end`; `round.pvpAfter` → `pvp`; else `round++` → `prep` | Remove leftover creeps |
| `pvp` | Build this phase's pairs (seeded, avoid last opponents), open the shop for spectating teams, start the first fight | See [team-fight orchestration](#team-fight-orchestration). No fights left → `round++` → `prep` | Restore all fighters, close the shop |
| `end` | Rank teams by `TeamScore.total` (ties: higher team level, then earlier last clear), emit `matchEnded { placings }`, freeze the AI | Terminal (the room closes after the clients have seen the ranking) | — |

## Rounds data (`data/rounds.ts`)

```ts
interface ChunkDef {
  groups: { creep: CreepId; count: number; at: SpawnPointId; interval: number }[];  // a mixed group
  delay: number;            // s after the previous chunk started, at most (the release timer)
}
interface RoundDef {
  kind: 'wave' | 'boss';
  chunks: ChunkDef[];       // ordered; every team gets the same list
  boss?: { id: BossId; at: SpawnPointId };   // spawns with the first chunk
  pvpAfter?: boolean;
  final?: boolean;
}
// data/waves.ts (draft): CHUNK_RULES = { releaseWhenAliveFrac: 0.25, maxAlivePerArena: 40 }, WAVE_TIMER = { wave: 90, boss: 150 }
```
- 12 rounds (*draft*): bosses at 4, 8 and 12 (final); `pvpAfter` on 3, 6 and 9. Pacing target ~20 min ([design](../../design/match-flow.md#round-table-draft)).
- **Chunk release, per team** (`chunkSpawner.ts`, run by the wave handler before the outcome check). The next chunk is released when either:
  - `tick ≥ nextChunkAt`, or
  - `alive ≤ releaseWhenAliveFrac × lastChunkSize`

  It is held while `alive ≥ maxAlivePerArena`. A released chunk spawns its groups over their `interval`s through the **one** `spawnUnit(def, at, team, zone)` factory that heroes, creeps, bosses and summons all use (DRY), in that team's arena zone.
- **Spawn count** per chunk is scaled by the team's heroes at wave start, and **stats** by modifiers with source `scaling` applied at spawn (`sim/match/scaling.ts`, data in `scaling.ts`), by round and team size.
- `TeamWave.alive` is counted each wave tick from the team's active `WaveMember` creeps (debug spawns carry no `WaveMember` and never count). Early release and the cap count alive + still-to-spawn creeps of the whole wave (a living boss included).
- `phaseLog` records the actual duration of each phase, and each team's clear time. Both are reported at match end for pacing tuning.

## Team wave outcome
Checked per team in `wave.tick`:
- **Cleared:** every chunk released and `alive == 0`.
  - `RewardService` pays the round clear: gold and XP to every hero of the team, and score of 30 + 1 per 2 s left on the timer.
  - `clearedAt` is recorded, and `teamWaveCleared` is emitted.
- **Wiped:** every hero of the team has `Dead` (disconnected heroes under AFK AI count as alive unless they died).
  - The team's remaining creeps are despawned. There is no round-clear reward.
  - `teamWaveFailed { reason: 'wipe' }` is emitted.
  - The team's heroes stay dead until Prep.
- **Timed out:** the global wave timer ends while the team is still fighting. It is handled like a wipe with reason `'timeout'`, except that living heroes stay alive.
- There is no elimination ([ADR 0013](../../adr/0013-four-teams-team-score-race.md)): every team starts the next round.

## Team-fight orchestration
1. **Pairing** (pvp enter): `pairTeams(teamIds, history, rng)` is a pure function.
   - It returns a random pairing that avoids last phase's opponents when possible.
   - With 3 teams, it returns one pair plus a **bye** rotated so no team sits out twice. With 1 team, nothing.
   - Teams with no connected player still get paired, and forfeit at fight start.
2. **Start a fight:**
   - Store `snapshot` (position, zone) for each hero of both teams.
   - Teleport the heroes to their side's spawn points in zone `pvp`.
   - Revive dead ones, full HP, reset cooldowns, remove non-permanent statuses.
   - Apply `status.duel-lock` (root + silence + disarm, 3 s). Emit `teamFightStarted { a, b }`.
3. **Isolation is free:** everything requires the same zone, so the spectating teams (in their arenas) and the PvP arena never interact.
4. **End:** when every hero of one team is dead, or at the timer (45 s).
   - On timeout, compare each team's total HP fraction (a difference under 5% is a draw).
   - Death in a fight does **not** add `Dead`: `DeathSystem` checks the `InFight` marker and the director handles it.
   - `RewardService` grants gold to every hero of each team, and score to each team. Emit `teamFightEnded { winner?, loser?, draw }`.
5. **Cleanup:**
   - Despawn summons, areas and projectiles in zone `pvp`.
   - Restore the snapshots and full heal.
   - Start the next fight, or leave the phase.
6. **Forfeit:** a team with no hero present at fight start forfeits; the opponent counts as the winner with no fight.

## Score
`ScoreSystem` (phase `score`) is a **pure event consumer** (Observer). It reads this tick's events and adds to the hero's `Score` and its team's `TeamScore`, using the weights in `data/score.ts` ([design table](../../design/match-flow.md#score)):

| Event | Credited to |
|---|---|
| `damageDealt` (enemy creep or boss target) | the hero and its team (`damage`) |
| `healed` / `shieldAbsorbed` on an ally | the hero and its team (`healing`) |
| `unitDied` (enemy creep) | the killer and its team (`kills`) |
| boss `unitDied` | the team (`bossPoints`) |
| `teamWaveCleared` | the team (`roundClear` + time-left bonus; + no-death bonus) |
| `teamFightEnded` | both teams (`pvpPoints`) |

Damage between heroes in PvP scores nothing; only the fight result does. A new score source means a new weight plus a branch here. Gameplay systems never call into score.

## Events
Emits:
- `matchPhaseChanged`, `matchEnded { placings }`
- `teamWaveCleared`, `teamWaveFailed`
- `teamFightStarted`, `teamFightEnded`
- `unitSpawned` (via `spawnUnit`), `unitRespawned` (Prep revive)

Consumes `unitDied`, `damageDealt`, `healed`, `shieldAbsorbed`.

## Tests
- **Full scripted match:** 4 bot teams on a short test round table (3 rounds, PvP after round 1, a boss at round 3) → `end` with placings, and every phase transition in order.
- **Chunks:**
  - the next chunk is released on its timer, or early once ≤ 25% of the previous chunk is alive
  - a chunk is held at the alive cap
  - two teams with different speeds get their chunks independently
- **Wave outcomes:**
  - a wipe fails only that team's wave: its creeps are removed, it gets no clear reward, and the other teams keep fighting
  - the timer fails every unfinished team
  - an early clear earns the time-left bonus
- Dead heroes stay dead through the wave and are revived on Prep enter. They are also revived for a PvP fight.
- **Arena isolation:** a creep in `arena1` never targets or collides with a hero in `arena2`. A fighter's area in `pvp` doesn't reach spectators.
- **Team fights:**
  - the timeout tie-break uses the total HP fraction, with the draw threshold
  - a team with nobody present forfeits
  - spectating teams can shop; fighters can't
- **`pairTeams`:** deterministic per seed; no rematch of the previous phase when another pairing exists; with 3 teams, no team gets two byes in 3 phases.
- Team score sums match the event totals, and each team's total equals its heroes' contributions plus its team bonuses.

## Open questions
- Should a disconnected hero's death count toward its team's wipe? (*draft: yes; AFK AI keeps it fighting*)
- Should a short "round intro" phase be added for boss rounds (cinematic camera)? (*draft: banner only*)
- Should a team that clears early be offered something to do while it waits? (*draft: no*)
