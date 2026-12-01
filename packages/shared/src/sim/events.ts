import type { EntityId } from '../ecs';
import type { DamageType } from '../data/combat';
import type { PlayerId } from './intents/types';
import type { AbilitySlot } from './abilities/types';
import type { CastRejection } from './abilities/validateCast';

/** Facts in the past tense, for observers (score, client VFX). Not for gameplay chains. M1 subset. */
export type SimEvent =
  | { type: 'unitSpawned'; unit: EntityId }
  | { type: 'unitDespawned'; unit: EntityId }
  | { type: 'teamLevelUp'; team: string; level: number }
  /** `kind`/`defId`/`rank` describe the victim (it may be gone by the time observers run). */
  | { type: 'unitDied'; unit: EntityId; killer: EntityId | null; kind: string; defId: string; rank: 'normal' | 'elite' | 'boss' }
  | { type: 'unitRespawned'; unit: EntityId }
  | { type: 'attackStarted'; unit: EntityId; target: EntityId }
  | { type: 'castStarted'; unit: EntityId; abilityId: string }
  | { type: 'castCompleted'; unit: EntityId; abilityId: string }
  | { type: 'castRejected'; unit: EntityId; slot: AbilitySlot; reason: CastRejection }
  /** `origin` is the causing step (`ability:ability.arc-bolt`); `trace` the whole chain, root first. */
  | { type: 'damageDealt'; source: EntityId; target: EntityId; targetKind: string; amount: number; damageType: DamageType; crit: boolean; origin: string; trace: string }
  /** HP restored to `target` (never above max); `origin`/`trace` as in damageDealt (a vampirism heal ends in `vamp:abilityVamp` or `vamp:lifesteal`). */
  | { type: 'healed'; source: EntityId; target: EntityId; amount: number; origin: string; trace: string }
  | { type: 'statusApplied'; unit: EntityId; statusId: string; source: EntityId; refreshed: boolean; trace: string }
  | { type: 'statusRemoved'; unit: EntityId; statusId: string; reason: 'expired' | 'removed' | 'death' | 'despawn' }
  | { type: 'goldGained'; unit: EntityId; amount: number; reason: 'kill' | 'sell' | 'debug' | 'round' }
  | { type: 'teamWaveCleared'; team: string; round: number; secondsLeft: number; noDeaths: boolean }
  | { type: 'teamWaveFailed'; team: string; round: number; reason: 'wipe' | 'timeout' }
  | { type: 'itemBought'; unit: EntityId; itemId: string; slot: number; price: number }
  | { type: 'itemSold'; unit: EntityId; itemId: string; slot: number; refund: number }
  | { type: 'shopRejected'; unit: EntityId; reason: 'closed' | 'gold' | 'slots' | 'unknownItem' | 'emptySlot' }
  | { type: 'matchPhaseChanged'; phase: string; round: number }
  /** The match is over: team placings, best first (active teams only). */
  | { type: 'matchEnded'; placings: string[] }
  | { type: 'intentRejected'; player: PlayerId; reason: 'noUnit' };

export interface EventSink {
  emit(e: SimEvent): void;
}

export class EventQueue implements EventSink {
  private events: SimEvent[] = [];

  emit(e: SimEvent): void {
    this.events.push(e);
  }

  /** This tick's events so far, in order (observers such as ScoreSystem read them; never mutate). */
  pending(): readonly SimEvent[] {
    return this.events;
  }

  /** Returns all queued events and clears the queue. */
  drain(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }
}
