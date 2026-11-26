# ADR 0006: Finite-state machines for creeps, behavior trees for bosses; AI emits intents

**Status:** accepted (my call, confirmed with the plan)

## Context
Creeps are numerous and simple; bosses are few and scripted with phases. Both must use the same rules as heroes (abilities, cooldowns, crowd control) so balance stays consistent.

## Decision
- **Creeps** use a tiny finite-state machine (`spawning → seeking → engaging → …`) parameterised by data.
- **Bosses** use **behavior trees** defined in data, with **phases** gated by HP thresholds.
- AI never mutates the world directly. It writes the same **`Intent`** a player's input produces, and the regular systems execute it.
- AI decisions are **staggered and budgeted** (think every N ticks, spread across entities).

Details are in [enemy-ai.md](../architecture/systems/enemy-ai.md).

## Consequences
- **+** DRY: there is one execution path for players and AI. Cooldowns, crowd control and validation apply to AI automatically.
- **+** Bots for load tests and AFK heroes can reuse the AI.
- **−** Behavior trees add a small runtime. It is kept minimal and its node types are registered (OCP).
