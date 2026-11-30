import type { DamageType } from '../../data/combat';
import type { Scalar } from '../../data/scalar';
import type { TargetFilter, TargetSelector } from '../targeting/types';

/** Effect `damage`: one hit through DamageService. `isAttack` enables crits (auto-attacks). */
export interface DamageEffect {
  readonly type: 'damage';
  readonly amount: Scalar;
  readonly damageType: DamageType;
  readonly isAttack?: boolean;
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

/** Effect `select`: run `effects` once per selected unit (with that unit as the target). */
export interface SelectEffect {
  readonly type: 'select';
  readonly selector: TargetSelector;
  readonly effects: readonly EffectDef[];
}

/**
 * Every gameplay action is data (ADR 0005). M4 implements this subset; statuses, areas and motion
 * arrive as new union members plus handlers (the handler registry is exhaustively typed).
 */
export type EffectDef = DamageEffect | SpawnProjectileEffect | SelectEffect;
