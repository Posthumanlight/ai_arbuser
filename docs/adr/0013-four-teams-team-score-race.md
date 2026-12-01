# ADR 0013: Four teams of three, separate arenas, team score race

**Status:** accepted (owner decision, 2026-12-01). **Supersedes [ADR 0004](0004-coop-score-race.md).** **Amends [ADR 0008](0008-team-xp-level-scaled-abilities.md):** "team" now means each of the four teams.

## Context
- [ADR 0004](0004-coop-score-race.md) described one co-op team of up to 5 players:
  - a wipe was game over
  - 1v1 duels between rounds
  - an individual score ranking
- The owner changed the concept:
  1. A match has **4 teams of 3 players**.
  2. Each team fights the PvE rounds in **its own arena**.
  3. PvP is **team against team**, with opponents picked at random.
  4. Creep waves spawn in **chunks**, not all at once.

## Decision
- **Match:** 12 players, 4 teams of 3, in one room (one room = one match). Teams play the same 12-round schedule at the same time, each in its own arena.
- **Win rule: team score race** (owner decision).
  - A wipe does **not** eliminate a team. The wiped team loses that wave: its remaining creeps are removed, it gets no round-clear rewards, and its heroes revive at the next Prep. Rewards earned before the wipe (kills) are kept.
  - Every team plays all 12 rounds. At the end, teams are ranked **1st to 4th by team score**.
  - Players also see their individual contribution inside their team (an MVP breakdown), but the ranking is by team.
- **Progression per team:** each team has its own XP pool and team level, shared by its 3 heroes. ADR 0008's rules (uncapped level, no ability ranks, formulas over level) apply per team. Gold stays individual.
- **PvP: team fights** (owner decision).
  - After rounds 3, 6 and 9, the 4 teams are paired at random (seeded) into 2 fights of 3v3.
  - The fights run **one at a time** in the PvP arena; the other teams spectate and may shop.
  - **Rewards only:** the winners get more gold and score than the losers. Losing never weakens a team's PvE.
- **Waves spawn in chunks.** A wave is an ordered list of chunks. The next chunk is released when its timer runs out or when the arena has cleared most of the previous one, under a cap on creeps alive per arena.

The rules are in [match-flow.md](../design/match-flow.md), [duels.md](../design/duels.md) and [enemies.md](../design/enemies.md).

## Calls made (*my call*, correct any)
- **Phases are global.** Prep, Wave and PvP start and end for all teams together.
  - A team that clears early waits until the others finish or the wave timer ends, and its round-clear reward grows with the time left (a race incentive).
  - When the wave timer runs out, every team still fighting fails that wave, as if it had wiped.
- **Lobby.**
  - Quick match fills 4 teams of 3 in join order; a party joining together stays on one team.
  - A private room lets players pick a team slot.
  - The host can start with fewer players. A team may be short-handed, and enemy scaling follows that team's connected players.
- **No level equalization in PvP:** a team that levelled faster in PvE has the edge. This is an open question.
- **Arena layout:** the 4 team arenas share one layout (map data instanced 4 times), plus one PvP arena. Teams are told apart by `Team` and `Zone`.
- **Interest management is now required:** each client receives its own team's arena, the PvP arena during PvP, and the per-team summaries (scores, levels).

## Consequences
- **+** Every match has two layers of competition: the race between teams, and the PvP fights.
- **+** A wipe costs a round, not the match, so a bad wave doesn't end anyone's session.
- **+** The engine already isolates zones: `canInteract` and collision require the same zone. Separate arenas and the PvP arena reuse that, and teams become distinct `TeamId`s.
- **−** **Server load per room grows about 4×:** 12 heroes, and creeps in 4 arenas. Chunked waves and a cap on creeps alive per arena are partly there to bound it. The performance budgets must be re-derived per room.
- **−** **Bandwidth:** zone-based interest management (Colyseus `StateView`) moves from YAGNI to required.
- **−** **Pacing:** two sequential 3v3 fights per PvP phase add time. Fight length and wave timers must be tuned against the ~20 minute target.
- **−** **The team score race needs a timer.** Global phases make every team wait for the slowest, so waves get a hard time limit.
- **−** **Migration:** the code moved to 4 teams, 4 arenas, per-team progress and a 12-client lobby in M6 ([m6-teams-match.md](../milestones/m6-teams-match.md)). PvP fights follow in M7.
