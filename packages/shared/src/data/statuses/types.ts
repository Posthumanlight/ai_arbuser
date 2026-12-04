import type { AttackStyle } from '../combat';
import type { Scalar } from '../scalar';
import type { EffectDef } from '../../sim/effects/types';
import type { ModOp } from '../../sim/stats/modifiers';
import type { StatKey } from '../../sim/stats/stats';
import type { TriggerDef } from '../../sim/triggers/types';

export type StatusId = string;

/**
 * Status tags folded into `CcFlags` (status-effects.md): `untargetable` leaves every selection;
 * `phasing` ignores unit collision both ways (pillars and zone edges still block). Extend with the fold.
 */
export const STATUS_TAGS = ['untargetable', 'phasing'] as const;
export type StatusTag = (typeof STATUS_TAGS)[number];

/** A stat change held with a status: a fixed number, or a Scalar re-evaluated as the holder's HP changes. */
export interface StatusModifierDef {
  readonly stat: StatKey;
  readonly op: ModOp;
  readonly value: number | Scalar;
}

/**
 * Re-apply behaviour (status-effects.md). `refresh`: one instance, expiry reset; `independent`: a new
 * instance each time; `ignore`: keep the existing one. `stack` arrives with its first user.
 */
export type StackingPolicy = 'refresh' | 'independent' | 'ignore';

/** Anything that lasts on a unit: buffs, debuffs, DoTs, hero and item passives (status-effects.md). */
export interface StatusDef {
  readonly id: StatusId;
  /** Player-facing name (tooltips). */
  readonly name: string;
  readonly description?: string;
  /** Seconds; required unless `permanent`. */
  readonly duration?: number;
  readonly permanent?: boolean;
  readonly stacking: StackingPolicy;
  /** Instances are tracked per applier (two players' burns don't refresh each other). */
  readonly perSource?: boolean;
  /**
   * Added while the status is held, source `status:<instanceId>:<statusId>`; each (stat, op) at most once.
   * A Scalar value is dynamic: evaluated at the applier's level and stat snapshot plus the holder's HP state
   * (`selfRatios`), and re-evaluated whenever the holder's HP fraction changes.
   */
  readonly modifiers?: readonly StatusModifierDef[];
  /** What the status does to its holder beyond stats; folded into `CcFlags` (status-effects.md). */
  readonly tags?: readonly StatusTag[];
  /** Effects every `interval` seconds after application (first pulse at +interval). */
  readonly periodic?: { readonly interval: number; readonly effects: readonly EffectDef[] };
  readonly triggers?: readonly TriggerDef[];
  /**
   * The style of the holder's basic-attack swings while the status is held (`attackStyleOf`: the first held status
   * in application order that declares one wins); a visual maps `attack.<style>` to a clip. Absent = `default`.
   */
  readonly attackStyle?: AttackStyle;
  /** Not shown to players. */
  readonly hidden?: boolean;
}
