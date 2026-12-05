export const VERSION = '0.1.0';

export * from './ecs';
export type { Vec2 } from './math/vec2';
export { isFiniteVec } from './math/vec2';

export type { ArenaMapDef, CircleObstacle, ZoneDef, ZoneId, ZoneShape } from './data/maps/types';
export { ARENA_MAP } from './data/maps/arena';
export type { UnitDef } from './data/units/types';
export { DUMMY_UNIT } from './data/units/dummy';
export { CHASER_UNIT } from './data/units/chaser';
export { TRAINING_POST_UNIT } from './data/units/trainingPost';
export { UNIT_DEFS } from './data/units';
export { HERO_DEFS } from './data/heroes';
export { INNAE_UNIT } from './data/heroes/innae';
export { buildRegistry, type DataRegistry } from './data/registry';
export {
  CHARACTER_VISUAL_ID,
  DEFAULT_BLEND,
  DEFAULT_TURN_TIME,
  SKELETON_FAMILIES,
  VISUAL_DEFS,
  blendFor,
  characterModelPath,
  visualDef,
  type ActionKey,
  type BlendParams,
  type CastableSlot,
  type ClipMeta,
  type ClipRole,
  type PlaceholderVisual,
  type SkeletonFamily,
  type SkeletonFamilyDef,
  type SkinnedVisual,
  type VisualDef,
} from './data/visuals';

