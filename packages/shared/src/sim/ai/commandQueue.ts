import type { EntityId } from '../../ecs';
import type { Intent } from '../intents/types';

/** Where AI hands its decisions to the shared ingest path (ADR 0006). */
export interface AiCommandSink {
  push(unit: EntityId, intent: Intent): void;
}

/**
 * Commands pushed during a tick, drained by IntentIngestSystem at the start of the next one
 * (one tick of latency; brains only push on change, every few ticks).
 */
export class AiCommandQueue implements AiCommandSink {
  readonly units: EntityId[] = [];
  readonly intents: Intent[] = [];

  push(unit: EntityId, intent: Intent): void {
    this.units.push(unit);
    this.intents.push(intent);
  }

  clear(): void {
    this.units.length = 0;
    this.intents.length = 0;
  }
}
