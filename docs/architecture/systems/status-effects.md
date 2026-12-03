# Status effects (buffs and debuffs)

> **Phase:** `status` (`StatusTickSystem`); applied in `effects` via `EffectApi.applyStatus` · **Location:** `shared/src/sim/status/`
> **Rules:** [design/progression.md](../../design/progression.md#buffs-and-debuffs-statuses)

> **Status (M5):** built: `Statuses`, `StatusService` (policies `refresh` / `independent` / `ignore`, `perSource`, flat `modifiers` with source `status:<instanceId>:<statusId>`, lifecycle hooks used by the trigger index, events `statusApplied` (with the trace, `refreshed`) / `statusRemoved` (`expired` | `removed` | `death` | `despawn`)), `StatusTickSystem` (pulse before expiry in the same tick, first pulse at +interval) and the `applyStatus` effect.
> - `applyStatus` names its recipient explicitly: `to: 'target'` (default) or `'source'`.
> - A refresh resets the expiry and keeps the pulse rhythm; the instance takes the newest applying context.
> - Pulses run with the applier as source (its stats snapshotted at application) and start a new chain at depth 0 whose trace ends in `status:<statusId>`.
> - Timed statuses never land on a unit killed earlier in the same phase (`isAliveNow`: `Dying` is deferred until the phase flushes); permanent ones (item passives) may be applied to a dead hero.
> - Hero death removes timed statuses; permanent ones stay. Despawning a unit (`despawnUnit`) removes all of them, releasing modifiers and trigger subscriptions.
>
> **Status (M7):**
> - **Dynamic modifiers:** a modifier `value` may be a `Scalar`; see [Dynamic modifiers](#dynamic-modifiers).
> - **Tags:** `untargetable` and `phasing`, folded into the synced `CcFlags { targetable, phasing }` by `CcFlagsSystem` (phase `status`, after `StatusTickSystem`); see [Crowd-control tags](#crowd-control-tags).
> - **Hero passives:** `UnitDef.passives` lists permanent statuses that `spawnUnit` applies once (trace root `passive:<unit id>`; registry: known and permanent). Death keeps them (`removeNonPermanent`), despawn removes them. Innae's P *Ravenous* (`innae.ravenous`) is the first.
>
> Statuses themselves are not synced yet (no icons); `CcFlags` is. *Planned:* `stack`/`onMaxStacks`, the other CC tags and flags, dispel, `onApply`/`onExpire`/`onRemove`.

## Purpose
One mechanism for everything that lasts over time on a unit:
- buffs, debuffs and crowd control
- auras and DoTs/HoTs
- hero passives (permanent statuses)
- item passives
- enemy difficulty scaling

## Components

| Component | Data | Synced |
|---|---|---|
| `Statuses` | `list: StatusInstance[]` (pooled) | Visible statuses only: `{ statusId, expiresAt, stacks }` |
| `Triggers` | Index of active trigger subscriptions built from statuses ([triggers](triggers.md)) | no |

```ts
interface StatusInstance {
  instanceId: number;          // unique per match; used as modifier source key
  statusId: StatusId;
  source?: EntityId;           // applier (for kill credit of DoTs, per-source stacking)
  appliedAt: number; expiresAt: number | null;   // null = permanent
  stacks: number;
  nextPulseAt: number | null;
  level: number;               // snapshot of source level (team level / spawn round) for Scalar evaluation
}
```

## StatusDef

```ts
interface StatusDef {
  id: StatusId;
  duration?: number;                      // default seconds; null/omitted + permanent:true = permanent
  permanent?: boolean;
  stacking: 'refresh' | 'stack' | 'independent' | 'ignore';
  maxStacks?: number;                     // for 'stack'
  perSource?: boolean;                    // stacks tracked per applier (e.g. two players' DoTs)
  modifiers?: { stat: StatKey; op: ModOp; value: Scalar; perStack?: boolean }[];
  tags?: StatusTag[];
  periodic?: { interval: number; effects: EffectDef[] };
  triggers?: TriggerDef[];                // see triggers.md
  onApply?: EffectDef[]; onExpire?: EffectDef[]; onRemove?: EffectDef[];
  onMaxStacks?: { effects: EffectDef[]; consume: boolean };   // 'stack' policy: fires when stacks reach maxStacks; consume → remove instance
  dispellable?: boolean;                  // default true for debuffs, false for permanent
  hidden?: boolean;                       // not synced (scaling, internal)
  priority?: number;                      // UI ordering
  visual?: { icon?: IconId; vfx?: VfxId; anim?: ClipName };   // e.g. stun → 'stun'
}
```

### Stacking policies

| Policy | Re-apply behaviour |
|---|---|
| `refresh` | One instance; reset duration (keep the longer of the remaining and new duration) |
| `stack` | One instance; `stacks = min(stacks + n, maxStacks)`; refresh duration; modifiers with `perStack` scale; on reaching `maxStacks`, enqueue `onMaxStacks.effects` (with the applying effect's `ctx`) and remove the instance if `consume` |
| `independent` | A new instance each time, each with its own timer (e.g. multiple DoTs) |
| `ignore` | If present, do nothing |

## Crowd-control tags

```ts
type StatusTag = 'stun' | 'root' | 'silence' | 'disarm' | 'taunt' | 'slow'
               | 'invulnerable' | 'untargetable' | 'unstoppable' | 'ccImmune'
               | 'buff' | 'debuff' | 'scaling' | 'passive';
```

`CcFlagsSystem` folds the tags into `CcFlags` in **one place**:

| Flag | False when |
|---|---|
| `canMove` | `stun`, `root` (forced motion still applies unless the unit is `unstoppable`) |
| `canAttack` | `stun`, `disarm` |
| `canCast` | `stun`, `silence` |
| `targetable` | `untargetable` |
| `damageable` | `invulnerable` |

- `taunt`: the AI brain/intent system forces an `attack` on the status `source`. Player heroes get their intents overridden while taunted.
- `ccImmune` (bosses, `unstoppable`): `applyStatus` **rejects** statuses tagged `stun | root | taunt`, and halves `slow` magnitudes (*draft*).

### As built (M7)
- `StatusTag = 'untargetable' | 'phasing'` (`STATUS_TAGS`; the registry rejects unknown tags). `CcFlags` (`sim/status/ccFlags.ts`) is `{ targetable, phasing }`, synced as two bools on every unit. Defaults: targetable, not phasing.
- `CcFlagsSystem` runs in phase `status` right after `StatusTickSystem` and folds every unit's held tags (a table mapped over `StatusTag`, so a tag without a fold does not compile). A status applied in `effects` therefore shows in the flags from the next tick's `status` phase; an expiry shows in the same tick.
- **Readers (one each):**
  - `targetable` → `canInteract`, through `TargetEnv.targetable(e)` (server: `worldTargetEnv`; client: `mirrorTargetEnv` over the synced flags). An untargetable unit is in no one else's selection: circle, cone, line, first-on-ray (projectiles fly past it), auto-acquire, attack orders, and creep brains (dropped on their next think). Auto-attackers drop it as a target the tick after the flag folds. A chase (`follow` goal) on it ends in the movement phase of that tick, before steering: `EngagementSlotSystem` keeps a follow only while `canFollow` (`canInteract` with any team) holds, and the client predictor ends its predicted chase on the same rule, so both stop in the same tick. The flow field does not lead creeps to an untargetable hero. Statuses already on the unit keep ticking (DoTs land), and the unit's own `self` effects still reach it.
  - `phasing` → collision: `worldEnv.neighbours` (and the client's `clientEnv`) skip phasing units, and a phasing unit sees no neighbours, so it ignores units both ways. Pillars and the zone edge still block it. The occupancy grid skips its footprint, and its own path plans ignore crowds. `CcFlagsSystem` also counts phasing units (`services.ccCounts.phasing`); while it is 0, `worldEnv` and the occupancy stamp skip the per-unit phasing lookups.
- **Forced motion folds in as phasing (M7):** a unit with `ForcedMotion` (a dash) gets `phasing: true` from the same fold, so a dash reuses the collision skip, the count and the free-spot placement below ([movement](movement.md#forced-motion-forcedmotionsystem)).
- **Phasing that ends inside others** (expiry, removal, or a dash ending; a dash already placed its unit past the bodies it ended on, along the dash: [movement](movement.md#free-spots-freespot)): in the same `CcFlagsSystem` run, only the formerly phasing unit moves, to the nearest free spot (`findFreeSpot`; ADR 0009: the mover only, nobody is pushed). A unit that dies while phasing is inactive (no collision) and is placed on a free spot when it revives.

## Dynamic modifiers
A status modifier `value` is a number or a `Scalar` (M7). A Scalar value is evaluated with the applier's level and stat snapshot (`inst.ctx`) plus the **holder's** HP state through `selfRatios: { hpFrac?, missingHpFrac? }`. Example: P *Ravenous*, `abilityVamp = { base: 0.10, selfRatios: { missingHpFrac: 0.30 } }`.
- `StatusService.apply` evaluates it once (no `Health` yet, as for a passive applied at spawn, counts as full HP) and caches the HP fraction on the instance (`lastHpFrac`; `null` for instances without dynamic modifiers).
- `StatusTickSystem` calls `StatusService.refreshDynamic(holder)` for every active holder after pulses and expiry. Only instances whose cached fraction differs from the current one are re-evaluated, via `StatService.replaceModifier` (same source `status:<instanceId>:<statusId>`, same stat and op; the unit is marked dirty only when the value changes). A refresh re-evaluates with the new applier's snapshot.
- Timing: HP lost in tick N's `effects` is re-evaluated in tick N+1's `status` phase and lands in the finals in N+1's `stats` phase; damage-time reads lag by at most that.
- The registry allows `selfRatios` only in status modifiers, and each (stat, op) at most once per status (it keys the replacement).

## Algorithm
- **Apply** (`EffectApi.applyStatus`, phase `effects`):
  1. ccImmune check, then duration (Scalar at the source's level).
  2. Apply the stacking policy.
  3. Add modifiers with source `status:<instanceId>` and mark stats and CC dirty.
  4. Register triggers.
  5. Enqueue `onApply` and emit `statusApplied` (if not hidden).
- **Tick** (`StatusTickSystem`, phase `status`): for each instance, if `nextPulseAt ≤ tick` enqueue the `periodic.effects` (ctx origin `status`, source = applier) and schedule the next pulse. If `expiresAt ≤ tick`, enqueue `onExpire` and remove it.
- **Remove** (expire, dispel or death): remove modifiers by source, unregister triggers, enqueue `onRemove`, emit `statusRemoved`, and mark dirty.
- **Death:** remove all non-permanent statuses. **PvP fight start:** remove all non-permanent statuses.

## Common statuses (shared data, `data/statuses/`)
`status.stun`, `status.root`, `status.silence`, `status.disarm`, `status.taunt`, `status.slow-{N}`, `status.haste-{N}`, `status.burn`, `status.regen`, `status.shielded` (visual only), `status.enemy-scaling` (hidden, permanent), `status.boss-enrage`, `status.duel-lock` (countdown).

## Events
Emits `statusApplied`, `statusRemoved` (non-hidden only).

## Extension points
- **New tag:** add it to `STATUS_TAGS` and to the fold table in `ccFlags.ts` (a compile error until it is there); a new flag also goes into `CcFlags` and its one reader.
- **New stacking policy:** add it to the union plus a branch in `applyStatusInstance` (exhaustive).

## Tests
- *As built (M7, `status/flags.test.ts`):* a dynamic vamp modifier is 0.10 / 0.25 / 0.40 at 100% / 50% / 0% HP; an untargetable unit is not selected by circle, cone, line or first-on-ray, not auto-acquired, ignored as an attack order and dropped by a creep brain on its next think (re-acquired once targetable); a phasing hero walks through a ring of creeps and still stops at a pillar, and others walk through it; phasing that expires inside a crowd leaves no overlap after that tick with only the phaser moved; death while phasing clears the flags and the revive lands on a free spot; flags clear on expiry.
- Each stacking policy, including `perSource`.
- Stun → no move, no attack, no cast. Root → can cast. Silence → can attack.
- A boss rejects stun and gets a halved slow.
- Periodic pulse count over the duration is exact (tick math). `onExpire` fires once.
- Dispel removes only matching dispellable tags.

## Open questions
- Should the client show **all** statuses or only those with an icon? (*draft: only those with an icon; mobile clutter*)
- Should auras (persistent area statuses around a unit) be a status with a `periodic` area or a dedicated component? (*draft: periodic `select` circle that applies a short refresh status*)
