# Milestone 6: Four teams, team arenas and the match loop

> **Goal:** a real match. Up to 12 players pick slots in 4 teams of 3, then play 12 rounds:
> - Prep → Wave, every team in its own arena, with waves spawning in chunks
> - each team has its own level, and team score decides the ranking
> - placeholder bosses on rounds 4, 8 and 12
>
> Clients only receive their own arena. PvP team fights come in M7.
>
> Design sources:
> - [ADR 0013](../adr/0013-four-teams-team-score-race.md)
> - [match-flow.md](../design/match-flow.md)
> - [enemies.md](../design/enemies.md#waves-in-chunks)
> - [match-director.md](../architecture/systems/match-director.md)
> - [progression.md](../architecture/systems/progression.md)
> - [networking.md](../architecture/networking.md)
>
> Task plan: [2026-12-01-m6-teams-match.md](../superpowers/plans/2026-12-01-m6-teams-match.md).

## Owner decisions (2026-12-01)
- **Two milestones.**
  - **M6:** teams, the 4 arenas, per-arena network filtering, the match loop Prep → Wave (chunked) → End, team XP and level, team score, a standings HUD.
  - **M7:** PvP team fights, pairing, spectating, the full ranking screen.
- **Match start:** players **pick a slot in a team** in a lobby (4 teams × 3 slots).
- **Boss rounds (4, 8, 12):** a **placeholder boss**, a big tanky stand-in creep that arrives with the first chunk, plus normal adds.

## Calls made (*my call*)
- **Map:**
  - `arena1`…`arena4` in a 2×2 grid with centres (±24, ±24), radius 18
  - a 16×16 `pvp` zone at the centre
  - pillars and spawn points copied per arena from the current arena template

  The whole map stays within the ±64 sync position range.
- **Ids:**
  - `ZoneId` is a string validated by the registry.
  - `HeroTeamId = 'team1'…'team4'` and `TeamId = HeroTeamId | 'enemies'`.
  - Heroes of different teams are enemies to `canInteract`.
- **Lobby:**
  - The first joiner is the host and can **Start** with any number of players; the match also starts automatically when all 12 slots are filled.
  - Hero select is skipped: everyone plays the placeholder hero.
  - The room is locked once the match starts.
- **Sandbox mode:**
  - It's a room option (`?sandbox=1`). Ruled during the milestone: allowed without `ARENA_DEBUG` (harmless solo practice); matchmaking keeps sandbox and match rooms apart (the client always sends an explicit `sandbox` value).
  - It keeps today's free play: no lobby, no director, one team, a 5 s respawn.
  - Existing e2e specs use it.
- **Active teams:** only teams with at least one player get waves, standings and a placing.
- **Leaving mid-match:** the hero stays and holds position. The idle auto-acquire still attacks in range. Reconnect tokens are deferred.
- **Respawn in a match** happens only at Prep. The 5 s `RespawnSystem` runs only in sandbox mode.
- **Enemy scaling** by round and team size is applied as stat modifiers at spawn (source `scaling`).
- **Dev tools:**
  - `debug:skipPhase` ends the current phase
  - debug chasers, posts and visualization use the sender's own arena
  - dev URL `?team=N&start=1` takes a slot (team N) and starts as host

## Scope
| Area | Deliverable |
|---|---|
| Data | `teams.ts`, `maps/match.ts` (`buildMatchMap`, `MATCH_MAP`), `rounds.ts` (12 rounds of chunks), `waves.ts`, `scaling.ts`, `score.ts`, `units/bossPlaceholder.ts`, registry checks |
| Teams | `HeroTeamId`/`TeamId`, `isHeroTeam`, a team entity per hero team, the `'heroes'` rename |
| Progression | `TeamProgress` per team; `ProgressService.grantTeamXp(team, n)` / `teamLevel(team)`; `LevelSource.levelOf(e)`; rewards per team |
| Match | `MatchState`; phase handlers `prep` / `wave` / `pvp` (stub) / `end`; `MatchDirectorSystem`; `startMatch(rosters)`; `matchShopRules`; Prep revive |
| Waves | `SpawnerSystem` (chunks per team: timer, alive fraction, cap), scaling at spawn, `TeamWave` outcomes, round-clear rewards, `teamWaveCleared`/`teamWaveFailed` |
| Score | `ScoreSystem` (event consumer), hero `Score` + team `TeamScore`, `rankTeams`, `matchEnded { placings }` |
| Server | Lobby (`lobby:pick`, `lobby:start`, `lobby:state`), room lifecycle, 12 clients, lock, sandbox option, zone-aware debug, `debug:skipPhase` |
| Net | Per-client `StateView` by zone (own arena plus zone-less entities) |
| Client | Lobby screen, all arena floors, own-team level, phase banner, standings strip, match-over placings |

## Draft numbers (source of truth: `packages/shared/src/data`)
- **Teams:** 4 teams of 3.
- **Phases:** Prep 15 s; wave timer 90 s (boss rounds 150 s); 12 rounds, with bosses at 4, 8 and 12.
- **Chunks:**
  - the next chunk ≤ 10 s after the previous one started, or once ≤ 25% of the previous chunk is alive
  - held while 40 creeps are alive in the arena
- **Scaling:**
  - creep HP × (1 + 0.22 × (round − 1)), damage × (1 + 0.12 × (round − 1))
  - team size n: HP × (0.6 + 0.2n), count × (0.4 + 0.2n)
- **Rewards:**
  - round clear: 150 + 15 × round gold to each hero, 150 + 30 × round XP to the team
  - score: 30 + 1 per 2 s left, + 20 if nobody died; boss 100
  - kill 1 (elite 5); damage 1 per 100

## Acceptance
1. **Map:**
   - 4 disjoint arenas and `pvp`, inside the sync range.
   - Units in different arenas never target, collide or share flow fields.
2. **Teams:**
   - A kill raises only the killer's team level.
   - Hero stats grow with their own team's level.
3. **Match:**
   - Phases go prep → wave → … → end on a test round table.
   - Prep revives the dead and opens the shop; the shop is closed during waves.
   - The dead stay dead through a wave.
4. **Waves:**
   - Chunks release on their timer, early at ≤ 25% alive, and are held at the cap.
   - Teams progress independently.
   - A wipe fails only that team. The timer fails unfinished teams.
   - An early clear earns the time bonus.
   - Scaling applies by round and team size.
   - Boss rounds spawn the placeholder boss.
5. **Score:**
   - Totals match the events.
   - A team's total equals its heroes' contributions plus team bonuses.
   - Placings use the tie-breaks.
6. **Server:**
   - Lobby rules work: slot taken, host handover, start with 1 player, auto-start at 12.
   - Heroes spawn in their team's arena.
   - A join after the start is refused.
   - A malformed lobby message is dropped without a disconnect.
   - Sandbox mode behaves like M5.
7. **Net:**
   - A team-1 client never receives units in `arena2`.
   - Team entities and match state are visible to everyone.
8. **Client:** the lobby pick and Start work on desktop and touch, and the match HUD shows the phase, round, timer, standings and placings.
9. **Performance:** a room bench with 12 heroes in 4 arenas and 160 creeps is reported.
10. **Green suite:** `npm run typecheck && npm test && npm run lint && npm run e2e` pass.

## Results (2026-12-01)
- **Tests:** `npm test` passes (79 files, 489+ tests). `typecheck` and `lint` are clean, and the client builds.
- **E2E:** `npm run e2e` gives 23 passed and 23 skipped (device-specific).
  - The older specs run in sandbox rooms (`?sandbox=1`).
  - The new `match.spec.ts` covers:
    - lobby slot and Start → Prep in round 1, with the hero in its team arena
    - a wave brings chunks of creeps; skipping through all rounds ends with placings
    - two teams in one match never see each other
    - mobile: slot tap and Start
- **Acceptance 1–8 and 10:** met by unit, scenario, server and e2e tests:
  - `match.test`, `teams.test`, `progress.test`, `rounds.test`, `match.test` (director), `waves.test`, `score.test`
  - `lobby.test`, `lobbyNet.test`, `interestNet.test`
  - `lobbyModel.test`, `matchModel.test`
- **Bugs found by tests and fixed during the milestone:**
  - The chunk cap ignored creeps still waiting to spawn.
  - The dev overlay could miss the own team's progress (it now looks it up on demand).
- **Acceptance 9, performance** (report only):
  - **Full room** (`room.bench.ts`, 12 heroes in 4 arenas, 160 chasers fighting): movement mean 1.75 ms, p95 3.6 ms; whole step mean 2.8 ms, p95 4.6 ms.
  - **Single-arena movement bench:** p95 2.5 ms (still over the 2 ms gate; the owner decision is open since M3).
  - **Combat:** mean 0.21 ms. **Status + effects:** mean 0.08 ms.
  - **Draw calls:** 11 in a wave, on desktop and Pixel 7 landscape. The lobby and HUD are DOM.
- **Not verified:** a real phone over LAN; a full 12-player match (tests use 1–3 players per team).
