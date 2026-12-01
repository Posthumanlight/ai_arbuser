# Enemies: creeps and bosses

> Game rules. Numbers are **draft**; they live in `packages/shared/src/data/creeps/`, `bosses/` and `rounds.ts`.
> Implementation: [enemy-ai.md](../architecture/systems/enemy-ai.md), [match-director.md](../architecture/systems/match-director.md).
> Art direction: stylized fantasy/sci-fi. Enemies mix arcane constructs, feral beasts and rogue machines.

## Creep roles
Variety comes from role + size + palette + accessories, built on the shared skinned-model pipeline and per-family clip packs ([rendering-animation](../architecture/systems/rendering-animation.md)).

| Role | Behaviour | Purpose |
|---|---|---|
| **Grunt** (melee) | Walks to the nearest hero and attacks | Main body of the wave |
| **Shooter** (ranged) | Keeps its distance and shoots | Forces heroes to dive |
| **Swarmling** | Fast, weak, comes in big packs | Rewards area damage |
| **Brute** (elite) | Slow and tanky, with one telegraphed ability (slam, charge) | A mini skill check |
| **Pylon** (static, later rounds) | Buffs nearby creeps until destroyed | Target prioritisation |

## Waves in chunks
Each team gets **its own copy** of every wave, in its own arena (ADR 0013). A wave is **not** spawned all at once: it is an ordered list of **chunks** (owner decision).
- **A chunk** is a small mixed group: a few spawn groups (role, count, spawn point, spread interval). For example, "6 grunts from the north gate plus 2 shooters from the east gate".
- **When the next chunk comes** (*draft*), whichever happens first:
  - its delay runs out (about 10 s after the previous chunk started)
  - the arena is **nearly clear**: at most 25% of the previous chunk is still alive
- **Cap:** a chunk waits while the arena already has **40 creeps alive** (*draft*), so a struggling team never gets buried and the server's work per arena stays bounded.
- **Boss rounds:** the boss arrives in the first chunk; its adds come in later chunks (and from its own summons).
- **End:** a wave ends for a team when all its chunks have spawned and every creep is dead (cleared), when the team wipes, or when the wave timer runs out ([match-flow.md](match-flow.md#winning-team-score-race)).
- **Why chunks:**
  - fights stay readable on a phone
  - a fast team is rewarded with a faster flow of chunks (the race)
  - the live creep count per arena, times 4 arenas, stays within the server budget

Every team gets the same chunk list for a round. Only the counts scale with that team's connected players.

## Bosses
Bosses are AI-generated, hero-grade models. Each has **2–3 phases** gated by HP:

| Round | Archetype (*draft*) | Mechanics |
|---|---|---|
| 4 | **Siege Colossus** (runic war-machine) | Telegraphed ground slams and a charge; phase 2 adds a rotating beam sweep |
| 8 | **Hive Matriarch** (bio-arcane brood queen) | Ranged acid volleys, summons broodling adds; phase 2 adds tethers that pull heroes |
| 12 | **The Void Engine** (final) | 3 phases mixing earlier mechanics, with arena-wide pulses that need spreading out or grouping up |

Boss design rules:
- Every damaging boss ability has a **ground telegraph**, at least 0.6 s on screen. Mobile players need the reaction time.
- Bosses are immune to stun, root and taunt. Slows work at 50% effectiveness.
- Phase transitions are announced (banner plus animation) and give a short invulnerable window.
- The demo arena has scattered pillars (static, solid). Boss mechanics may use them for cover or line-of-sight later, but no v1 mechanic depends on them.

## Difficulty scaling
All scaling is implemented as stat **modifiers** applied to enemies when they spawn:
- **By round:** HP `× (1 + 0.22 × (round − 1))`, damage `× (1 + 0.12 × (round − 1))` (*draft*; steeper than before because there are 12 rounds).
- **By team size** (the team's connected players at wave start, `n` = 1–3; each team is scaled separately): HP `× (0.6 + 0.2 × n)`, spawn count per chunk `× (0.4 + 0.2 × n)` (*draft*, re-tuned for teams of 3).

## Open questions
- Do we want elite **affixes** (random modifiers on a creep, such as "shielded" or "hasted") in v1?
- Should bosses drop items, or only give gold, XP and score?
- Should chunk timing react to the team's pace (a faster team gets bigger chunks), or only the release time? (*draft: release time only*)
