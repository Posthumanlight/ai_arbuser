# PvP: team fights

> Game rules. Numbers are **draft**; they live in `packages/shared/src/data/duels.ts`.
> Implementation: [match-director.md](../architecture/systems/match-director.md#team-fight-orchestration). Decision: [ADR 0013](../adr/0013-four-teams-team-score-race.md).
> The file keeps its old name (`duels.md`); the PvP mode is now **3v3 team fights**.

## Purpose
A competitive break between PvE rounds: **team against team**. PvP **never weakens a team's PvE**: nothing is lost. The winners get more gold and score than the losers (owner decision: rewards only).

## Schedule
- A PvP phase comes after rounds 3, 6 and 9 (*draft*).
- At the start of each PvP phase, the 4 teams are **paired at random** into 2 fights. The pairing is seeded, so it is deterministic and replayable. It avoids pairing two teams that met in the previous PvP phase, when possible (*my call*).
- The 2 fights run **one after the other** (owner decision). The teams not fighting spectate.
- **Fewer teams:**
  - With 3 teams, one fight is played and the third team gets a **bye**, rotated so no team sits out twice.
  - With 2 teams, they fight.
  - With 1 team, PvP is skipped.

## Fight rules
1. Both teams are teleported to the **PvP arena**, a separate zone of the map, each to its own side.
2. **Before the fight:**
   - full HP and mana
   - all cooldowns reset
   - all statuses removed except permanent passives and items
   - dead heroes are revived for the fight
   - a 3 s countdown with movement locked
3. **Time limit: 45 s.** If time runs out, the team with the higher **total HP %** (the sum of its heroes' HP fractions) wins; a difference under 5% is a **draw**.
4. A team loses when all its heroes are dead. There is no respawn inside a fight.
5. **After the fight:** all heroes are teleported back to their team's arena and fully healed.
6. Summons and areas from a fighter exist only in the PvP arena and are removed when the fight ends.
7. **Short-handed teams** fight with whoever is present. A team with nobody present at the start **forfeits**.

Each team has its own level ([progression.md](progression.md#team-xp-and-level)). A team that levelled faster in PvE brings that edge into PvP; there is no equalization for now (open question).

## Spectating
- Teams not in the current fight watch it. The camera switches to the PvP arena, and players can toggle back to their own hero.
- Spectators can use the shop ([progression.md](progression.md#shop)). Fighters can't until their fight is over.
- No creeps spawn in the team arenas during the PvP phase.

## Rewards (*draft*)
Per hero of the team, including absent and dead ones:

| Result | Gold (each hero) | Team score |
|---|---|---|
| Win | 300 | 150 |
| Draw | 150 | 75 |
| Loss | 100 | 30 |
| Bye (with 3 teams) | 150 | 75 |
| Forfeit (opposing team absent) | Counts as a Win; the absent team gets nothing | |

No XP: XP comes from PvE ([progression.md](progression.md#team-xp-and-level)).

## Open questions
- Should teams be brought to the same level for PvP? (*draft: no*)
- Should PvP ever be optional (a "skip" vote)?
- Should both fights run at the same time instead, to save time? (*draft: no, owner chose one at a time; revisit if pacing runs long*)
