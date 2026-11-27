import type { UnitKindId } from '../../sim/components/core';
import type { StatKey } from '../../sim/stats/stats';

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
  readonly stats: Partial<Record<StatKey, number>>;
  readonly visual: string;
  /** AI-controlled units only. */
  readonly brain?: BrainDef;
}
