# Combat: auto-attacks and the damage pipeline

> **Phase:** `combat` (`AutoAttackSystem`, `ProjectileSystem`, `AreaSystem`); damage itself is applied in `effects` via `DamageService`
> **Location:** `shared/src/sim/combat/` · **Related:** [abilities](abilities.md), [status-effects](status-effects.md), [triggers](triggers.md)

> **Status (M4):** built: melee auto-attacks (windup/recovery with fractional carry), idle auto-acquire, focus, attack-move, `DamageService` (crit on attacks, amp/reduction, armor/MR), skillshot projectiles (`firstOnRay` swept hit, stop at pillars and the zone edge), death (creeps removed, bounty XP) and a demo hero respawn (5 s, until Prep exists). *Planned:* ranged auto-attacks (homing projectiles), areas, shields, lifesteal/heal, `DamageLog`, crowd-control flags.

> **Status (M5):** `DamageService.apply(ctx, target, amount, type, isAttack, rng)` takes the effect context: `damageDealt` carries `origin` (`kind:id`) and `trace` (the whole chain, e.g. `ability:ability.arc-bolt > trigger:item.cinder-codex > status:status.cinder-burn`), `Dying` keeps the lethal hit's context (`cause`, for `onKill`), and it is the single fire point of `onDamageDealt` / `onAttackHit` / `onDamageTaken` (only when HP was removed). Bounties go through `RewardService` (XP + gold).

## Purpose
- Auto-attacks for every unit.
- Projectile and area runtime, shared by attacks and abilities.
- The **only** code path that reduces HP (`DamageService`) or restores it (`HealService`).

## Components

| Component | Data | Synced |
|---|---|---|
| `AutoAttack` | `kind: 'melee' \| 'ranged'`, `projectileVisual?`, `windupFrac` (e.g. 0.3) | `kind` |
| `AttackState` | `target?: EntityId`, `phase: 'idle' \| 'windup' \| 'recovery'`, `phaseEndsAt: number` (tick, fractional, see below) | `phase`, `target` (animation) |
| `Projectile` | `source`, `origin: {kind,id}`, `level`, `target?: EntityId` (homing) or `dir`, `speed`, `radius`, `maxDistance`, `travelled`, `pierce`, `hitSet`, `onHit: EffectDef[]` | position via `Position`; `visual` |
| `Area` | `source`, `origin`, `shape`, `activatesAt`, `expiresAt`, `interval`, `nextPulseAt`, `effects`, `filter` | shape, timings, visual |
| `ShieldInstances` | `list: { amount, expiresAt, source }[]` | sum as `Health.shield` |
| `DamageLog` | ring buffer of `{ source, amount, tick }` (bosses, heroes) | no |

## Auto-attack loop (`AutoAttackSystem`)
**As built (M4, *my calls*):**
- **Idle auto-acquire never walks:** a unit with no movement goal attacks the nearest enemy already in range. Focus (`attack` intent from a player) and attack-move do walk (a `follow` goal at 0.8 × attack range).
- **AI orders don't move the unit:** a chaser's brain keeps its movement (flow field, engagement slot) and only names the target once in range.
- **Range test:** surface distance (centre distance − both radii) ≤ `attackRange`.
- **Moving cancels the windup;** recovery can't be skipped (`readyAt` keeps the cadence), except by the `resetAttack` effect (M7): it ends a recovery and drops `readyAt` to now, so the next swing starts at the next combat phase; a windup in progress is kept.
- **Forced motion (M7):** while a unit dashes, its swings are suspended (a windup is cancelled; the target and orders are kept for after the dash).
- **Melee only;** ranged attacks will spawn homing projectiles through the same effect.

1. **Picking a target:**
   - **Players:** an `attack` intent sets the target. `attackMove` and idle auto-acquire pick the nearest valid enemy within `attackRange + acquireBonus` via `selectTargets` (DRY with abilities).
   - **AI:** its brain sets the `attack` intent.
2. **Out of range:** set a movement goal toward the target (movement handles it next tick).
3. **In range and `canAttack`:** enter `windup` for `period × windupFrac`, where `period = 1 / attackSpeed` seconds. Emit `attackStarted`.
4. **End of windup:** melee enqueues a `damage` effect `{ amount: { ratios: { attackDamage: 1 } }, damageType: 'physical', isAttack: true }`. Ranged spawns a `Projectile` carrying the same effect. Then `recovery` for the rest of the period.
5. A move intent, a stun or disarm, or a target becoming invalid during windup cancels the attack (animation cancel). Recovery can't be skipped.

**Sub-tick attack timing:** `phaseEndsAt` is a fractional tick, and leftover time carries over to the next attack, so high attack speeds don't round to whole ticks. At 3.0 attacks per second, the period is 6.67 ticks.

