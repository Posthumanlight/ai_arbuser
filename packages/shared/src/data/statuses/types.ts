import type { EffectDef } from '../../sim/effects/types';
import type { ModOp } from '../../sim/stats/modifiers';
import type { StatKey } from '../../sim/stats/stats';
import type { TriggerDef } from '../../sim/triggers/types';

export type StatusId = string;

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
  /** Added while the status is held, source `status:<instanceId>:<statusId>`. */
  readonly modifiers?: readonly { readonly stat: StatKey; readonly op: ModOp; readonly value: number }[];
  /** Effects every `interval` seconds after application (first pulse at +interval). */
  readonly periodic?: { readonly interval: number; readonly effects: readonly EffectDef[] };
  readonly triggers?: readonly TriggerDef[];
  /** Not shown to players. */
  readonly hidden?: boolean;
}
