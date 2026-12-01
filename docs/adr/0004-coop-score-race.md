# ADR 0004: Co-op survival with an individual score race

**Status:** **superseded by [ADR 0013](0013-four-teams-team-score-race.md)** (owner decision, 2026-12-01: 4 teams of 3 in separate arenas, team PvP, team score race). Kept as a record. Was: accepted (owner decision). *Revised 2026-11-26: team lives removed, so a wipe is game over.*

## Context
The genre mixes co-op PvE (waves, bosses) with PvP (duels). We need one win/lose rule that keeps all 5 players invested and doesn't punish helping teammates.

## Decision
- **Defeat:** every hero is dead at the same moment during a wave. There are no lives and no retries *for now*.
- **Victory:** defeating the final boss (round 12).
- Heroes who die during a wave stay dead until the next Prep, so keeping teammates alive is the core co-op skill.
- **Duels** between players award gold and **score**. Score also comes from PvE contribution. At the end, players are ranked individually by score, whatever the outcome.
- Rules are in [match-flow.md](../design/match-flow.md) and [duels.md](../design/duels.md).

## Consequences
- **+** Co-operation is needed to win, and competition gives a personal goal.
- **+** Score is a pure event consumer, so it can be rebalanced in data without touching gameplay systems.
- **+** Simpler state machine (no lives or round-retry path).
- **−** Harsh for new teams: one bad wave ends the match. Lives or retries can return later as a phase handler without touching other systems.
- **−** Duels must not weaken the team. Duel results never cost anything, only reward the winner.
- **−** Gold sharing must not reward kill-stealing. Bounties are split in a radius, and XP is fully team-shared ([ADR 0008](0008-team-xp-level-scaled-abilities.md)).
