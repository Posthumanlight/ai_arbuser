# Duels

> Game rules. Numbers are **draft**; they live in `packages/shared/src/data/duels.ts`.
> Implementation: [match-director.md](../architecture/systems/match-director.md#duel-orchestration). Decision: [ADR 0004](../adr/0004-coop-score-race.md).

## Purpose
A personal, competitive moment between co-op rounds. Duels **never weaken the team**: nothing is lost. The winner gets gold and score.

## Schedule
- A Duel phase comes after rounds 3, 6 and 9 (*draft*).
- Each phase has **2 duels run one after the other**. 4 players fight and 1 gets a **bye**.
- **Pairing:** a round-robin schedule fixed at match start (seeded). It rotates the bye so no player sits out twice, and avoids rematches.
- If fewer than 5 players are connected, they are paired among themselves, with at most one bye. A solo player skips duels.

## Duel rules
1. Both duelists are teleported to the **duel arena** (a separate zone of the map).
2. Before the duel: full HP and mana, all cooldowns reset, all statuses removed (except permanent passives and items), and a 3 s countdown with movement locked.
3. **Time limit:** 40 s. If time runs out, the higher **HP %** wins; a difference under 5% is a **draw**.
4. The first death ends the duel. There is no respawn inside a duel.
5. After the duel, both heroes are teleported back and fully healed.
6. Summons and areas from a duelist exist only in the duel zone and are removed when the duel ends.

All heroes share the team level, so duels are decided by hero choice, items and skill, not level.

## Spectating
- Everyone else watches the duel. The camera switches to the duel arena (players can toggle back).
- Spectators can use the shop ([progression.md](progression.md#shop)).
- There are no creeps in the main arena during the Duel phase.

## Rewards (*draft*)
| Result | Gold | Score |
|---|---|---|
| Win | 300 | 100 |
| Draw | 150 | 50 |
| Loss | 75 | 20 |
| Forfeit (opponent absent) | Opponent counts as a Win; the absent player gets nothing | |

No XP: XP is shared by the whole team ([progression.md](progression.md#team-xp-and-level)).

## Open questions
- Should duels ever be optional (a "skip" vote)?
- Should a mirror match (the same hero on both sides) be allowed? (*draft: yes; picks are unrestricted*)
