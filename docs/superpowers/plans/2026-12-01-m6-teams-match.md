# M6 Teams, Arenas and the Match Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Up to 12 players pick slots in 4 teams of 3, then play a 12-round match: Prep → chunked Wave, one arena per team, a level per team, a team score ranking, and per-arena network views.

**Architecture:**
- **Teams and zones are data:** a team map instanced from the arena template, and `HERO_TEAMS`.
- **Per-team state** lives on a team entity: progress, wave, score.
- **The match loop** is a phase-handler state machine in the sim (`MatchDirectorSystem`). Waves come from a per-team chunk spawner. Score is a pure event consumer.
- **The server** adds a pure lobby and per-client `StateView`s by zone.
- **The client** adds a Preact lobby and match HUD.

**Tech Stack:** TypeScript 6.0 strict ESM, custom ECS (`packages/shared`), Colyseus 0.18 (`@colyseus/schema` 5 `StateView`), Three.js, Preact 11 + signals, Vitest, Playwright.

**Spec:** [docs/milestones/m6-teams-match.md](../../milestones/m6-teams-match.md)

## Global Constraints
- No `any`. No `Math.random()`/`Date.now()` in `packages/shared/src/sim`. The sim is deterministic per seed.
- Balance numbers live only in `packages/shared/src/data`; logic has no magic numbers.
- `packages/shared` stays pure (ESLint). Never use Colyseus `validate()`: messages are hand-parsed, and invalid ones are dropped and counted.
- Single sources:
  - `spawnUnit` is the only spawner.
  - `RewardService` is the only XP and gold grant.
  - `StatService` is the only stat writer.
  - `DamageService` is the only HP reducer.
  - `DeathSystem` is the only death point.
  - `SyncAdapter` is the only projector to Colyseus state; views only filter.
- Ids:
  - teams `'team1' | 'team2' | 'team3' | 'team4'` and `'enemies'`
  - zones `'arena1'`…`'arena4'` and `'pvp'` in `MATCH_MAP`; `'arena'` in `ARENA_MAP` (sandbox and tests)
- **Draft numbers:**
  - Prep 15 s; wave timer 90 s (boss 150 s); `releaseWhenAliveFrac` 0.25; `maxAlivePerArena` 40; chunk delay ≤ 10 s
  - scaling: HP × (1 + 0.22(r−1)), damage × (1 + 0.12(r−1)); team size n: HP × (0.6 + 0.2n), count × (0.4 + 0.2n)
  - round clear: 150 + 15r gold per hero, 150 + 30r XP to the team
  - score: damage/100, kill 1 (elite 5), boss 100, roundClear 30 + 1 per 2 s left, noDeath 20
- Touch targets ≥ 44 px; safe areas respected.
- No commits; stay on main. Don't kill processes on ports 2567/5173 that I didn't start. Run Vitest from PowerShell.

## Review Focus
1. **A team that is between chunks:** every creep of the current chunk dies before the next chunk's timer. Expected: the next chunk is released early (alive ≤ 25%), and the wave is cleared only after the **last** chunk has spawned and died.
2. **A wipe at the same tick as the last creep's death:** the outcome must be deterministic. Expected: cleared wins only if no hero is `Dead` after the death phase. The rule is "the team's heroes are all dead → wiped", checked after the clear.
3. **A player leaves the lobby or the match:** in the lobby, the slot frees and the host is handed over. In a match, the hero stays and its team stays active. If the last player of a team leaves, the team still plays out with its idle heroes.
4. **A client whose hero changes zone:** during sandbox, debug or M7, a hero moved to another zone. Expected: units of the old zone are removed from that client's view and those of the new zone added, within one tick, with no stale ghosts on the client.
5. **Debug or e2e tools in a real match:** `spawnChasers` into the sender's arena must not count toward another team's wave. `debug:skipPhase` from a wave must resolve every team as timed out, never as cleared.

Each gets a test in its owning task: T5 (1, 2, 5), T7 (3), T8 (4).

---

