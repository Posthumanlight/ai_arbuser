import { defineComponent, type EntityId } from '../../ecs';
import type { StatusId } from '../../data/statuses/types';
import type { EffectContext } from '../effects/context';

/** One status on one unit (status-effects.md). */
export interface StatusInstance {
  /** Unique per match; also the modifier source key (`status:<instanceId>:<statusId>`). */
  readonly instanceId: number;
  readonly statusId: StatusId;
  /** The applier (kill credit for pulses, per-source stacking). May no longer exist. */
  readonly source: EntityId;
  readonly appliedAt: number;
  /** Tick it ends at; null = permanent. */
  expiresAt: number | null;
  /** Next periodic pulse tick; null = no periodic effects. */
  nextPulseAt: number | null;
  /** Holder HP fraction its dynamic (Scalar) modifiers were last evaluated at; null = it has none. */
  lastHpFrac: number | null;
  /** The applying context (applier stats snapshot, trace); pulses derive from it. Replaced on refresh. */
  ctx: EffectContext;
}

/** Every status a unit holds, in application order. Server only in M5 (not synced). */
export const Statuses = defineComponent<{ list: StatusInstance[] }>('statuses');