## Projectiles and areas
- `ProjectileSystem`: move by `speed × dt`. For collision, homing projectiles check distance to their target; skillshots test the swept circle against the spatial index (filtered by `canInteract`). On a hit, enqueue `onHit` effects with `target = hit unit`, and destroy the projectile unless pierce is left. Projectiles expire at `maxDistance`.
- `AreaSystem`: at `activatesAt` (the telegraph delay), apply `effects` to the units inside, filtered. If `interval` is set, pulse until `expiresAt`. Areas are used for telegraphed boss slams, ground zones and auras.
- Both are **spawned only by effects** (`spawnProjectile`, `spawnArea`). Attacks and abilities share them (DRY).
- **As built (M4):** a skillshot starts just outside the caster's body, sweeps each tick's step with the shared `firstOnRay` (so it can't tunnel through a body), passes allies, and stops at pillars, the zone edge or its range. A projectile is not a unit (no `Collider`/`UnitKind`); clients render it from `ProjectileView` + `Position`.

## Damage pipeline (`DamageService.apply`)

```
1. amount = evaluateScalar(effect.amount, sourceCtx)
2. if isAttack: crit roll (ctx.rng) → × critMultiplier
3. if target lacks `damageable` (invulnerable) → stop (emit nothing)
4. amount ×= (1 + source.damageAmp) × (1 − target.damageReduction)
5. mitigation:   physical → × mitigate(armor);  magic → × mitigate(magicResist);  true → none
                 mitigate(r) = r ≥ 0 ? 100 / (100 + r) : 2 − 100 / (100 − r)
6. shields absorb (soonest-expiring first) → emit shieldAbsorbed
7. hp −= remaining; DamageLog.push; emit damageDealt
8. vampirism (the source's LIVE abilityVamp / lifesteal when the damage lands, only if HP was removed):
   if ctx.trace[0].kind == 'ability'     → HealService.apply(source, dealt × abilityVamp)
   else if ctx.trace[0].kind == 'attack' → HealService.apply(source, dealt × lifesteal)
9. fire triggers: source.onDamageDealt, target.onDamageTaken, (isAttack) source.onAttackHit   → may enqueue effects
10. if hp ≤ 0 and not already dying → mark `Dying { killer: source }` (DeathSystem handles it in phase `death`)
```

- Damage types: `'physical' | 'magic' | 'true'`.
- `mitigate` is a pure function, tested in isolation.
- `HealService.apply(ctx, target, amount): number` is the only HP increaser (per-tick regeneration aside). It returns the HP actually restored and emits `healed { source, target, amount, origin, trace }`. It restores nothing (and emits nothing) for a missing or full-health target, a dead or dying one (`isAliveNow`), or an amount that is NaN, infinite, zero or negative. Heals clamp to `maxHp`.
- **Vampirism (M7):** *ability damage* means the effect chain started with an ability (the trace's root kind is `ability`), so a status pulse or trigger rooted in an ability counts. *Attack damage* likewise means the chain's root kind is `attack`: the swing itself and every on-hit proc rooted in it (Innae's Flay bonus, an item on-hit) heal by `lifesteal`, whether or not the hit has `isAttack` (which only enables crits and `onAttackHit`). The root decides, so a hit never heals by both; any other root (an item, a passive) heals by neither. A vamp heal's trace is the hit's trace plus a `vamp:abilityVamp` or `vamp:lifesteal` step. Both stats are the source's **live** values at the moment the damage lands, not the cast-time `ctx.sourceStats` snapshot (unlike crit and amp), because Ravenous scales with current missing HP and R pulses last seconds. A despawned source heals nothing (no throw), and a dead one cannot be healed. The `heal` effect (`{ type: 'heal', amount, to?: 'target' | 'source' }`) goes through the same service ([abilities](abilities.md)).
- **Kill credit:** `Dying.killer` is the last damaging **unit**. Summons credit their owner, and damage from areas and projectiles credits their `source`. Boss participation is computed from the `DamageLog` share ([match-director score](match-director.md#score)).

## Death (phase `death`, summary; rewards in [progression](progression.md))
**As built (M4):** creeps are removed through the shared `despawnUnit`; a kill by a hero-team unit grants the victim's `bounty.xp` once (overkill in one tick still dies once). Heroes get `Dead { respawnAt }` (synced), stay in the world hidden and out of every query (`isActive`), and `RespawnSystem` (phase `director`) brings them back after `RESPAWN_SECONDS` at a free spot near a spawn point, at full hp. This replaces "dead until Prep" until rounds exist.

`DeathSystem`: for each unit with `Dying`:
- emit `unitDied`
- remove statuses (except permanent ones on heroes), clear casts and attacks
- heroes get a `Dead { respawnAt }` component
- creeps and summons are destroyed

The client plays the topple animation from the event, keeping a short-lived "ghost" view.

## Events
Emits `attackStarted`, `damageDealt`, `healed`, `shieldAbsorbed`; `unitDied` (death phase).

## Extension points
- A new damage type means adding it to the union plus its mitigation rule in one function.
- On-hit effects come from **triggers** (items, passives), never by editing `AutoAttackSystem`.

## Tests
- `mitigate` table, including negative armor.
- Crit uses the seeded RNG: the same seed gives the same crit sequence.
- Shields absorb before HP and expire on time. Invulnerability blocks damage and triggers.
- Melee attack cancelled by a stun during windup deals no damage.
- High attack speed has the correct number of attacks over 10 s (fractional carry).
- Skillshot pierce hits each unit at most once.

## Open questions
- Should creeps be able to crit? (*draft: no, heroes only*)
- Should allied area effects ever hit the caster's own team (friendly fire)? (*draft: never*)