### Task 1: Teams, zones, the match map and the team rename

**Files:**
- Create: `packages/shared/src/data/teams.ts`, `data/maps/match.ts`, `data/maps/match.test.ts`, `sim/teams/teams.test.ts`
- Modify:
  - `data/maps/types.ts` (`ZoneId = string`)
  - `sim/components/core.ts` (`TeamId`)
  - `data/registry.ts` (zone and team checks)
  - `net/` (`POS_SYNC_RANGE` moves here from `apps/server/src/sync/buildNetSchemas.ts`)
  - every `'heroes'` use: sim, testing, benches, server, client
  - `testing/createTestWorld.ts` (default team `'team1'`, option `team`)
  - `index.ts`

**Interfaces (produces):**
- `HERO_TEAMS: readonly HeroTeamId[]`, `TEAM_SIZE = 3`, `teamArena(t: HeroTeamId): ZoneId` (`'team3'` → `'arena3'`), `isHeroTeam(t: TeamId): t is HeroTeamId`
- `buildMatchMap(template: ArenaMapDef, o = MATCH_LAYOUT): ArenaMapDef` and `MATCH_MAP`, where `MATCH_LAYOUT = { centres: [(-24,-24), (24,-24), (-24,24), (24,24)], pvp: { kind: 'rect', x: -8, y: -8, w: 16, h: 16 } }`
  - arena zone ids `arena1..4` in `HERO_TEAMS` order, with the template's circle shape, spawn points and pillars offset
  - zone `pvp` with 2 sides × 3 spawn points
- `POS_SYNC_RANGE = 64` (shared `net/`)
- Registry: zone ids unique; zones pairwise disjoint (by bounding box); every zone's bounding box within ±`POS_SYNC_RANGE`; when `MATCH_MAP` is used, every hero team's arena exists with ≥ `TEAM_SIZE` spawn points

- [ ] **Step 1: Failing tests:**
  - `match.test.ts`: 4 arenas + pvp, disjoint, inside the range; arena k has the template's pillar count; the nav grid's `zoneAt` returns `arenaK` at each centre
  - `teams.test.ts`: `teamArena`, `isHeroTeam`; `canInteract` treats team1 and team2 heroes as enemies; a scenario on `MATCH_MAP` with a hero in `arena1`, a chaser in `arena2` and a hero in `arena2`, run for 100 ticks: the chaser only ever targets the `arena2` hero, and nothing overlaps or crosses zones
- [ ] **Step 2: Run** `npx vitest run packages/shared/src/data/maps packages/shared/src/sim/teams`. Expected: FAIL.
- [ ] **Step 3: Implement** the new files, then rename `'heroes'` (ripgrep, mechanical). Seekers default to `'team1'`; `RewardService` uses `isHeroTeam`.
- [ ] **Step 4: Run** the gate (`gate.ps1`: tests, lint, typecheck). Expected: all green; the existing suite is unchanged in behaviour.
- [ ] **Step 5: Snapshot** `T1`.

### Task 2: Team progression per team

