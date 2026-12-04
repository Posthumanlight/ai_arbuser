# Movement, pathfinding, crowd avoidance and collision

> **Phase:** `movement` (`OccupancySystem`, `FlowFieldSystem`, `EngagementSlotSystem`, `PathSystem`, `ForcedMotionSystem`, `SteeringSystem`, `IntegrateSystem`, `CollisionSystem`, `SpatialIndexSystem`)
> **Location:** `shared/src/sim/movement/`. The pure **kernel** (`movement/kernel/`) is also used by the client `Prediction`, so it must stay pure ([networking](../networking.md#prediction-and-reconciliation)).
> **Status (M2):** all six layers below are implemented. Tuning lives in `shared/src/data/movement.ts` (`SLOT_TUNING`, `AVOIDANCE_TUNING`) and `data/units/chaser.ts`; the occupancy costs (`occupancy.ts`) and path budget/cooldown (`systems/pathSystem.ts`) are still module constants (*to move into data later*).
> **Status (M7): phasing** (`CcFlags.phasing`, from a status tag; [status-effects](status-effects.md#as-built-m7)) ignores unit collision both ways. `worldEnv.neighbours` returns no neighbours for a phasing unit and never lists one, so avoidance and `resolveStep` skip it; pillars and the zone edge still block. The occupancy grid skips phasing footprints, and a phasing unit's own path plan ignores crowd cost and congestion. The spatial hash still holds phasing units (it is also the targeting broadphase). When phasing ends, `CcFlagsSystem` moves only the formerly phasing unit to the nearest free spot (`findFreeSpot`), so the no-overlap guarantee holds again from that tick (ADR 0009: mover only). The flow field ignores untargetable heroes as sources. The phasing lookups run only while `services.ccCounts.phasing > 0` (counted by `CcFlagsSystem`). `EngagementSlotSystem` ends a `follow` goal whose target fails `canFollow` (dead, untargetable, other zone), before steering.
> **Status (M7): forced motion** (the `dash` effect) is built; see [Forced motion](#forced-motion-forcedmotionsystem). A dashing unit counts as phasing, so it reuses the rules above (collision skip both ways). A dash that ends inside units places its unit past them along the dash ([free spots](#free-spots-freespot)).

## Purpose
Move heroes and enemies around the 2D arena plane so that **no two units occupy the same spot**:
- Units **collide**.
- Units **path around each other**, so they don't grind against blockers.
- Units **spread out** around a target instead of stacking on one point.

Movement also provides the single `SpatialIndex` used by every proximity query (DRY).

The demo arena has 30 static pillars (map data, baked into the nav grid). Beyond those, the **units themselves are the obstacles**, so pathfinding and avoidance are required from day one.

## Layers (from strategic to physical)

| Layer | Problem it solves | Used by |
|---|---|---|
| 1. **Occupancy cost grid** | Where units currently stand (soft cost, not hard blocking) | A*, flow fields |
| 2. **A\*** on the nav grid + occupancy | Route a hero around crowds and bosses to a clicked point | Heroes (`moveTo`, `follow`) |
| 3. **Flow field** + occupancy | Route hundreds of creeps toward heroes around each other and the boss, without per-creep A* | Creeps, AI seeking |
| 4. **Engagement slots** | Spread melee attackers on a ring around their target, instead of all aiming at its centre | Melee creeps, melee heroes |
| 5. **Local avoidance** (steering) | Moving units sidestep each other before touching | Everyone |
| 6. **Collision resolution** | A hard guarantee of no overlap | Everyone |

**Kernel.** `kernel/` holds the pure functions (`env.ts` `MovementEnv` + `NeighbourBuf`/`NeighbourFill`, `steer.ts`, `avoid.ts`, `resolve.ts`, `integrate.ts`, `goals.ts`) and `worldEnv.ts`, the server's `MovementEnv` over the ECS world. The systems only read/write components and call the kernel; the client prediction supplies its own env (`clientEnv.ts`) to the same functions.

Each layer is its own system (SRP). Layers 1–4 sit behind the `Navigation` interface, so callers just ask for "the next waypoint" (DIP).

## Components

| Component | Data | Synced |
|---|---|---|
| `Position`, `Facing` | see [ecs](../ecs.md#component-catalogue) | yes |
| `Motion` | `vx, vy` (current velocity), `goal: MoveGoal \| null`, `stuckTicks` | no (clients interpolate positions) |
| `Path` | `points: Float32Array`, `index`, `goalCell`, `plannedAt` | no |
| `EngagementSlot` | `target`, `angle`, `radius` | no |
| `ForcedMotion` | *As built (M7), dash only:* `fromX, fromY, toX, toY, speed, startTick, hit: EntityId[], ctx` (the cast's `EffectContext`), `def` (the `DashEffect`). *Planned:* `kind: 'dash' \| 'knockback' \| 'pull'` | no; clients get `DashView { toX, toY, speed, startTick }` while it lasts |
| `Collider` | `radius` (no mass, ADR 0009) | `radius` |
| `Steering` (tuning) | `avoidanceWeight`, `separationWeight`, `arriveRadius`, `lookAhead` | no |

```ts
type MoveGoal =
  | { kind: 'point'; x: number; y: number }                 // moveTo → A*
  | { kind: 'dir'; dx: number; dy: number }                  // joystick → direct + avoidance
  | { kind: 'follow'; target: EntityId; range: number }      // attack/cast approach → A* (heroes) / slot (melee)
  | { kind: 'flow' };                                        // creeps seeking → flow field
```
`IntentIngestSystem` and the AI translate intents into a `MoveGoal`. Combat and casting set a `follow` goal when the target is out of range.

## Map representation

```ts
interface ArenaMap {                         // data/maps/arena.ts — shared by server, predictor, renderer
  cellSize: number;                          // 0.5 units (draft)
  zones: { id: ZoneId; shape: ConvexShape; spawnPoints: Record<string, Vec2> }[];   // 'arena1'…'arena4' (one per team, same layout), 'pvp'
  blocked?: CellRect[];                      // static obstacles — none in v1, supported for later
}
interface Navigation {
  nextWaypoint(unit: EntityId, out: Vec2): boolean;   // false = no goal / arrived
  requestPath(unit: EntityId, goal: Vec2): void;      // queued, budgeted
}
```
- **NavGrid:** a static walkable mask (inside the zone shape, minus `blocked`) plus a zone id per cell. About 80×80 cells per team arena (4 instances of one layout) and a small grid for the PvP arena.
- The floor and boundary meshes are generated from the same map data (DRY).

## Algorithms

### 1. Occupancy cost grid (`OccupancySystem`)
- At the start of `movement`, the grid is rebuilt from the previous tick's spatial index.
- Each unit stamps its footprint (`radius + clearance`) into a `Float32Array` cost layer:

  | Unit | Cost |
  |---|---|
  | Stationary unit | `occupiedCost` (high) |
  | Moving unit | `movingCost` (low: it will probably move away) |
  | Boss | `blockedCost` (effectively impassable) |

- A unit ignores its own stamp. Allies and enemies use the same costs (*draft*).
- Cost is O(units × footprint cells), well under 1 ms.

### 2. A* for heroes (`PathSystem`)
- 8-neighbour moves with no corner cutting and an octile heuristic. Cell cost = `1 + occupancy`. The path is smoothed by line-of-sight string-pulling (a cell counts as "clear" below a cost threshold).
- **Replan triggers:** the goal cell changes; the next segment's occupancy rises above the threshold (a crowd formed ahead); `stuckTicks > 6`; or every 10 ticks while a `follow` target moves.
- **Budget:** at most 8 path requests per tick (FIFO queue, with heroes prioritised over summons). A waiting unit steers straight toward its goal using avoidance.
- `moveDir` (joystick) skips A*: the player steers directly, and avoidance plus collision handle contact.

### 3. Flow fields for creeps (`FlowFieldSystem`)
- One field per zone: a multi-source Dijkstra from every living hero's cell, using cell cost = `1 + occupancy`. Every cell gets a direction toward the cheapest neighbour.
- Rebuilt every 5 ticks (*draft*), staggered between zones. O(cells), so it's cheap.
- Creeps sample their cell's direction (bilinear blend with neighbours to avoid zig-zag). Because the cost includes occupancy, creeps naturally **flow around** a clump and **surround** heroes instead of queuing behind each other.

### 4. Engagement slots (`EngagementSlotSystem`)
- Every potential melee target has a ring of slots at `targetRadius + attackerRadius + attackRange × 0.8`, spaced by attacker diameter.
- A melee unit that engages a target **claims the nearest free slot**. Its `follow` goal becomes the slot position, not the target's centre.
- When a ring is full, extra attackers wait on an outer ring, or the AI retargets ([enemy-ai](enemy-ai.md)).
- Slots are recomputed when the target moves more than 1 unit, and released on death or disengage.
- Ranged units don't use slots; they hold `preferredRange` and rely on avoidance.

### 5. Steering with local avoidance (`SteeringSystem`)
```
desired   = dirTo(navigation.nextWaypoint) × moveSpeed      // or joystick dir / flow dir
avoid     = predictiveAvoidance(neighbours, lookAhead)       // time-to-collision; steer to the side with more room
separate  = separation(neighbours within radius sum + margin)
velocity  = clampLength(desired + avoid × avoidanceWeight + separate × separationWeight, moveSpeed)
arrive: scale down inside arriveRadius;   if !canMove: velocity = 0
```
- Neighbours come from `SpatialIndex.queryCircle` (same zone only).
- **Predictive avoidance** (simplified velocity-obstacle approach): for each neighbour whose predicted closest approach within `lookAhead` (0.5 s) is less than the radius sum, push sideways, perpendicular to the relative velocity. Use a consistent side preference (right-hand rule) so two units don't dance.
- Heroes get no acceleration (responsiveness). Creeps lerp velocity by 0.5 for softer crowd motion.
- `stuckTicks` counts ticks with < 20% of desired displacement. It triggers a replan or a slot change.

### Forced motion (`ForcedMotionSystem`)
- Dashes, knockbacks and pulls ignore steering and `root` and stop at the zone boundary and at pillars. Units never stop them: the moved unit phases through units, and when the motion ends inside units it alone moves off them, to the free spot that continues along the motion past those bodies, else the nearest free spot (ADR 0009: nobody is pushed).
- `unstoppable` units ignore enemy-applied forced motion (*planned*).
- **Relocation rule.** Any code that places a living unit somewhere else (revive placement, zone moves, a start placement) calls `endForcedMotion` (`reviveHero` does), so an in-flight dash never carries on from the new spot. Today only `reviveHero`, `CcFlagsSystem`'s free-spot placement when phasing ends, and `ForcedMotionSystem`'s dash-end placement (right before its own `endForcedMotion`) move a unit that already exists; `startMatch` and sandbox joins spawn new units.
- `passThrough` effects are applied once per unit crossed (`hit` list). `onArrive` effects are enqueued at the end (*planned*).

**As built (M7): the dash.**
- **Start.** The `dash` effect (`{ range: Scalar, speed, width, filter, onPass }`, [abilities](abilities.md)) resolves in `effects`. It aims from the source toward `ctx.point`, clamped to `range` (the shared Scalar evaluator). It adds `ForcedMotion` and the synced `DashView`, and turns the unit to face the dash. No point, a dead or dying source, or a point on the source itself starts nothing: such a dash is over at once and hits nothing. A new dash replaces the current one.
  - **`cancelOrders`** (optional flag on the effect, Innae's Q sets it). When the dash starts (the effect resolves; not for a dash that starts nothing), `dropOrders` (`combat/autoAttack.ts`: `stopMoving` + `cancelAttack`) removes the caster's move goal, attack-move and attack target/chase, so it stands after the dash. A cast `ActionView` survives (only an attack action is cleared). Orders given afterwards, during the dash, are kept and run after it. `dropOrders` also records the tick in the synced, durable `OrderView.droppedAt` so the own-hero predictor does the same ([networking](../networking.md#prediction-and-reconciliation)).
- **Lead tick.** The first step is at `startTick = tick + DASH_LEAD_TICKS` (2). `CcFlagsSystem` folds "has `ForcedMotion`" into `CcFlags.phasing`, next to the status tags. That fold runs in the next tick's `status` phase, after that tick's `movement`, so the first step waits one tick. As a result:
  - every step is taken while the unit already phases, so the two-way collision skip and the `ccCounts.phasing` guard apply
  - the end always sees phasing go true → false, even for a one-step dash, so `CcFlagsSystem`'s free-spot check runs (a safety net for units that stepped into it the same tick; the dash has already placed its unit, see **End**)
- **Each tick** (`movement`, after `PathSystem`, before `SteeringSystem`), the pure kernel `stepDash` (`movement/kernel/dash.ts`, shared with the client predictor) moves the unit by at most `speed × dt` toward the point. It lands exactly on the point when the point is within reach.
  - It checks static geometry only. The first pillar or zone edge the body would touch ends the dash in contact with it.
  - The units touched by the swept segment (old → new position) are selected with `selectTargets` using a `line` shape `width` wide (full width; a unit counts when its body overlaps it) and the dash's `filter`. `canInteract` applies, so allies (with an enemy filter), units in other zones, dead units and untargetable units are excluded.
  - `onPass` runs once per selected unit, with that unit as the target; the `hit` list dedupes. Its context is the dash's cast context, as for a projectile's `onHit`, so the trace root stays `ability` and vampirism, crits and item procs are the ability's.
- **While it lasts:**
  - `SteeringSystem` gives the unit no velocity, but its move goal is kept. A move order given during the dash replaces the goal and waits too.
  - `PathSystem` holds its path requests.
  - `AutoAttackSystem` suspends swings: a windup is cancelled, and the target and orders are kept.
  - `CastSystem` rejects casts as `busy`.
- **End.** It ends on arrival, on contact with a pillar or the edge, or on death (`DeathSystem` removes it).
  - On arrival or contact, a unit that ends inside other units is placed by `findFreeSpot` with the dash direction (`to − from`): past the bodies it ends on, along the dash, touching the far one ([free spots](#free-spots-freespot)). A Q tapped onto an enemy (aim assist aims at its centre) therefore lands on the enemy's far side, whichever way she dashed, and so does a range-clamped dash that stops short of the centre. The placement still runs while the unit phases, so it uses a `worldEnv` with `solidSelf` (the unit sees the solid units around it); other phasing units are ignored as usual.
  - The own-hero predictor does the same at the predicted end (`HeroStepper.placeAfterDash`: the shared `freeSpot` over the mirrored units, a `clientEnv` with `solidSelf`, the dash direction from its facing), so the rendered hero lands there with the dash instead of being pulled there by a correction ([networking](../networking.md#prediction-and-reconciliation)).
  - `endForcedMotion` removes `ForcedMotion` and `DashView` and re-requests a path for a kept `point`/`follow` goal from where the unit stands. Steering resumes the next tick. A dash ended by death places nothing (the revive places the unit).
- **Determinism.** The state hash includes `ForcedMotion` (target, start tick, speed, hit list).

### Free spots (`freeSpot`)
`freeSpot(env, at, radius, zone, self, dir?)` (`movement/kernel/freeSpot.ts`, pure over a `MovementEnv`, exported for the client) finds where a unit overlaps nothing: no unit, pillar or zone edge. `findFreeSpot` (`sim/spawn`) rebuilds the spatial index and calls it. Callers: spawns, `reviveHero`, `CcFlagsSystem` when phasing ends (no direction), and the dash end (with the dash direction, server and client).
1. The start, clamped into the zone, is kept when it is free.
2. **Preferred direction** (`dir`, a dash's heading): the unit continues along `dir` past the bodies it overlaps. Each pass jumps to where it leaves the farthest body it overlaps, touching that body's far surface; at most 4 bodies in a row. If that spot is inside the zone and free (pillars included), it wins. So a dash onto a unit ends beyond it, never back toward where it came from.
3. Otherwise the deterministic ring search (0.25 steps, 60 rings, 16 angles per ring) returns the first free candidate. With `dir`, each ring is searched from `dir` outward, alternating sides (+ first): 0, +1, −1, … +8 steps. Without `dir`, from angle 0 (+x) counter-clockwise, as before. No free candidate: the clamped start.

### 6. Integration and collision
- `IntegrateSystem`: `pos += velocity × dt`, then clamp to the zone shape and walkable cells (wall sliding). Facing turns toward the velocity or the attack/cast target.
- **Move resolution (MOBA-style, no physics: [ADR 0009](../../adr/0009-moba-collision-no-physics.md)):** only the **mover** is adjusted.
  1. Its step is slid out of the zone edge, static pillars and other units (3 passes).
  2. If it would still overlap anything, the step is cancelled and the unit stays put.

  Nobody is ever pushed, and there is no mass, so overlap is impossible by construction. A unit whose destination is occupied stops nearby (the no-progress rule in steering).
- **Zone rule:** units only collide with units in the same zone (team-arena and PvP isolation).

### Spatial index (`SpatialIndexSystem`)
- A uniform hash grid (2-unit buckets). It is **rebuilt once per tick** at the end of the movement phase.
- API (allocation-free, callers pass an output array):
  ```ts
  interface SpatialIndex {
    queryCircle(x: number, y: number, r: number, out: EntityId[]): number;   // returns count
    querySegment(ax: number, ay: number, bx: number, by: number, width: number, out: EntityId[]): number;
  }
  ```
- Used by occupancy, avoidance, collision, selectors ([abilities](abilities.md)), projectiles, AI perception, the gold share radius and auto-acquire.
- Entities moved later in the same tick are slightly stale until the next tick. That is acceptable at 50 ms. (Forced motion steps in `movement`, before steering, so it reads the fresh index.)

## Prediction note
The client `Prediction` runs the same kernel (steering, avoidance, collision) for the own hero against mirrored neighbours. Results can differ slightly from the server; `SimReconciler` corrects small errors smoothly ([networking](../networking.md#prediction-and-reconciliation)). Joystick movement (no A*) predicts most accurately, which suits mobile, the primary platform.

## Performance
**Measured (M2, `npm run bench`, 5 heroes + 100 chasers on `ARENA_MAP`, 3 runs):** movement phase p95 1.68 / 1.73 / 1.70 ms (mean about 1.05–1.09 ms), against the ≤ 2 ms target. Flow-field rebuild benches live next to it (`__bench__/flowField.bench.ts`). Flow fields use a Dial bucket queue with integer costs, a zone bounding box, demand gating and 5-tick staggered rebuilds; A* replans are limited to 8 per tick with a 20-tick cooldown.

**Budget to re-derive (ADR 0013).** A room now hosts 12 heroes and 4 team arenas; chunked waves cap creeps alive at 40 per arena (*draft*), so the per-room worst case is about 12 heroes + 160 creeps spread over 4 zones (flow fields, occupancy and spatial queries are already per zone). Measured (M6, `room.bench.ts`, 12 heroes + 160 chasers fighting in 4 arenas): movement mean 1.75 ms, p95 3.6 ms; the whole step mean 2.8 ms, p95 4.6 ms (report only).

**Original budget (*draft*, one team).** With 5 heroes and 250 creeps, the whole movement phase must take ≤ 2 ms p95 on the server (not yet measured at 250):
- occupancy < 0.3 ms
- one flow field < 0.5 ms
- A* ≤ 8 requests × 0.1 ms
- avoidance and collision < 0.8 ms

Covered by the sim benchmark ([testing](../testing.md#perf-benchmark)).

**Occupancy values:** a stationary unit stamps 8, a moving unit 1; a cell at 6 or more counts as congested (start/goal cells are exempt). Chasers think every `BrainDef.thinkInterval` ticks at `entity % interval`; engagement radius is 3 (`data/units/chaser.ts`).

## Extension points
- **Static obstacles** (post-v1): add `blocked` cells in map data. A*, flow fields and clamping already respect them, so no code changes.
- **New goal kind:** a `MoveGoal` member plus its direction function.
- **Avoidance model:** swap `predictiveAvoidance` for full RVO2 behind the same steering function if crowds still jam.

## Tests
- A*: optimal length on fixture grids, no corner cutting, routes **around** a stationary crowd and around a boss, replans when a crowd forms on the path.
- Flow field: points toward the nearest hero. 30 creeps approaching one hero **spread around it** (angular coverage above a threshold) instead of queuing in a line.
- Engagement slots: 8 melee creeps on one hero occupy distinct slots. Overflow attackers wait or retarget. Slots are released on death.
- Avoidance: two units walking head-on pass each other without stopping. Neither does a stop-start dance (right-hand rule).
- Collision: after any tick, no two units in the same zone overlap by more than 2% of their radius sum. A boss is never displaced.
- A dash stops at the zone edge, `passThrough` hits each unit once, and a root blocks walking but not a dash. *As built (M7, `movement/dash.test.ts`):* it arrives after `ceil(dist / speed × 20)` moving ticks and is clamped to its range; it stops at a pillar or the zone edge; it ends on an occupied spot, inside a crowd or after a single step without any overlap, and only the dasher moved; it hits each enemy on the path once, never allies or untargetable units; casts during it are `busy`; steering and swings are suspended and a move order resumes after it; death ends it; the state hash includes it.
- Determinism: the same intents give the same positions (hash) across runs.
- Predictor parity: the same `moveDir` sequence with no neighbours gives the same position on client and server.

## Open questions
- Should allied heroes block each other fully? (*draft: yes, full body-blocking (ADR 0009); revisit if teammates get stuck in fights*)
- ~~Should creeps push heroes?~~ Resolved: nobody pushes. Creeps can **body-block** heroes, which is a deliberate MOBA trait.
