import type { World } from '../ecs';
import type { DataRegistry } from '../data/registry';
import type { CircleObstacle, ZoneId, ZoneShape } from '../data/maps/types';
import type { EventSink } from './events';
import type { QueuedIntent } from './intents/types';
import type { AiCommandQueue } from './ai/commandQueue';
import type { FlowFields } from './movement/flowField';
import type { EngagementSlots } from './movement/engagementSlots';
import type { NavGrid } from './movement/navGrid';
import type { OccupancyGrid } from './movement/occupancy';
import type { SpatialHash } from './movement/spatialHash';
import type { SimPhase } from './phases';
import type { Rng } from './rng';

export interface SimServices {
  readonly nav: NavGrid;
  readonly spatial: SpatialHash;
  /** Per-tick unit footprints on the nav grid (cost + congestion for path planning). */
  readonly occupancy: OccupancyGrid;
  /** Per-zone flow fields toward heroes (rebuilt by FlowFieldSystem). */
  readonly flow: FlowFields;
  /** Melee attackers' claimed positions around their targets. */
  readonly slots: EngagementSlots;
  /** AI decisions, drained by IntentIngestSystem next tick. */
  readonly ai: AiCommandQueue;
  readonly zones: ReadonlyMap<ZoneId, ZoneShape>;
  /** Static pillars from the map (solid for movement; already baked into `nav`). */
  readonly obstacles: readonly CircleObstacle[];
}

/** Everything a system may depend on (DIP: no globals, all injected). */
export interface SimContext {
  readonly tick: number;
  readonly dt: number;
  readonly rng: Rng;
  readonly data: DataRegistry;
  readonly events: EventSink;
  /** Intents received for this tick (validated in shape, not in rules). */
  readonly inbox: readonly QueuedIntent[];
  readonly services: SimServices;
}

export interface System {
  readonly name: string;
  readonly phase: SimPhase;
  run(world: World, ctx: SimContext): void;
}
