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
> Not synced yet (no icons). *Planned:* `stack`/`onMaxStacks`, CC tags and `CcFlags`, dispel, Scalar modifiers, `onApply`/`onExpire`/`onRemove`.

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
- **New tag:** add it to `StatusTag` and to the `CcFlagsSystem` table if it affects a flag.
- **New stacking policy:** add it to the union plus a branch in `applyStatusInstance` (exhaustive).

## Tests
- Each stacking policy, including `perSource`.
- Stun → no move, no attack, no cast. Root → can cast. Silence → can attack.
- A boss rejects stun and gets a halved slow.
- Periodic pulse count over the duration is exact (tick math). `onExpire` fires once.
- Dispel removes only matching dispellable tags.

## Open questions
- Should the client show **all** statuses or only those with an icon? (*draft: only those with an icon; mobile clutter*)
- Should auras (persistent area statuses around a unit) be a status with a `periodic` area or a dedicated component? (*draft: periodic `select` circle that applies a short refresh status*)
