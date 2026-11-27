export const VERSION = '0.1.0';

export * from './ecs';
export type { Vec2 } from './math/vec2';
export { isFiniteVec } from './math/vec2';

export type { ArenaMapDef, CircleObstacle, ZoneDef, ZoneId, ZoneShape } from './data/maps/types';
export { ARENA_MAP } from './data/maps/arena';
export type { UnitDef } from './data/units/types';
export { DUMMY_UNIT } from './data/units/dummy';
export { CHASER_UNIT } from './data/units/chaser';
export { UNIT_DEFS } from './data/units';
export { buildRegistry, type DataRegistry } from './data/registry';

export * from './sim/components/core';
export type { SimContext, SimServices, System } from './sim/context';
export type { EventSink, SimEvent } from './sim/events';
export type { Intent, PlayerIntent, PlayerId, QueuedIntent } from './sim/intents/types';
export { DT, SIM_PHASES, TICK_RATE, secondsToTicks, type SimPhase } from './sim/phases';
export { createRng, type Rng } from './sim/rng';
export { STAT_KEYS, getStat, statIndex, type StatKey } from './sim/stats/stats';
export { createSimulation, type Simulation, type SimulationOptions, type SpawnOptions, type StepResult } from './sim/simulation';
export { NavGrid } from './sim/movement/navGrid';
export { findPath } from './sim/movement/astar';
export { clampToZone } from './sim/movement/zoneClamp';
// Movement kernel (pure): the client predictor runs the same steering/avoidance/resolution as the server.
export {
  avoidance,
  avoidReach,
  createHeading,
  createNeighbourBuf,
  createStepResult,
  integrateStep,
  moveDirection,
  moveTarget,
  NeighbourFill,
  planPath,
  steerToPoint,
  type Heading,
  type MovementEnv,
  type NeighbourBuf,
  type ProgressTrack,
  type StepResult as KernelStepResult,
} from './sim/movement/kernel';
export { AVOIDANCE_TUNING, type AvoidanceTuning } from './data/movement';

export { createTestWorld, type TestWorld } from './testing/createTestWorld';
export * from './net';
