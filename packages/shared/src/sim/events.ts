import type { EntityId } from '../ecs';
import type { DamageType } from '../data/combat';
import type { PlayerId } from './intents/types';
import type { AbilitySlot } from './abilities/types';
import type { CastRejection } from './abilities/validateCast';

/** Facts in the past tense, for observers (score, client VFX). Not for gameplay chains. M1 subset. */
export type SimEvent =
  | { type: 'unitSpawned'; unit: EntityId }
  | { type: 'unitDespawned'; unit: EntityId }
  | { type: 'teamLevelUp'; level: number }
  | { type: 'unitDied'; unit: EntityId; killer: EntityId | null }
  | { type: 'unitRespawned'; unit: EntityId }
  | { type: 'attackStarted'; unit: EntityId; target: EntityId }
  | { type: 'castStarted'; unit: EntityId; abilityId: string }
  | { type: 'castCompleted'; unit: EntityId; abilityId: string }
  | { type: 'castRejected'; unit: EntityId; slot: AbilitySlot; reason: CastRejection }
  | { type: 'damageDealt'; source: EntityId; target: EntityId; amount: number; damageType: DamageType; crit: boolean }
  | { type: 'intentRejected'; player: PlayerId; reason: 'noUnit' };

export interface EventSink {
  emit(e: SimEvent): void;
}

export class EventQueue implements EventSink {
  private events: SimEvent[] = [];

  emit(e: SimEvent): void {
    this.events.push(e);
  }

  /** Returns all queued events and clears the queue. */
  drain(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }
}
