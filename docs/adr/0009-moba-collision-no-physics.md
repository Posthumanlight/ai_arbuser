# ADR 0009: MOBA-style collision with no physics and no pushing

**Status:** accepted (owner decision, 2026-11-26)

## Context
M1 shipped mass-weighted circle pushout, so heavier units shoved lighter ones. The owner wants collision "like in every MOBA": units have bodies and never overlap, but there is no physics simulation, no mass and no pushing.

## Decision
- A unit has a **radius only** (no mass).
- **Only the mover is resolved.** Each tick, a moving unit's step:
  1. is slid out of the zone edge, pillars and other units (three resolution passes);
  2. is **cancelled** (the unit stays where it was) if it would still overlap anything.

  Other units are never displaced, so a valid world stays valid by construction.
- **Avoidance, not force:** steering sidesteps units ahead, always passing on the right so two units don't dance.
- **Blocked destination:** if a unit makes no progress for 8 ticks within 2 units of its final point, it stops there.
- **Static obstacles** (pillars) are map data, baked into the nav grid with the unit clearance, so paths route around them.
- **Spawning** on an occupied spot moves the new unit to the nearest free spot (deterministic ring search).
- Forced motion (dashes, knockbacks) is the only future way one unit moves another. It is a gameplay effect, not physics.

## Consequences
- **+** Deterministic, cheap and predictable for players: no shoving and no jitter from mass fights.
- **+** Bodies can block other units (players and creeps can wall each other off). This is a deliberate MOBA trait.
- **−** A unit standing in a narrow gap blocks it. The planned occupancy grid (movement.md layer 1) will route others around.
- **−** Bigger units, such as bosses, need nav grids built for their radius (today the grid is built for `navClearance` = 0.5, and the registry rejects larger units).

## Amended 2026-11-28
Owner decision: full encirclement can trap a hero by design. Combat (killing the blockers) is the way out. Revisit if playtests show soft-locks.