export * from './sim/components/core';
export { SYNCED_COMPONENTS } from './sim/components/synced';
export type { SimContext, SimServices, System } from './sim/context';
export type { EventSink, SimEvent } from './sim/events';
export type { Intent, PlayerIntent, PlayerId, QueuedIntent } from './sim/intents/types';
export { DT, SIM_PHASES, TICK_RATE, secondsToTicks, type SimPhase } from './sim/phases';
export { createRng, type Rng } from './sim/rng';
export { STAT_KEYS, statIndex, type StatBlock, type StatKey } from './sim/stats/stats';
export { computeStat } from './sim/stats/computeStat';
export type { Modifier, ModOp } from './sim/stats/modifiers';
export { TeamProgress } from './sim/progression/teamProgress';
export { ProgressService } from './sim/progression/progressService';
export { PROGRESSION, xpToNext } from './data/progression';
export { StatService, type LevelSource, type ReadonlyStats, type StatBreakdown } from './sim/stats/statService';
export { STAT_CLAMPS, type StatClamp } from './data/stats';
export { evaluateScalar, SELF_RATIO_KEYS, type Scalar, type SelfRatioKey, type SelfState } from './data/scalar';
export { ATTACK_STYLES, attackStyleIndex, EFFECT_BUDGET_PER_TICK, EFFECT_DEPTH_LIMIT, RESPAWN_SECONDS, type AttackStyle, type DamageType } from './data/combat';
export { ABILITY_DEFS } from './data/abilities';
export { ARC_BOLT } from './data/abilities/arcBolt';
export { ECONOMY } from './data/economy';
export { HERO_TEAMS, TEAM_SIZE, isHeroTeam, teamArena, type HeroTeamId } from './data/teams';
export { MATCH_LAYOUT, MATCH_MAP, buildMatchMap } from './data/maps/match';
export { ROUNDS, type ChunkDef, type ChunkGroup, type RoundDef } from './data/rounds';
export { WAVES } from './data/waves';
export { SCALING } from './data/scaling';
export { SCORE } from './data/score';
export { BOSS_PLACEHOLDER_UNIT } from './data/units/bossPlaceholder';
export { DEFAULT_HERO_ID } from './data/teams';
export { MatchState, type MatchPhase } from './sim/match/matchState';
export { TeamWave, WaveMember, type WaveOutcome } from './sim/match/teamWave';
export { MatchService, type MatchRosters, type RosterEntry } from './sim/match/matchService';
export { Score, TeamScore } from './sim/match/score';
export { rankTeams, type TeamStanding } from './sim/match/rankTeams';
export { ITEM_DEFS } from './data/items';
export type { ItemDef, ItemId } from './data/items/types';
export { STATUS_DEFS } from './data/statuses';
export { STATUS_TAGS, type StackingPolicy, type StatusDef, type StatusId, type StatusModifierDef, type StatusTag } from './data/statuses/types';
export { Statuses, type StatusInstance } from './sim/status/statuses';
export { CcFlags, defaultCcFlags, type CcFlagsData } from './sim/status/ccFlags';
export { StatusService, statusModSource, type StatusRemoveReason } from './sim/status/statusService';
export { Wallet } from './sim/economy/wallet';
export { emptyInventory, getSlot, Inventory, INVENTORY_SYNC_FIELDS, inventorySlots, isSlotIndex, SLOT_KEYS, type InventoryData } from './sim/items/inventory';
export { resolvePurchase, type PurchasePlan } from './sim/items/resolvePurchase';
export { alwaysOpenShop, type ShopRules } from './sim/items/shopRules';
export { itemModSource, ItemService } from './sim/items/itemService';
export type { ShopRejection } from './sim/items/shopSystem';
export { RewardService, type GoldReason } from './sim/economy/rewardService';
export { TriggerIndex, type TriggerFirer, type TriggerInfo } from './sim/triggers/triggerIndex';
export { TRIGGER_TYPES, type TriggerDef, type TriggerFilter, type TriggerType } from './sim/triggers/types';
export { mitigate } from './sim/combat/mitigate';
export { DamageService } from './sim/combat/damageService';
export { HealService } from './sim/combat/healService';
export { EffectQueue, type EffectRequest } from './sim/effects/effectQueue';
export { createEffectContext, deriveContext, formatOrigin, formatTrace, type EffectContext, type TraceStep } from './sim/effects/context';
export type { TargetFilter, TargetSelector, TargetSort } from './sim/targeting/types';
export type { Seeker, TargetEnv } from './sim/targeting/targetEnv';
export { canFollow, canInteract } from './sim/targeting/canInteract';
export { countTargets, selectTargets, type TargetQuery, type TargetShape } from './sim/targeting/selectTargets';
export { firstOnRay, type RayHit, type RayQuery } from './sim/targeting/firstOnRay';
export { createWorldTargetEnv } from './sim/targeting/worldTargetEnv';
export { isActive } from './sim/combat/life';
export { ACTION_ATTACK, ACTION_CAST, ACTION_NONE, ActionView, clearAction, clearAttackAction, setAction, setAttackAction, type ActionKind, type ActionViewData } from './sim/combat/actionView';
export { AttackState, AutoAttack, OrderView, type AttackStateData } from './sim/combat/autoAttack';
export { Projectile, ProjectileView, type ProjectileData } from './sim/combat/projectile';
export { despawnUnit } from './sim/spawn/despawnUnit';
export type {
  ApplyStatusEffect,
  DamageEffect,
  DashEffect,
  EffectDef,
  HealEffect,
  OriginKind,
  ReduceCooldownEffect,
  RemoveStatusEffect,
  ResetAttackEffect,
  SelectEffect,
  SpawnProjectileEffect,
} from './sim/effects/types';
export { ABILITY_SLOTS, CASTABLE_SLOTS, isCastableSlot, type AbilityDef, type AbilitySlot, type TargetingDef } from './sim/abilities/types';
export { AbilityCooldowns, AbilitySet, slotField, slotFields, slotPrefix, type AbilityCooldownsData, type AbilitySetData } from './sim/abilities/abilitySet';
export { validateCast, type CastRejection, type CastView } from './sim/abilities/validateCast';
export { DEBUG_HURT_FRACTION, DEBUG_MOD_MAX_STACKS, DEBUG_MOD_PRESETS, DEBUG_SOURCE_PREFIX, type DebugModPreset } from './data/debug';
export { createSimulation, type Simulation, type SimulationOptions, type SpawnOptions, type StepResult } from './sim/simulation';
export { NavGrid } from './sim/movement/navGrid';
export { findPath } from './sim/movement/astar';
export { clampToZone } from './sim/movement/zoneClamp';
export { DASH_LEAD_TICKS, DashView, ForcedMotion, type DashViewData, type ForcedMotionData } from './sim/movement/forcedMotion';
// Movement kernel (pure): the client predictor runs the same steering/avoidance/resolution (and dash step) as the server.
export {
  avoidance,
  avoidReach,
  createDashStep,
  createHeading,
  createNeighbourBuf,
  createStepResult,
  freeSpot,
  integrateStep,
  moveDirection,
  moveTarget,
  NeighbourFill,
  planPath,
  stepDash,
  steerToPoint,
  type DashStep,
  type Heading,
  type MovementEnv,
  type NeighbourBuf,
  type ProgressTrack,
  type StepResult as KernelStepResult,
} from './sim/movement/kernel';
export { AVOIDANCE_TUNING, type AvoidanceTuning } from './data/movement';

export { createTestWorld, type TestWorld } from './testing/createTestWorld';
export * from './net';
