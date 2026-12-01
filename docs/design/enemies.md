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

Waves mix these roles in **spawn groups**: role, count, spawn point, start delay and interval. A wave ends when every spawned enemy is dead.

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
- **By player count** (connected players at wave start, `n`): HP `× (0.4 + 0.12 × n)`, spawn count `× (0.5 + 0.1 × n)`.

## Open questions
- Do we want elite **affixes** (random modifiers on a creep, such as "shielded" or "hasted") in v1?
- Should bosses drop items, or only give gold, XP and score?
