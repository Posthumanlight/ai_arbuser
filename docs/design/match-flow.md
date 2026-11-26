# Match flow

> Game rules. Every number is **draft**; real values live in `packages/shared/src/data/rounds.ts`.
> Implementation: [match-director.md](../architecture/systems/match-director.md). Decision: [ADR 0004](../adr/0004-coop-score-race.md).

## Target session
- **About 20 minutes per match.** This is the main pacing target; round count, wave length and duel timing are tuned to it.
- **Players:** up to 5, each controlling one hero. A match can start with fewer, and enemy scaling adapts (see [enemies.md](enemies.md)).

## Flow

```mermaid
stateDiagram-v2
  [*] --> Waiting: room created
  Waiting --> HeroSelect: 5 joined or host starts
  HeroSelect --> Prep: all picked or timer
  Prep --> Wave: timer / all ready
  Wave --> Prep: wave cleared (no duel scheduled)
  Wave --> Duel: wave cleared (duel scheduled)
  Wave --> Defeat: all heroes dead
  Duel --> Prep
  Wave --> Victory: final boss defeated
  Victory --> [*]
  Defeat --> [*]
```

`Waiting` and `HeroSelect` are handled by the room. Everything from `Prep` onwards is the simulation's match director.

| Phase | Duration (*draft*) | What happens |
|---|---|---|
| Waiting | until 5 players, or the host starts | Lobby and room code |
| HeroSelect | 20 s | Each player picks a hero. No restrictions: duplicates are allowed. Unpicked players get a random hero. |
| Prep | 15 s (5 s if everyone is ready) | Shop open, dead heroes revived to full HP and mana |
| Wave | until cleared (~60 s on average, bosses ~90 s) | Creep groups spawn on a schedule. On a boss round, the boss spawns with adds. |
| Duel | ~100 s | 1v1 duels between players, one after the other (see [duels.md](duels.md)) |
| Victory / Defeat | until all leave | Scoreboard ranking |

## Round table (*draft*)
12 rounds:
- **Boss rounds:** 4 and 8 (mid-bosses) and 12 (final boss).
- **Duel phase:** after rounds 3, 6 and 9.

**Pacing check:** 12 × Prep (~15 s) + 12 waves (~65 s on average) + 3 duel phases (~100 s) ≈ **3 + 13 + 5 ≈ 21 min**. The match director logs actual phase durations so we can tune toward 20 minutes.

## Losing and winning
- **Game over on a wipe.** If every hero is dead at the same moment during a wave, the match ends in **Defeat**. There are no lives or retries (*for now*).
- Heroes who die during a wave stay dead until the next Prep ([heroes.md](heroes.md#respawn)), so keeping teammates alive is the core co-op tension.
- **Victory:** defeat the final boss in round 12.

## Score
Individual score drives the end ranking. Weights are in `src/data/score.ts` (*draft*):

| Source | Points |
|---|---|
| Damage dealt to enemies | 1 per 100 damage |
| Healing and shielding of allies | 1 per 100 |
| Creep kill (share radius) | 1 (elite: 5) |
| Boss defeated | 50 × damage share + 20 participation |
| Duel win / loss / draw | 100 / 20 / 50 |
| Round cleared without dying (each such hero) | 10 |

The score screen shows the breakdown per source, for both Victory and Defeat.

## Disconnects and AFK
- A disconnected player's hero stays in the match. It **holds position and auto-attacks** nearby enemies under simple AI.
- The player can rejoin at any time within the match (reconnect token).
- In a duel, a player who is absent at duel start **forfeits** that duel.
- If every human player is disconnected for more than 60 s, the match ends as a Defeat.

## Open questions
- Should the host be able to pick a difficulty (enemy scaling)?
- Should the team get lives or a retry later, once the base loop is tuned? (*for now: no; a wipe is game over*)
