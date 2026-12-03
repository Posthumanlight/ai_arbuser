# M9 — Match map: hub, team arenas, PvP arenas; full restore after each wave

Status: planned (after M8, Innae model + animations). PvP team fights are **M10**.

## Goal
1. **A new match map with 7 zones**, each a **40×40 square with rounded corners**:
   - 4 PvE team arenas
   - 1 **hub** (general area), where teams can't attack each other
   - 2 PvP arenas

   Each zone has **12 pillars**, dense in the middle and sparse towards the edge. The arenas are identical for now; the data lets them differ later.
2. **Full restore when a team's wave is done:** dead heroes revive, HP goes to full, every cooldown is ready. **No resource is restored.**

## Owner decisions (2026-12-03)
- **Hub = Prep + waiting.**
  - Every Prep is spent in the hub with all 12 heroes (the shop is open as today).
  - A team is teleported to its arena when the wave starts, and back to the hub when its wave is done (clear, wipe or timeout).
  - Teams wait in the hub during the PvP phase.
- **PvP fights stay sequential** (match-flow.md). Both PvP arenas exist; the second is reserved. Fight logic is M10.
- **Restore on team done:** revive, full HP, cooldowns ready; the hero resource keeps its value.
- **Shape:** 40×40 with rounded corners, 12 pillars.
- **Creep spawns:** creeps spawn at the arena's spawn points, shared with heroes, as now. Planned later: random spots.

## Calls made (*my call*, *draft* numbers; the source of truth is `packages/shared/src/data/maps`)

**Shape**

| | Value |
|---|---|
| Size | 40 × 40 |
| Corner radius | 6 |

**Pillars**

| | Value |
|---|---|
| Radius | 0.8 |
| Minimum free gap between pillars | 1.8 |
| Edge walkway | 2 |
| Clear spawn plaza | r 6 |
| Inner band (r 6–13) | 8 pillars |
| Outer band (r 13 to the walkway) | 4 pillars |
| Placement | seeded |

**Zone layout** (3×3 grid, 50 apart; extents ±70)

| Zone | Centre |
|---|---|
| hub | (0, 0) |
| arena1 | (−50, −50) |
| arena2 | (50, −50) |
| arena3 | (−50, 50) |
| arena4 | (50, 50) |
| pvp1 | (−50, 0) |
| pvp2 | (50, 0) |

**Sync range:** `POS_SYNC_RANGE` = 96 (was 64): pos16 step 0.0029.

**Zone roles:** `team | hub | pvp`, with rules in data:

| Role | hostile | creeps |
|---|---|---|
| team | yes | yes |
| hub | no | no |
| pvp | yes | no |

**Restore order when a team is done:** remove the team's creeps → restore → teleport to the hub. The restore also **removes non-permanent statuses** (the duel-start rule in duels.md), so no burn ticks after a full heal.

**Other calls:**
- **Hub layout:** the same layout as the arenas, pillars included.
- **Sandbox:** one `arena` zone with the same layout.
- **Prep:** still revives anyone dead, as a safety net.
- **Interest:** a client sees only its hero's current zone.
- **Client:** renders only its own hero's zone. A zone change snaps interpolation, prediction and the camera.

## Acceptance
1. Content tests:
   - `MATCH_MAP` has 7 zones with roles: hub, arena1–4, pvp1, pvp2.
   - Each zone is the shared layout translated to its centre.
   - Zones are disjoint and inside ±`POS_SYNC_RANGE`.
2. Each arena has 12 pillars: 8 within r 13 of the centre, 4 outside it. All are inside the shape minus the walkway, none are in the plaza, the gaps are ≥ 1.8, and the layout is deterministic.
3. Every zone-shape operation lives in one module. The `roundRect` clamp, inside test and segment exit are tested; a dash stops at a rounded corner.
4. Flow fields exist only for `team`-role zones and are sized to their zone window.
5. In the hub, heroes of different teams can't target, auto-acquire or damage each other. Ally effects still work.
6. Match start: heroes are in the hub. At wave start each team is in its own arena.
7. When a team is done (clear, wipe or timeout), its heroes are in the hub:
   - alive, at full HP
   - every cooldown ready
   - resource unchanged
   - non-permanent statuses gone, permanent passives kept
8. Client:
   - rounded floors
   - only the own zone is visible
   - a teleport snaps (no slide across the map)
   - `?sandbox=1` works
9. `npm run typecheck && npm test && npm run lint && npm run e2e` green; bench reported.

## Results
*(filled at the end of M9)*
