import type { DamageType } from '../../data/combat';
import type { EffectDef, OriginKind } from '../effects/types';

/**
 * Reactive hooks (triggers.md). Each type has exactly one fire point:
 * - `onDamageDealt` / `onAttackHit` / `onDamageTaken`: DamageService
 * - `onCast`: CastSystem (on completion)
 * - `onKill`: DeathSystem (before rewards)
 */
export const TRIGGER_TYPES = ['onDamageDealt', 'onDamageTaken', 'onAttackHit', 'onKill', 'onCast'] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

/** Conditions on the event; every set field must match. `otherTeam` compares the event's other unit with the owner. */
export interface TriggerFilter {
  readonly otherTeam?: 'enemy' | 'ally';
  readonly damageType?: DamageType;
  /** The kind of the causing effect's origin (`ability` = an ability hit, not an auto-attack or a status pulse). */
  readonly originKind?: OriginKind;
  readonly isAttack?: boolean;
}

/** "When `on` happens to the owner, run `effects`" (ctx.source = owner, ctx.target = the other unit). */
export interface TriggerDef {
  readonly on: TriggerType;
  readonly filter?: TriggerFilter;
  /** Proc chance in (0, 1], rolled with the sim rng. Omitted = always. */
  readonly chance?: number;
  /** Seconds between procs, per status instance. */
  readonly internalCooldown?: number;
  readonly effects: readonly EffectDef[];
}
