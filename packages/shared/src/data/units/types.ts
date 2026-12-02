import type { UnitKindId } from '../../sim/components/core';
import type { AbilitySlot } from '../../sim/abilities/types';
import type { StatBlock } from '../../sim/stats/stats';
import type { Scalar } from '../scalar';
import type { StatusId } from '../statuses/types';

export interface BrainDef {
  readonly kind: 'chaser';
  /** A hero within this centre distance becomes the target. */
  readonly aggroRadius: number;
  /** A target farther than aggroRadius * leashFactor is dropped. */
  readonly leashFactor: number;
  /** Centre distance to the target below which the chaser stops following the flow field and claims an engagement slot. */
  readonly engageRadius: number;
  /** Stand-off distance (surface to surface) used when no engagement slot is available. */
  readonly followRange: number;
  /** Ticks between decisions (staggered by entity id). */
  readonly thinkInterval: number;
  /** A target is kept at least this many ticks unless it dies or leaves the leash. */
  readonly minTargetTicks: number;
}

export interface UnitDef {
  readonly id: string;
  readonly kind: UnitKindId;
  readonly radius: number;
  /** Base values, plus per-team-level growth (heroes only; ADR 0003/0008). Missing stats are 0. */
  readonly stats: { readonly base: StatBlock; readonly growth?: StatBlock };
  readonly visual: string;
  /** Display name (heroes: shown in hero select). Omitted: the id is shown. */
  readonly name?: string;
  /** Heroes only: offered in hero select (data/heroes). Order of `registry.heroes()` is data order. */
  readonly selectable?: boolean;
  /** AI-controlled units only. */
  readonly brain?: BrainDef;
  /** Auto-attack; melee only in M4 (ranged will reuse spawnProjectile). `windupFrac` of the period before the hit. */
  readonly attack?: { readonly kind: 'melee'; readonly windupFrac: number };
  /** Ability ids per castable slot (heroes). The passive slot P holds no ability: a hero passive is a status (`passives`). */
  readonly abilities?: Partial<Record<AbilitySlot, string>>;
  /**
   * Permanent statuses the unit always holds (a hero's passive, e.g. its P), applied by `spawnUnit` with trace root
   * `passive:<unit id>`. Being permanent, they survive death and revive (registry rule: known and permanent).
   */
  readonly passives?: readonly StatusId[];
  /** An optional hero-specific resource (ADR 0014); `id` names a ResourceDef. `max`/`regen` per second are Scalars of team level and stats. */
  readonly resource?: { readonly id: string; readonly max: Scalar; readonly regen?: Scalar; readonly start: 'full' | 'empty' };
  /** Score rank of an enemy (data/score.ts): elites and bosses score more. Omitted: a normal creep. */
  readonly rank?: 'elite' | 'boss';
  /** Rewards for killing this unit: team XP, and gold to the killing hero. */
  readonly bounty?: { readonly xp: number; readonly gold?: number };
}
