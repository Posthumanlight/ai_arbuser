# Docs

Design and architecture for the arena MOBA described in [CLAUDE.md](../CLAUDE.md).
No code exists yet: these docs are the spec. When the code and a doc disagree, raise it. Don't silently pick one.

## How the docs are organized

| Folder | Answers | Audience |
|---|---|---|
| [`design/`](design/) | **What** the game does: rules, flow, player-facing behaviour. Numbers are *draft* and live in `packages/shared/src/data`. | Anyone designing or balancing |
| [`architecture/`](architecture/) | **How** the code is structured: packages, ECS, tick, netcode, client, data, testing. | Anyone writing code |
| [`architecture/systems/`](architecture/systems/) | **How** each gameplay system works: components, data types, algorithms, events. | Anyone implementing a system |
| [`adr/`](adr/) | **Why** a major decision was made, and what it costs. | Anyone tempted to change it |

Rules live in `design/` and implementation lives in `architecture/`. They link to each other instead of repeating content (DRY applies to docs too).

## Reading order

1. [architecture/overview.md](architecture/overview.md): the big picture.
2. [architecture/principles.md](architecture/principles.md): DRY/SOLID as applied here, plus hot-path rules.
3. [architecture/ecs.md](architecture/ecs.md) → [architecture/tick-pipeline.md](architecture/tick-pipeline.md): the simulation core.
4. [design/match-flow.md](design/match-flow.md): what a match looks like.
5. The system doc for whatever you are building.

## Index

**Design:** [match-flow](design/match-flow.md) · [heroes](design/heroes.md) · [progression](design/progression.md) · [enemies](design/enemies.md) · [PvP team fights](design/duels.md) · [controls-ux](design/controls-ux.md)

**Architecture:** [overview](architecture/overview.md) · [principles](architecture/principles.md) · [ecs](architecture/ecs.md) · [tick-pipeline](architecture/tick-pipeline.md) · [networking](architecture/networking.md) · [client](architecture/client.md) · [data-content](architecture/data-content.md) · [testing](architecture/testing.md)

**Systems:** [stats-modifiers](architecture/systems/stats-modifiers.md) · [combat](architecture/systems/combat.md) · [abilities](architecture/systems/abilities.md) · [status-effects](architecture/systems/status-effects.md) · [triggers](architecture/systems/triggers.md) · [items-inventory](architecture/systems/items-inventory.md) · [progression](architecture/systems/progression.md) · [enemy-ai](architecture/systems/enemy-ai.md) · [movement](architecture/systems/movement.md) · [match-director](architecture/systems/match-director.md) · [rendering-animation](architecture/systems/rendering-animation.md)

**ADRs:** [0001 sim owns state](adr/0001-sim-owns-state-sync-adapter.md) · [0002 custom ECS](adr/0002-custom-ecs.md) · [0003 flat stats](adr/0003-flat-stats-growth.md) · [0004 co-op score race (superseded)](adr/0004-coop-score-race.md) · [0005 effect pipeline](adr/0005-data-driven-effect-pipeline.md) · [0006 AI FSM + BT](adr/0006-ai-fsm-and-behavior-trees.md) · [0007 code animation (superseded)](adr/0007-code-driven-animation.md) · [0008 team XP](adr/0008-team-xp-level-scaled-abilities.md) · [0009 MOBA collision](adr/0009-moba-collision-no-physics.md) · [0010 input channel](adr/0010-colyseus-input-channel.md) · [0011 commands on the input channel](adr/0011-commands-on-input-channel.md) · [0012 skinned animation](adr/0012-skinned-skeletal-animation.md) · [0013 four teams, team score race](adr/0013-four-teams-team-score-race.md)

## Labels used in the docs

- **draft**: a value or rule invented to make the design concrete. The owner may change it.
- **my call**: an architectural default chosen without an explicit owner decision. Override it with an ADR.
- **verify**: depends on a third-party API (Colyseus, Three.js). Check the current docs before implementing.
- Code blocks are **illustrative TypeScript sketches**, not final code.

## Glossary

| Term | Meaning |
|---|---|
| **Entity** | A numeric id. Has no behaviour or data of its own. |
| **Component** | A plain data record attached to an entity (`Position`, `Health`). No methods. |
| **System** | A function that runs once per tick in a fixed **phase** and reads/writes components. |
| **Tick** | One fixed simulation step (20 Hz = 50 ms). All sim time is measured in integer ticks. |
| **Phase** | An ordered slot in the tick pipeline (`intents`, `ai`, `casting`, …). |
| **Intent** | A command a unit wants to perform (`move`, `cast`, `attack`, `buyItem`). Players and AI produce the same intents. |
| **Effect** | An atomic gameplay action described in data (`damage`, `heal`, `applyStatus`, `spawnProjectile`…). |
| **Trigger** | A data rule "when X happens to this unit, run effects Y" (`onAttackHit`, `onKill`…). |
| **Modifier** | A stat change `{stat, op, value, source}` from a level, item, status or scaling. |
| **Status** | A timed (or permanent) effect on a unit: modifiers, crowd-control tags, periodic effects, triggers. Covers buffs and debuffs. |
| **Scalar** | A data formula for a number: `base + perLevel × level + Σ ratio × stat`, optionally clamped. There are no ability ranks. |
| **Team** | One of the 4 teams of 3 players in a match. Each team has its own arena, XP pool, team level and team score. |
| **Team level** | The uncapped level shared by the 3 heroes of one team, fed by that team's XP. |
| **Chunk** | One group of creeps released within a wave; a wave is an ordered list of chunks. |
| **Zone** | A region of the map: one arena per team, plus the PvP arena. Units only interact within their own zone. |
