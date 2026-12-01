# Triggers: reactive effects

> **Phase:** fired synchronously inside `effects` (and at cast/kill points) · **Location:** `shared/src/sim/triggers/`
> **Related:** [abilities](abilities.md), [status-effects](status-effects.md), [items-inventory](items-inventory.md)

> **Status (M5):** built: `TriggerIndex` (registered/unregistered by the status service), types `onDamageDealt`, `onDamageTaken`, `onAttackHit` (DamageService, only when HP was removed), `onCast` (CastSystem, on completion) and `onKill` (DeathSystem, before rewards; its effects resolve in the next tick's effects phase). Filters `otherTeam`, `damageType`, `isAttack` and **`originKind`** (the causing context's origin: `ability` | `attack` | `trigger` | `status` | `item`), `chance` (seeded rng), `internalCooldown`.
> - A fired trigger's context: source = owner (fresh stats snapshot), target = the event's other unit, trace + `trigger:<statusId>` (with the instance id, not printed).
> - Proc guard: a trigger never fires for a cause whose trace already contains its own instance.
> - Owners killed earlier in the phase don't fire (`isAliveNow`).
>
> *Planned:* `onHpBelow`, `onStatusApplied`.

## Purpose
"When X happens to this unit, run effects Y." Triggers are how passives, item passives, on-hit effects, thorns, lifesteal-like procs and boss reactions are expressed, **without editing any system**. Triggers are the gameplay-chain mechanism; events are for observers only ([tick-pipeline](../tick-pipeline.md#events)).

## Who owns triggers
Only **statuses** declare triggers. A hero passive is a permanent status, and an item passive is a permanent status granted while the item is held. There is one ownership path, so there is one lifecycle for adding, removing and stacking (DRY).

## TriggerDef

```ts
interface TriggerFilter {
  otherTeam?: 'enemy' | 'ally';
  damageType?: DamageType;
  isAttack?: boolean;
  abilityTag?: AbilityTag;              // onCast
  statusTag?: StatusTag;                // onStatusApplied
  hpPct?: number;                       // onHpBelow threshold (0..1)
}

interface TriggerDef {
  on: TriggerType;
  filter?: TriggerFilter;
  chance?: number;                      // ctx.rng
  internalCooldown?: number;            // seconds → ticks, per status instance
  effects: EffectDef[];                 // ctx.target = the "other" unit of the event, ctx.source = owner
}

type TriggerType =
  | 'onAttackHit'        // owner's auto-attack damaged someone
  | 'onDamageDealt'      // owner dealt any damage (after mitigation)
  | 'onDamageTaken'      // owner took damage
  | 'onKill'             // owner got kill credit
  | 'onCast'             // owner completed a cast (filter by ability tag)
  | 'onHpBelow'          // owner's HP crossed a threshold downward (param in filter.hpPct)
  | 'onStatusApplied';   // owner received a status (filter by tag)
```

Periodic behaviour uses `StatusDef.periodic`, and expiry uses `StatusDef.onExpire`. They're not trigger types; each concept has one home.

## Dispatch

```ts
interface TriggerIndex {          // service; maintained by the status system
  register(owner: EntityId, instanceId: number, defs: readonly TriggerDef[]): void;
  unregister(owner: EntityId, instanceId: number): void;
  fire(type: TriggerType, owner: EntityId, payload: TriggerPayload, ctx: EffectContext): void;
}
```

- Fire points (each in exactly one place):

  | Trigger | Fired in |
  |---|---|
  | `onAttackHit`, `onDamageDealt`, `onDamageTaken` | `DamageService` |
  | `onKill` | `DeathSystem` (same tick, before rewards) |
  | `onCast` | `CastSystem` on completion |
  | `onHpBelow` | `DamageService`, when HP crosses the threshold |
  | `onStatusApplied` | `applyStatus` |

- `fire` checks the filter, chance and internal cooldown, then **enqueues** the effects with `depth = ctx.depth + 1`.
- The effects phase keeps draining, so a chain resolves in the same tick.

## Recursion and proc guards
- `depth` > 4 → drop (no throw), counted in debug metrics.
- **Effects caused by a trigger don't fire the same trigger type on the same status instance** (`ctx.origin.kind === 'trigger' && origin.id === instanceId` → skip). This stops thorns-vs-thorns ping-pong.
- `internalCooldown` for strong procs. The data validator flags a trigger with `chance` 1 and no cooldown that reapplies its own status.

## Examples

**Item passive: every 3rd attack deals bonus magic damage.** A stacking status works as the counter, using `onMaxStacks` ([status-effects](status-effects.md#statusdef)):
```ts
// passive status 'item.arc-gauntlet' (permanent, granted by the item)
triggers: [{ on: 'onAttackHit', filter: { otherTeam: 'enemy' }, effects: [
  { type: 'applyStatus', status: 'item.arc-gauntlet.counter', to: 'source' },   // the counter goes on the owner
]}]

// counter status 'item.arc-gauntlet.counter'
{ stacking: 'stack', maxStacks: 3, duration: 4, hidden: true,
  onMaxStacks: { consume: true, effects: [
    { type: 'select', selector: { kind: 'target' }, effects: [
      { type: 'damage', damageType: 'magic', amount: { base: 20, perLevel: 4, ratios: { abilityPower: 0.3 } } },
    ]},
  ]} }
```
`applyStatus` names its recipient: `to: 'target'` (default, the event's other unit) or `to: 'source'` (the owner). The 3rd hit's `ctx.target` (the enemy) is carried into `onMaxStacks`.

**Boss reaction: at 30% HP, enrage once:**
```ts
triggers: [{ on: 'onHpBelow', filter: { hpPct: 0.3 }, effects: [
  { type: 'applyStatus', status: 'status.boss-enrage', to: 'source' },
]}]
```
(Boss **phases** use behavior tree phase definitions ([enemy-ai](enemy-ai.md#boss-behavior-trees)). Use a trigger only for single reactions.)

## Extension points
A new trigger type means a union member plus its single fire point plus documenting it here. Don't add trigger types that duplicate an existing `StatusDef` field.

## Tests
- Each trigger type fires exactly once per qualifying event, with the correct `ctx.target`.
- Internal cooldown and chance (seeded RNG).
- Depth guard, and no self-retrigger ping-pong between two thorns units.
- Unregister on status removal: no fire after an item is sold.

## Open questions
- Do we need `onAllyDamaged` (support passives) in v1? (*draft: no; use auras*)
