import type { EntityId } from '../ecs';
import type { PlayerId } from './intents/types';

/** Facts in the past tense, for observers (score, client VFX). Not for gameplay chains. M1 subset. */
export type SimEvent =
  | { type: 'unitSpawned'; unit: EntityId }
  | { type: 'unitDespawned'; unit: EntityId }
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
