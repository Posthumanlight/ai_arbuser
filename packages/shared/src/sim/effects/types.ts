import type { DamageType } from '../../data/combat';
import type { Scalar } from '../../data/scalar';
import type { AbilitySlot } from '../abilities/types';
import type { TargetFilter, TargetSelector } from '../targeting/types';

/** Effect `damage`: one hit through DamageService. `isAttack` enables crits (auto-attacks). */
export interface DamageEffect {
  readonly type: 'damage';
  readonly amount: Scalar;
  readonly damageType: DamageType;
  readonly isAttack?: boolean;
}

/** Effect `heal`: restore HP (through HealService) to `ctx.target` (default) or `ctx.source`. */
export interface HealEffect {
  readonly type: 'heal';
  readonly amount: Scalar;
  readonly to?: 'target' | 'source';
}

/** Effect `spawnProjectile`: a straight skillshot that runs `onHit` on the first unit passing `filter`. */
export interface SpawnProjectileEffect {
  readonly type: 'spawnProjectile';
  readonly speed: number;
  readonly radius: number;
  readonly range: Scalar;
  readonly visual: string;
  readonly filter: TargetFilter;
  readonly onHit: readonly EffectDef[];
}

/** Effect `applyStatus`: put a status on `ctx.target` (default) or on `ctx.source` (status-effects.md). */
export interface ApplyStatusEffect {
  readonly type: 'applyStatus';
  readonly status: string;
  readonly to?: 'target' | 'source';
}

/**
 * What started an effect chain step: an ability, an auto-attack, a trigger, a status pulse, a held item, a
 * vampirism heal, or a unit's innate passive (`UnitDef.passives`, applied at spawn).
 */
export type OriginKind = 'ability' | 'attack' | 'trigger' | 'status' | 'item' | 'vamp' | 'passive';

/** Effect `select`: run `effects` once per selected unit (with that unit as the target). */
export interface SelectEffect {
  readonly type: 'select';
  readonly selector: TargetSelector;
  readonly effects: readonly EffectDef[];
}

/**
 * Effect `reduceCooldown`: the slot's cooldown on `ctx.source` ends `seconds` sooner, never before now
 * (`readyAt = max(now, readyAt − ticks)`); a slot that is already ready is left alone.
 */
export interface ReduceCooldownEffect {
  readonly type: 'reduceCooldown';
  readonly slot: AbilitySlot;
  readonly seconds: number;
}

/** Effect `removeStatus`: removes one instance of `status` from `ctx.target` (default) or `ctx.source` (consumes it). */
export interface RemoveStatusEffect {
  readonly type: 'removeStatus';
  readonly status: string;
  readonly to?: 'target' | 'source';
}

/** Effect `resetAttack`: the source's swing in progress ends and its next swing may start at once. */
export interface ResetAttackEffect {
  readonly type: 'resetAttack';
}

/**
 * Effect `dash`: forced motion of `ctx.source` toward `ctx.point`, clamped to `range`, at `speed` units/s
 * (movement.md, forced motion). Pillars and the zone edge stop it; units do not (a dashing unit is phasing).
 * Every unit passing `filter` whose body the swept path touches runs `onPass` once, as the target. `width`
 * is the full width of the swept rectangle (the `line` shape's width): a unit is touched when its body
 * overlaps it. `cancelOrders`: when the dash starts, the caster's earlier movement orders (move goal,
 * attack-move, attack target) are dropped, so it stands after the dash; orders given afterwards are kept
 * and run after it.
 */
export interface DashEffect {
  readonly type: 'dash';
  readonly cancelOrders?: boolean;
  readonly range: Scalar;
  readonly speed: number;
  readonly width: number;
  readonly filter: TargetFilter;
  readonly onPass: readonly EffectDef[];
}

/**
 * Every gameplay action is data (ADR 0005). Areas and other motion kinds arrive as new union members plus
 * handlers (the handler registry is exhaustively typed).
 */
export type EffectDef =
  | DamageEffect
  | HealEffect
  | SpawnProjectileEffect
  | SelectEffect
  | ApplyStatusEffect
  | ReduceCooldownEffect
  | RemoveStatusEffect
  | ResetAttackEffect
  | DashEffect;