**Files:**
- Modify:
  - `sim/progression/teamProgress.ts` (`TeamProgress { team: string; xp; level; xpToNext }`, synced with `team: 'str'`)
  - `progressService.ts`
  - `stats/statService.ts` (`LevelSource`)
  - `effects/context.ts`, `items/itemService.ts`, `triggers/triggerIndex.ts`
  - `economy/rewardService.ts`
  - `simulation.ts` (one team entity per `HERO_TEAMS` entry, created first, in order)
  - `apps/server/src/match/debugStats.ts` (the sender's team)
  - the client `bootstrap.ts` (own-team progress)
- Test: `sim/progression/progress.test.ts` (extend)

**Interfaces (produces):**
- `LevelSource { levelOf(e: EntityId): number }`: heroes → their team's level; others → 1
- `ProgressService`:
  - `teamLevel(team: HeroTeamId): number`
  - `grantTeamXp(team: HeroTeamId, amount: number): void` (emits `teamLevelUp { team, level }`, marks only that team's heroes dirty)
  - `teamEntity(team): EntityId`
- `RewardService.grantTeamXp(team, n)`; `onKill` grants to the killer's team.

- [ ] **Step 1: Failing tests:**
  - a kill by a team2 hero raises team2's level only
  - a team1 hero's `maxHp` follows team1's level
  - `teamLevelUp` carries the team
  - `debug:grantLevel` raises the sender's team
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gate. Expected: green.
- [ ] **Step 5: Snapshot** `T2`.

### Task 3: Rounds, waves, scaling, score data + placeholder boss

**Files:**
- Create: `data/rounds.ts`, `data/waves.ts`, `data/scaling.ts`, `data/score.ts`, `data/units/bossPlaceholder.ts`, `data/rounds.test.ts`
- Modify: `data/units/index.ts` (adds the boss), `data/registry.ts` (`rounds()` plus validation)

**Interfaces (produces):**
- `ChunkGroup { creep: string; count: number; spawn: number /* index into the arena's spawn points */; interval: number }`
- `ChunkDef { groups: readonly ChunkGroup[]; delay: number }`
- `RoundDef { kind: 'wave' | 'boss'; chunks: readonly ChunkDef[]; boss?: { unit: string; spawn: number }; pvpAfter?: boolean; final?: boolean }`
- `ROUNDS: readonly RoundDef[]`: 12 rounds of chasers, growing from 2 chunks of 4 to 6 chunks of 8; bosses on 4, 8 and 12 (final), `pvpAfter` on 3, 6 and 9
- `WAVES = { prepSeconds: 15, waveTimer: { wave: 90, boss: 150 }, releaseWhenAliveFrac: 0.25, maxAlivePerArena: 40, roundClear: { gold: 150, goldPerRound: 15, xp: 150, xpPerRound: 30 } }`
- `SCALING = { hpPerRound: 0.22, damagePerRound: 0.12, teamSize: { hpBase: 0.6, hpPer: 0.2, countBase: 0.4, countPer: 0.2 } }`
- `SCORE = { damagePer: 100, kill: 1, eliteKill: 5, boss: 100, roundClear: 30, perSecondsLeft: 2, noDeath: 20 }`
- `BOSS_PLACEHOLDER_UNIT`: kind `'creep'`, radius 0.5, maxHp 2400, attackDamage 45, armor 25, attackSpeed 0.7, moveSpeed 3.2, bounty `{ xp: 200, gold: 150 }`, visual `'placeholder.boss'`, chaser brain
- `registry.rounds()`. Validation:
  - unknown creep or boss unit
  - a spawn index outside `TEAM_SIZE`…the template's spawn points
  - counts, intervals and delays must be > 0
  - exactly 12 rounds with the last one `final`
  - a boss round without a boss

- [ ] **Step 1: Failing tests:**
  - the catalog validates
  - one rejection test per rule
  - pacing: Σ(prep + wave timers) ≤ 21 × 60 s
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gate. Expected: green.
- [ ] **Step 5: Snapshot** `T3`.

### Task 4: Match state, director, match shop rules, Prep revive

**Files:**
- Create: `sim/match/matchState.ts`, `phases/{prep,wave,pvp,end}.ts`, `matchDirectorSystem.ts`, `matchShopRules.ts`, `match.test.ts`
- Modify:
  - `simulation.ts` (options `mode: 'sandbox' | 'match'` (default sandbox), `rounds?` (tests), `startMatch(rosters)`)
  - `combat/respawnSystem.ts` (sandbox only)
  - `events.ts` (`matchPhaseChanged`)
  - `context.ts` (services `match`)
  - `components/synced.ts`, `hash.ts`
  - `testing/createTestWorld.ts` (`mode`, `rounds`)

**Interfaces (produces):**
- `MatchState` component on the singleton: `{ phase: 'lobby' | 'prep' | 'wave' | 'pvp' | 'end'; round: number; phaseEndsAt: number }`, synced as `phase` str, `round` u8, `phaseEndsAt` u32
- `PhaseHandler { enter(m: MatchCtx): void; tick(m: MatchCtx): MatchPhase | null; exit(m: MatchCtx): void }`
- `Simulation.startMatch(rosters: Partial<Record<HeroTeamId, readonly PlayerId[]>>): Map<PlayerId, EntityId>`: spawns each player's hero in `teamArena(team)` at spawn point i, sets the active teams (non-empty), enters `prep` round 1
- `MatchService`:
  - `phase()`, `round()`, `activeTeams()`
  - `skipPhase()` (ends the current phase now: wave → every unfinished team times out)
- `matchShopRules: ShopRules` (open iff phase is `prep`); in sandbox mode, `alwaysOpenShop`
- **Prep enter:** every `Dead` hero → removes `Dead`, full HP and mana, a free spot near its arena's spawn points, `unitRespawned`

- [ ] **Step 1: Failing tests** (test table: 3 rounds of 1 small chunk):
  - phase order `prep → wave → prep → … → end`; `matchPhaseChanged` events in order
  - Prep revives the dead, which stay `Dead` through the wave until the next Prep
  - a buy during a wave → `shopRejected closed`; during Prep → ok
  - sandbox mode: the hero respawns after 5 s and the shop is always open (the M4/M5 behaviour)
  - `skipPhase` from prep → wave
  - the hash differs when the phase differs
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The wave handler here only goes to `prep` or `end` when every active team's `TeamWave.outcome !== 'fighting'`; T5 fills in the spawner. Until then, a test-only stub marks waves cleared.
- [ ] **Step 4: Run** the gate. Expected: green.
- [ ] **Step 5: Snapshot** `T4`.

### Task 5: Chunked spawner, scaling, wave outcomes, round rewards

**Files:**
- Create: `sim/match/teamWave.ts`, `spawnerSystem.ts`, `scaling.ts` (`applySpawnScaling`), `waves.test.ts`
- Modify: `phases/wave.ts`, `events.ts` (`teamWaveCleared { team, round, secondsLeft, noDeaths }`, `teamWaveFailed { team, round, reason: 'wipe' | 'timeout' }`), `economy/rewardService.ts` (`roundClear(team, round)`), `components/synced.ts`

**Interfaces (produces):**
- `TeamWave` on the team entity: `{ chunk: number; nextChunkAt: number; lastChunkSize: number; pending: SpawnCursor[]; alive: number; spawned: number; outcome: 'idle' | 'fighting' | 'cleared' | 'wiped' | 'timedOut'; clearedAt: number }`, synced as `alive` u16, `outcome` str
- A `WaveMember` marker on spawned creeps (`{ team }`). Only marked creeps count toward `alive`, so debug spawns don't count (Review Focus 5).
- **Release rule:**
  - release chunk `i + 1` when `tick ≥ nextChunkAt` or `alive ≤ releaseWhenAliveFrac × lastChunkSize`
  - hold it while `alive ≥ maxAlivePerArena`
  - groups spawn one unit per `interval` seconds at `spawn` (with `findFreeSpot`)
- **Scaling:** counts are `round(count × (countBase + countPer × n))` with a minimum of 1, where n = the team's heroes; modifiers with source `scaling` are applied at spawn.
- **Outcome order per tick** (after the death phase):
  1. cleared, if all chunks are spawned and `alive == 0` and the team is not all dead
  2. else wiped, if every hero of the team is `Dead`
  3. at the timer, timed out
  4. `skipPhase` → timed out

  On a wipe or timeout, the team's `WaveMember` creeps are despawned.

- [ ] **Step 1: Failing tests:**
  - release on the timer; early release at ≤ 25% alive; held at the cap
  - cleared only after the last chunk (Review Focus 1)
  - two teams' waves are independent
  - a wipe fails only its team: creeps removed, no reward, the other team still fighting
  - the timer fails unfinished teams
  - same-tick clear and wipe → cleared (Review Focus 2)
  - the time bonus in `teamWaveCleared.secondsLeft`
  - round-clear gold and XP land on the right team
  - HP scales on round 5 vs round 1; counts scale with team sizes 1 and 3
  - round 4 spawns the boss with chunk 0
  - debug chasers don't count; `skipPhase` from a wave → `timeout`, never `cleared` (Review Focus 5)
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gate. Expected: green.
- [ ] **Step 5: Snapshot** `T5`.

### Task 6: Score and ranking

**Files:**
- Create: `sim/match/score.ts` (`Score`, `TeamScore`), `scoreSystem.ts`, `rankTeams.ts`, `score.test.ts`
- Modify: `phases/end.ts` (`matchEnded { placings }`, freezes brains), `events.ts`, `components/synced.ts`

**Interfaces (produces):**
- `Score` on heroes: `{ damage, kills, total }`; `TeamScore` on teams: `{ damage, kills, bosses, rounds, total }` (synced `total` u32, others u32)
- `ScoreSystem` (phase `score`) consumes:
  - `damageDealt` (creep or boss target, hero source)
  - `unitDied` (creep or boss victim, hero killer)
  - `teamWaveCleared`
- `rankTeams(teams: readonly { team; total; level; lastClearAt }[]): HeroTeamId[]` (total ↓, then level ↓, then lastClearAt ↑, then team id)

- [ ] **Step 1: Failing tests:**
  - sums match the events
  - team total = Σ hero totals + round and boss bonuses
  - tie-breaks
  - a scripted 2-team match on a 3-round table ends with `matchEnded` placings, and the brains stop
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gate. Expected: green.
- [ ] **Step 5: Snapshot** `T6`.

### Task 7: Server lobby, lifecycle, sandbox, zone-aware debug

**Files:**
- Create: `apps/server/src/match/lobby.ts`, `lobby.test.ts`, `lobbyNet.test.ts` (port 2620)
- Modify:
  - `MatchRoom.ts` (`onCreate(options)` with `sandbox`; `maxClients` 12; waiting → playing → ended; lock; keep the hero on leave in a match)
  - `createMatch.ts` (`MATCH_MAP` vs `ARENA_MAP`)
  - `debug.ts` (sender's zone for chasers, posts and viz; `skipPhase`)
  - `net/messages.ts` (`LOBBY_MSG.pick`, `LOBBY_MSG.start`, `SERVER_MSG.lobbyState`, `DEBUG_MSG.skipPhase`)
  - existing server tests (sandbox option)

**Interfaces (produces):**
- `Lobby` (pure):
  - `join(id)`, `leave(id)`, `pick(id, slot): boolean` (slot 0..11; team = `floor(slot / 3)`)
  - `host(): string | null`, `canStart(id): boolean`, `isFull()`, `rosters(): Partial<Record<HeroTeamId, string[]>>`, `view(): { slots: string[]; host: string; phase }`
- **Messages:**
  - `lobby:pick { slot }`, `lobby:start {}` (hand-parsed)
  - `lobby:state` broadcast on change and sent on join
- Auto-start when `isFull()`. Joins after the start are refused (`onAuth`/`onJoin` throws) unless sandbox.

- [ ] **Step 1: Failing tests:**
  - `lobby.test`: a taken slot is refused; a re-pick moves you; the host leaves → the next joiner is host; start with 1 player; auto-start at 12; a non-host can't start; a player without a slot isn't in the rosters
  - `lobbyNet`: two clients pick slots 0 and 3, the host starts → heroes in `arena1` and `arena2`; malformed `lobby:pick` ({}, slot 99, 1.5) dropped without a disconnect; a join after the start is refused; a leaver's hero stays in the match (Review Focus 3); a sandbox room still spawns on join
- [ ] **Step 2: Run** `npx vitest run apps/server`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gate. Expected: green.
- [ ] **Step 5: Snapshot** `T7`.

### Task 8: Interest management by zone

**Files:**
- Create: `apps/server/src/sync/viewManager.ts`, `viewManager.test.ts`, `interestNet.test.ts` (port 2630)
- Modify: `sync/buildNetSchemas.ts` (`entities: t.map(NetEntity).view()`; *verify* with `@colyseus/schema` 5 and a spike test first), `MatchRoom.ts` (`client.view = new StateView()`; `viewManager.apply()` after `adapter.apply`)

**Interfaces (produces):**
- `ViewManager`:
  - `zonesFor(sessionId): ReadonlySet<ZoneId>` (own hero's zone + its team arena; sandbox: all)
  - `apply()`: per client, add newly visible `NetEntity` refs and remove ones no longer visible. Zone-less entities (match singleton, team entities) are added once.

- [ ] **Step 1: Failing tests:**
  - spike: a map with `.view()` and a `StateView`: an added element is received and a non-added one isn't (if this fails, switch to the fallback and record a ruling)
  - `interestNet`: a team1 client never receives a creep spawned in `arena2`; it receives team entities and `MatchState`; teleporting a hero from `arena1` to `arena2` moves it out of team1's view and into team2's within 1 tick (Review Focus 4)
  - bytes per client are logged
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gate. Expected: green.
- [ ] **Step 5: Snapshot** `T8`.

### Task 9: Client lobby, arenas, match HUD

**Files:**
- Create:
  - `apps/client/src/hud/lobby/LobbyScreen.tsx`, `lobbyModel.ts` (+ test)
  - `hud/match/PhaseBanner.tsx`, `Standings.tsx`, `MatchOver.tsx`, `matchModel.ts` (+ test)
- Modify:
  - `bootstrap.ts` (lobby until the phase leaves `lobby`; dev `?team=N&start=1`, `?sandbox=1`)
  - `net/NetClient.ts` (join options)
  - `render/createScene.ts` (every zone's floor)
  - `hud/store.ts` (phase, round, timer, own team, standings)
  - `net/Prediction.ts`, `predictHero.ts`, `clientEnv.ts` (zone from the hero; map = `MATCH_MAP` or `ARENA_MAP` by mode)
  - debug controls (`skipPhase` key P)

**Interfaces (produces):**
- `lobbyView(state, me)`: the 4 teams × 3 slots with their occupant, `mine`, `free`, `canStart`
- `matchView(mirror, sessionId, now)`:
  - `{ phase, round, secondsLeft, ownTeam, level }`
  - `standings: { team, total, outcome, alive, mine }[]` (active teams, ranked)
  - `placings | null`

- [ ] **Step 1: Failing tests:**
  - `lobbyModel`: mine/free/start states
  - `matchModel`: countdown from `phaseEndsAt` and the tick; standings ordering and the outcome label; own-team level from the own team's `TeamProgress`
  - keyboard: P only sends a debug message, never movement
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gate and `npm run build`. Expected: green.
- [ ] **Step 5: Snapshot** `T9`.

### Task 10: E2E, bench, docs

**Files:**
- Create: `e2e/match.spec.ts`, `packages/shared/src/sim/__bench__/room.bench.ts`
- Modify:
  - `e2e/helpers.ts` (`joinAndWait` goes through `?sandbox=1`; `joinMatch(page, team)` uses `?team=N&start=1`)
  - the docs listed in the spec
  - `docs/milestones/m6-teams-match.md` Results
- [ ] **Step 1: E2E tests:**
  - desktop: lobby → take slot 0 → Start → `MatchState` phase `prep` → `wave` → chunk creeps appear in own arena → `debug:skipPhase` until the end → placings shown
  - two pages (team1 slot 0, team2 slot 3; the second joins before the host starts) don't see each other's units
  - mobile: tap a lobby slot, then Start
  - every existing spec passes in sandbox mode
- [ ] **Step 2: Bench:** 12 heroes in 4 arenas with 40 chasers each (report the movement phase and the whole step).
- [ ] **Step 3: Docs + Results.**
- [ ] **Step 4: Run** the full gate + `npm run e2e`. Expected: green.
- [ ] **Step 5: Snapshot** `T10`.
