import type { World } from '../ecs';
import type { DataRegistry } from '../data/registry';
import type { CircleObstacle, ZoneId, ZoneShape } from '../data/maps/types';
import type { EventSink, SimEvent } from './events';
import type { QueuedIntent } from './intents/types';
import type { AiCommandQueue } from './ai/commandQueue';
import type { FlowFields } from './movement/flowField';
import type { EngagementSlots } from './movement/engagementSlots';
import type { NavGrid } from './movement/navGrid';
import type { OccupancyGrid } from './movement/occupancy';
import type { SpatialHash } from './movement/spatialHash';
import type { SimPhase } from './phases';
import type { StatService } from './stats/statService';
import type { ResourceService } from './resources/resourceService';
import type { DamageService } from './combat/damageService';
import type { HealService } from './combat/healService';
import type { EffectQueue } from './effects/effectQueue';
import type { TargetEnv } from './targeting/targetEnv';
import type { ProgressService } from './progression/progressService';
import type { Rng } from './rng';
import type { StatusService } from './status/statusService';
import type { TriggerIndex } from './triggers/triggerIndex';
import type { RewardService } from './economy/rewardService';
import type { ItemService } from './items/itemService';
import type { ShopRules } from './items/shopRules';
import type { ShopRequests } from './items/shopSystem';
import type { MatchService } from './match/matchService';
import type { CcFlagCounts } from './status/ccFlags';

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
  /** The only writer of final stats; consumers should type against ReadonlyStats. */
  readonly stats: StatService;
  /** The only writer of hero resources (ADR 0014): checks, pays, regenerates. */
  readonly resources: ResourceService;
  /** Effect requests waiting for the `effects` phase. */
  readonly effects: EffectQueue;
  /** The only HP increaser (regeneration aside). */
  readonly heal: HealService;
  /** The only HP reducer. */
  readonly damage: DamageService;
  /** Target selection over the world (spatial hash broadphase). */
  readonly targets: TargetEnv;
  /** Team XP and level (read it; grant through `rewards`). */
  readonly progress: ProgressService;
  /** The single entry point for XP and gold (bounties, refunds, debug). */
  readonly rewards: RewardService;
  /** The only place statuses are added and removed (buffs, DoTs, item passives). */
  readonly statuses: StatusService;
  /** Status-owned trigger subscriptions; fired by DamageService, CastSystem and DeathSystem. */
  readonly triggers: TriggerIndex;
  /** Item modifiers and passives (what holding an item means). */
  readonly items: ItemService;
  /** When the shop trades and at what refund (swapped by the match director later). */
  readonly shopRules: ShopRules;
  /** Buy/sell orders of this tick, ingested from intents. */
  readonly shopRequests: ShopRequests;
  /** The match phases (sandbox: inert). */
  readonly match: MatchService;
  /** Units per CcFlags state, counted by CcFlagsSystem: collision skips its phasing lookups while none phase. */
  readonly ccCounts: CcFlagCounts;
}

/** Everything a system may depend on (DIP: no globals, all injected). */
export interface SimContext {
  readonly tick: number;
  readonly dt: number;
  readonly rng: Rng;
  readonly data: DataRegistry;
  readonly events: EventSink;
  /** This tick's events so far (read-only, for observers such as ScoreSystem). */
  readonly eventLog: { pending(): readonly SimEvent[] };
  /** Intents received for this tick (validated in shape, not in rules). */
  readonly inbox: readonly QueuedIntent[];
  readonly services: SimServices;
}

export interface System {
  readonly name: string;
  readonly phase: SimPhase;
  run(world: World, ctx: SimContext): void;
}
