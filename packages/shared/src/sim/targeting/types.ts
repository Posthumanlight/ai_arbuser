import type { Scalar } from '../../data/scalar';
import type { UnitKindId } from '../components/core';

/** Who a selection or an effect may touch (abilities.md). Applied with `canInteract`. */
export interface TargetFilter {
  readonly team: 'enemy' | 'ally' | 'any';
  readonly includeSelf?: boolean;
  /** Restrict to unit kinds; all kinds when omitted. */
  readonly kinds?: readonly UnitKindId[];
}

export type TargetSort = 'nearest' | 'lowestHp';

/** Data form of a selection (inside a `select` effect). Scalars are evaluated with the effect's level and source stats. */
export type TargetSelector =
  | { readonly kind: 'self' }
  | { readonly kind: 'target' }
  | {
      readonly kind: 'circle';
      readonly radius: Scalar;
      readonly center: 'source' | 'target' | 'point';
      readonly filter: TargetFilter;
      readonly max?: number;
      readonly sort?: TargetSort;
    }
  | { readonly kind: 'cone'; readonly angleDeg: number; readonly range: Scalar; readonly filter: TargetFilter; readonly max?: number; readonly sort?: TargetSort }
  | { readonly kind: 'line'; readonly length: Scalar; readonly width: number; readonly filter: TargetFilter; readonly max?: number; readonly sort?: TargetSort };
