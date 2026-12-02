# Match flow

> Game rules. Every number is **draft**; real values live in `packages/shared/src/data/rounds.ts`.
> Implementation: [match-director.md](../architecture/systems/match-director.md). Decision: [ADR 0013](../adr/0013-four-teams-team-score-race.md) (supersedes ADR 0004).

## Target session
- **About 20 minutes per match.** This is the main pacing target; round count, wave timers and PvP fight length are tuned to it.
- **Players:** **4 teams of 3**, 12 players in all, each controlling one hero.
  - A match can start with fewer players, and a team can be short-handed.
  - Enemy scaling follows each team's connected players (see [enemies.md](enemies.md)).
- **Arenas:** each team fights the PvE rounds in **its own arena** (the same layout for every team). A separate **PvP arena** hosts the team fights.

## Flow

```mermaid
stateDiagram-v2
  [*] --> Waiting: room created
  Waiting --> HeroSelect: 12 joined or host starts
  HeroSelect --> Prep: all picked or timer
  Prep --> Wave: timer / all ready
  Wave --> Prep: every team cleared, wiped or timed out (no PvP scheduled)
  Wave --> PvP: every team done (PvP scheduled)
  PvP --> Prep
  Wave --> End: final round done
  End --> [*]
```

`Waiting` and `HeroSelect` are handled by the room. Everything from `Prep` onwards is the simulation's match director.

**Phases are global:** every team is in Prep, Wave or PvP at the same time (*my call*). Inside a Wave, each team plays its own arena at its own pace.

| Phase | Duration (*draft*) | What happens |
|---|---|---|
| Waiting | until 12 players, or the host starts | Lobby and room code. Quick match fills teams of 3 in join order and keeps a party together; a private room lets players pick a team slot (*my call*). |
| HeroSelect | 20 s | Each player picks a hero in the lobby (`lobby:hero`, any time before the start). No restrictions: duplicates are allowed, within a team too. As built (M7): a player who picks none gets the default hero (the placeholder), and a pick after the start is ignored; there is no separate timer yet. |
| Prep | 15 s (5 s if everyone is ready) | Shop open. Dead heroes revive at full HP in their team's arena. |
| Wave | until every team is done, at most **90 s** (boss rounds **150 s**) | Each team fights its own wave, which spawns in **chunks** ([enemies.md](enemies.md#waves-in-chunks)). A team is done when it clears the wave, wipes, or the timer runs out. |
| PvP | ~2 × 55 s | **Team fights:** the 4 teams are paired at random into 2 fights of 3v3, played one after the other (see [duels.md](duels.md)) |
| End | until all leave | Team ranking (1st–4th) with each player's contribution |

## Round table (*draft*)
12 rounds:
- **Boss rounds:** 4 and 8 (mid-bosses) and 12 (final boss). Every team fights its own copy of the boss in its own arena.
- **PvP phase:** after rounds 3, 6 and 9.

**Pacing check:** about 21 minutes:
- 12 Preps of ~15 s ≈ 3 min
- 9 waves of ~65 s plus 3 boss waves of ~120 s ≈ 16 min
- 3 PvP phases of ~110 s (two fights of up to 45 s, plus intros) ≈ 5.5 min

The match director logs actual phase durations so we can tune toward 20 minutes. Waiting for the slowest team is bounded by the wave timer.

## Winning: team score race
- **A wipe does not eliminate a team.** If all of a team's heroes are dead at the same moment during a wave, that team **loses the wave**:
  - its remaining creeps are removed
  - it gets no round-clear rewards
  - its heroes revive at the next Prep

  Kills made before the wipe keep their rewards.
- **Timeout:** when the wave timer runs out, every team still fighting fails the wave in the same way (*my call*).
- **Clear early, earn more:** a team that clears its wave waits for the others in an empty arena. Its round-clear reward grows with the time left on the timer (*my call*, *draft*).
- Heroes who die during a wave stay dead until the next Prep ([heroes.md](heroes.md#respawn)), so keeping teammates alive is the core co-op tension.
- **End:** after round 12, teams are ranked **1st to 4th by team score**. There is no single "Victory" or "Defeat"; every team gets a placing.

## Score
**Team score** decides the ranking. Each point is earned by a player and credited to their team, so the end screen shows both the team totals and each player's contribution (MVP). Weights are in `src/data/score.ts` (*draft*):

| Source | Points (to the team) |
|---|---|
| Damage dealt to enemies | 1 per 100 damage |
| Healing and shielding of allies | 1 per 100 |
| Creep kill | 1 (elite: 5) |
| Boss defeated | 100 |
| Round cleared | 30, + 1 per 2 s left on the wave timer |
| PvP win / draw / loss | 150 / 75 / 30 |
| Round cleared without anyone dying (team bonus) | 20 |

The end screen shows the breakdown per source for each team.

## Disconnects and AFK
- A disconnected player's hero stays in the match. It **holds position and auto-attacks** nearby enemies under simple AI.
- The player can rejoin at any time within the match (reconnect token).
- Enemy scaling for a wave uses the team's **connected** players at wave start, so a short-handed team faces a smaller wave.
- PvP: a team fights with whoever is present. A team with nobody present at fight start **forfeits** that fight.
- If every human player is disconnected for more than 60 s, the match ends and is ranked as it stands.

## Open questions
- Should teams be levelled to the same level for PvP, or should the PvE leader keep its edge? (*draft: no equalization*)
- Should a team that clears early be able to shop or practise while it waits? (*draft: no, the arena stays empty*)
- Should the host be able to pick a difficulty (enemy scaling)?
- Should other teams' arenas be watchable while waiting (a spectate toggle)? (*draft: later; the HUD shows every team's progress*)
