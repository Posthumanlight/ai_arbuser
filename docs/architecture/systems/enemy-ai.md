# Enemy AI

> **Phase:** `ai` (`CreepBrainSystem`, `BossBrainSystem`, `AfkBrainSystem`) · **Location:** `shared/src/sim/ai/`
> **Rules:** [design/enemies.md](../../design/enemies.md) · **Decision:** [ADR 0006](../../adr/0006-ai-fsm-and-behavior-trees.md)
> **Status (M7):** `ChaserBrainSystem` keeps and picks targets through `canInteract` (filter: enemy heroes), so an `untargetable` hero is dropped on the creep's next think and re-acquired on the first think after it becomes targetable again; the flow field does not lead creeps to it meanwhile ([status-effects](status-effects.md#as-built-m7)).

## Purpose
Decide what AI-controlled units *want* to do. AI **only writes `Intent`s**, the same format players send ([tick-pipeline](../tick-pipeline.md#intents)). Execution, validation, cooldowns and crowd control are handled by the regular systems, so AI can't cheat and needs no special rules (DRY).

## Components

| Component | Data | Synced |
|---|---|---|
| `Brain` | `{ kind: 'creep', state, target?, stateSince, nextThinkAt }` \| `{ kind: 'boss', treeByPhase, phase, bb: Blackboard, nextThinkAt }` \| `{ kind: 'afk', mode: 'hold' \| 'aggressive', anchor }` | boss `phase` only |
| `Threat` (bosses, elites) | `table: Map<EntityId, number>` with decay | no |
| `Perception` (cached) | `nearestEnemy?`, `enemiesInAggro` count, `lastScanAt` | no |

## Shared building blocks
- **Perception:** `SpatialIndex` queries via `selectTargets` with `canInteract`. One query per think, results cached in `Perception`.
- **Target choice** (`chooseTarget`, a pure function with a policy parameter):

  | Policy | Picks |
  |---|---|
  | `nearest` | Nearest valid enemy |
  | `lowestHp` | Valid enemy with the lowest HP |
  | `threatTop` | Highest entry in the threat table |
  | `random` | Seeded random valid enemy |
  | `farthest` | Farthest valid enemy |
  | `clusterCenter` | Point with the most heroes within radius r (for AoE) |

  Taunt overrides every policy (target = the taunt status source).
- **Stickiness:** keep the current target for at least `minTargetTime` (1 s, *draft*) unless it dies, becomes invalid, leaves the leash range or a taunt applies. This prevents jitter.
- **Think budget:** `nextThinkAt = tick + interval + (entityId % interval)` to stagger decisions. Interval: creeps 4 ticks (200 ms), bosses 2 ticks. Between thinks, the last intent persists.
- **Ability use hints** on enemy ability defs:
  ```ts
  type AiUsageHint =
    | { when: 'targetInRange' }
    | { when: 'enemiesInRadius'; radius: number; min: number }
    | { when: 'selfHpBelow'; pct: number }
    | { when: 'allyHpBelow'; pct: number; radius: number }
    | { when: 'always' };
  // + targetPolicy: TargetPolicy
  ```
  A creep's brain evaluates its abilities in slot order and casts the first one that is ready and whose hint passes. Otherwise it attacks.

## Creep FSM

```mermaid
stateDiagram-v2
  [*] --> spawning
  spawning --> seeking: drop animation done (spawnTicks)
  seeking --> engaging: valid enemy within aggroRadius
  engaging --> seeking: target dead/invalid and none in aggroRadius
  engaging --> engaging: retarget (stickiness rules)
  seeking --> seeking: follow flow field toward heroes
```

| State | Intent written |
|---|---|
| `spawning` | none (`stop`) |
| `seeking` | `flow` goal: follow the occupancy-aware **wave flow field** ([movement](movement.md#3-flow-fields-for-creeps-flowfieldsystem)), so creeps route around crowds and the boss; no per-creep A* |
| `engaging` | Ability per hints → `cast`; else `attack target`. Melee creeps claim an **engagement slot** around the target ([movement](movement.md#4-engagement-slots-engagementslotsystem)); if the ring is full, retarget to a hero with free slots, or wait on the outer ring. Ranged creeps with `kite: true` keep `preferredRange` and step back if a hero is closer than `minRange` |

States are a `Record<CreepState, (unit, ctx) => Intent | null>` table. Adding a state means adding an entry (OCP within the FSM).

## Boss behavior trees

### Node set (registry, OCP)
```ts
type BtNode =
  | { type: 'sequence'; children: BtNode[] }        // run children until one fails
  | { type: 'selector'; children: BtNode[] }        // run children until one succeeds
  | { type: 'cooldown'; seconds: number; child: BtNode }   // decorator: succeeds at most once per N s
  | { type: 'chance'; p: number; child: BtNode }
  | { type: 'condition'; check: BtCondition }      // e.g. { kind: 'enemiesInRadius', radius, min }, { kind: 'hpBelow', pct }
  | { type: 'cast'; ability: AbilityId; target: TargetPolicy }   // writes cast intent; RUNNING while casting
  | { type: 'moveTo'; to: 'arenaCenter' | 'target' | { anchor: string } }
  | { type: 'attack'; target: TargetPolicy }
  | { type: 'wait'; seconds: number };
type BtStatus = 'success' | 'failure' | 'running';
```
- Node handlers: `btHandlers: { [K in BtNode['type']]: BtHandler<…> }`. They are exhaustive, just like effects.
- Running-node memory lives in `Brain.bb` (blackboard): `runningPath`, cooldown timestamps keyed by node path, and the current target. Trees are **immutable data**; per-boss state lives only in the blackboard.

### Phases
```ts
interface BossDef {
  id: BossId; stats: StatBlockDef; abilities: AbilityId[]; visual: VisualId;
  phases: { hpBelow: number; tree: BtNode; onEnter?: EffectDef[]; invulnerableFor?: number }[];  // hpBelow descending: 1.0, 0.6, 0.3
  ccImmune: true;
}
```
- `BossBrainSystem` checks `hp/maxHp` against the **next** phase threshold.
- On crossing a threshold:
  - set `phase`
  - reset the blackboard
  - apply `invulnerableFor` (a status tagged `invulnerable`)
  - enqueue `onEnter` effects (summon adds, apply enrage)
  - emit `bossPhaseChanged`

  Each phase is entered once; skipping several thresholds in one tick enters each of them in order.

**Example tree** (Siege Colossus, phase 1, *draft*):
```ts
{ type: 'selector', children: [
  { type: 'cooldown', seconds: 9, child: { type: 'sequence', children: [
      { type: 'condition', check: { kind: 'enemiesInRadius', radius: 4, min: 2 } },
      { type: 'cast', ability: 'colossus.ground-slam', target: 'clusterCenter' } ] } },
  { type: 'cooldown', seconds: 14, child: { type: 'cast', ability: 'colossus.charge', target: 'farthest' } },
  { type: 'attack', target: 'threatTop' },
]}
```

### Threat
- Damage adds `amount × threatMult`; healing an ally the boss is fighting adds `0.5 × amount` to the healer.
- Taunt sets the taunter to top threat for the duration.
- Decays by 2% per second.
- `threatTop` uses the table, falling back to `nearest`.

## AFK brain
Used for disconnected heroes, and by load-test bots:
- `hold`: stay near `anchor`, auto-attack enemies in range, never cast.
- `aggressive` (bots): attack-move toward the nearest enemy, cast unlocked abilities using simple hints.

The same code drives [load tests](../testing.md#load-tests).

## Difficulty scaling
When an enemy spawns, the spawner applies the hidden permanent status `status.enemy-scaling` with modifiers computed from round and **the team's connected players** (each team arena is scaled separately, ADR 0013) ([design/enemies.md](../../design/enemies.md#difficulty-scaling)). This reuses the stat system; the AI has no difficulty logic. Enemy ability `Scalar`s use the **spawn round** as `level`, so `perLevel` scales enemy abilities with the same evaluator as heroes.

## Events
Emits `bossPhaseChanged`. All other effects of AI decisions come from the regular systems.

## Tests
- FSM: spawn → seek → engage → retarget on death. Stickiness prevents flip-flopping between two equidistant heroes.
- A taunt forces the target. Leash range is respected.
- BT: each node type (success/failure/running), cooldown decorator timing, and the blackboard reset on phase change.
- Phase thresholds: a big hit across two thresholds enters both phases in order, and `onEnter` runs once each.
- AI never bypasses rules: a silenced boss's `cast` intent is rejected by `CastSystem` and the tree falls through to `attack`.
- Perf: 250 creeps think within budget (bench).

## Open questions
- Should creeps ever target summons or prefer heroes? (*draft: heroes first, then summons*)
- Do we want simple creep formations or flanking? (*draft: no; the flow field plus engagement slots already spread creeps around heroes*)
