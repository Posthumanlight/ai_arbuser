import { World, type EntityId } from '../ecs';
import { SLOT_TUNING } from '../data/movement';
import type { ZoneId, ZoneShape } from '../data/maps/types';
import type { DataRegistry } from '../data/registry';
import type { Vec2 } from '../math/vec2';
import {
  Collider,
  Facing,
  Motion,
  Owner,
  PathState,
  Position,
  Stats,
  Team,
  UnitKind,
  Visual,
  Zone,
  type TeamId,
} from './components/core';
import type { SimContext, SimServices, System } from './context';
import { EventQueue, type SimEvent } from './events';
import { hashWorld } from './hash';
import { Brain, nextThinkTick } from './ai/components';
import { AiCommandQueue } from './ai/commandQueue';
import { createChaserBrainSystem } from './ai/chaserBrainSystem';
import { createIntentIngestSystem } from './intents/intentIngestSystem';
import type { PlayerId, QueuedIntent } from './intents/types';
import { EngagementSlots } from './movement/engagementSlots';
import { FlowFields } from './movement/flowField';
import { NavGrid } from './movement/navGrid';
import { OccupancyGrid } from './movement/occupancy';
import { SpatialHash } from './movement/spatialHash';
import { overlapsAny } from './movement/kernel';
import { createWorldEnv } from './movement/kernel/worldEnv';
import { createEngagementSlotSystem } from './movement/systems/engagementSlotSystem';
import { createFlowFieldSystem } from './movement/systems/flowFieldSystem';
import { createIntegrateSystem } from './movement/systems/integrateSystem';
import { createOccupancySystem } from './movement/systems/occupancySystem';
import { createPathSystem } from './movement/systems/pathSystem';
import { createSpatialIndexSystem } from './movement/systems/spatialIndexSystem';
import { createSteeringSystem } from './movement/systems/steeringSystem';
import { clampToZone, insideShape } from './movement/zoneClamp';
import { DT, SIM_PHASES, type SimPhase } from './phases';
import { createRng } from './rng';
import { createStats } from './stats/stats';

export interface SpawnOptions {
  readonly at: Vec2;
  readonly zone: ZoneId;
  readonly team: TeamId;
  readonly owner?: PlayerId;
}

export interface StepResult {
  readonly tick: number;
  readonly events: readonly SimEvent[];
}

export interface Simulation {
  readonly world: World;
  readonly tick: number;
  /** Read-only inspection of the sim's services (debug visualisation, tests). Do not mutate from outside. */
  readonly services: Readonly<SimServices>;
  step(inbox: readonly QueuedIntent[]): StepResult;
  spawnUnit(defId: string, o: SpawnOptions): EntityId;
  despawn(e: EntityId): void;
  stateHash(): string;
}

export interface SimulationOptions {
  readonly seed: number;
  readonly data: DataRegistry;
  /** Additional systems (tests, later milestones). Run after built-ins within their phase. */
  readonly extraSystems?: readonly System[];
}

/** Built-in systems in registration order (order within a phase matters). */
function defaultSystems(): System[] {
  return [
    createIntentIngestSystem(),
    createSpatialIndexSystem(), // fresh neighbours for avoidance + move resolution
    createOccupancySystem(), // unit footprints for occupancy-aware planning
    createFlowFieldSystem(), // heroes -> per-zone flow fields for chasers
    createChaserBrainSystem(), // phase ai: decisions become AiCommandSink pushes, ingested next tick
    createEngagementSlotSystem(), // claims slots, rewrites follow goals before planning
    createPathSystem(),
    createSteeringSystem(),
    createIntegrateSystem(), // MOBA-style resolution: slide or stay, never push (ADR 0009)
    createSpatialIndexSystem(), // settled positions for later phases
  ];
}

const SPAWN_SEARCH_STEP = 0.25;
const SPAWN_SEARCH_RINGS = 60;
const SPAWN_SEARCH_ANGLES = 16;

/** Composition root of the simulation — shared by server, tests and (later) the client predictor. */
export function createSimulation(o: SimulationOptions): Simulation {
  const world = new World();
  const events = new EventQueue();
  const map = o.data.map();
  const nav = new NavGrid(map);
  const services: SimServices = {
    nav,
    spatial: new SpatialHash(),
    occupancy: new OccupancyGrid(nav),
    flow: new FlowFields(nav, map.zones.map((z) => z.id)),
    slots: new EngagementSlots(SLOT_TUNING),
    ai: new AiCommandQueue(),
    zones: new Map<ZoneId, ZoneShape>(map.zones.map((z) => [z.id, z.shape])),
    obstacles: map.obstacles,
  };

  /** Nearest point (deterministic ring search) where a unit of `radius` overlaps nothing. */
  const moveEnv = createWorldEnv(world, services);
  const findFreeSpot = (at: Vec2, radius: number, zone: ZoneId): Vec2 => {
    const shape = services.zones.get(zone);
    services.spatial.rebuild(world);
    const isFree = (p: Vec2): boolean => !overlapsAny(moveEnv, null, zone, radius, p);
    const start = { x: at.x, y: at.y };
    if (shape) clampToZone(start, radius, shape);
    if (isFree(start)) return start;
    for (let ring = 1; ring <= SPAWN_SEARCH_RINGS; ring++) {
      for (let k = 0; k < SPAWN_SEARCH_ANGLES; k++) {
        const a = (k / SPAWN_SEARCH_ANGLES) * Math.PI * 2;
        const p = { x: start.x + Math.cos(a) * ring * SPAWN_SEARCH_STEP, y: start.y + Math.sin(a) * ring * SPAWN_SEARCH_STEP };
        if (shape && !insideShape(p.x, p.y, shape, radius)) continue;
        if (isFree(p)) return p;
      }
    }
    return start;
  };
  const byPhase = new Map<SimPhase, System[]>(SIM_PHASES.map((p) => [p, []]));
  for (const s of [...defaultSystems(), ...(o.extraSystems ?? [])]) byPhase.get(s.phase)!.push(s);

  const ctx: { -readonly [K in keyof SimContext]: SimContext[K] } = {
    tick: 0,
    dt: DT,
    rng: createRng(o.seed),
    data: o.data,
    events,
    inbox: [],
    services,
  };

  return {
    world,
    services,
    get tick() {
      return ctx.tick;
    },

    step(inbox) {
      ctx.tick += 1;
      ctx.inbox = inbox;
      for (const phase of SIM_PHASES) {
        for (const s of byPhase.get(phase)!) s.run(world, ctx);
        world.flush();
      }
      ctx.inbox = [];
      return { tick: ctx.tick, events: events.drain() };
    },

    spawnUnit(defId, s) {
      const def = o.data.unit(defId);
      const at = findFreeSpot(s.at, def.radius, s.zone);
      const e = world.create();
      world.add(e, Position, at);
      world.add(e, Facing, { angle: 0 });
      world.add(e, Collider, { radius: def.radius });
      world.add(e, Zone, { zone: s.zone });
      world.add(e, Team, { team: s.team });
      world.add(e, UnitKind, { kind: def.kind, defId: def.id });
      world.add(e, Visual, { visualId: def.visual });
      world.add(e, Motion, { vx: 0, vy: 0, goal: null, lastDist: Infinity, stuckTicks: 0 });
      world.add(e, PathState, { points: [], index: 0, pending: false, requestedAt: 0, lastReplanTick: Number.NEGATIVE_INFINITY, planX: at.x, planY: at.y });
      world.add(e, Stats, createStats(def.stats));
      if (def.brain) world.add(e, Brain, { kind: def.brain.kind, target: null, targetSince: 0, nextThinkAt: nextThinkTick(ctx.tick, e, def.brain.thinkInterval) });
      if (s.owner !== undefined) world.add(e, Owner, { player: s.owner });
      world.flush();
      events.emit({ type: 'unitSpawned', unit: e });
      return e;
    },

    despawn(e) {
      if (!world.alive(e)) return;
      world.destroy(e);
      world.flush();
      events.emit({ type: 'unitDespawned', unit: e });
    },

    stateHash: () => hashWorld(world, ctx.tick),
  };
}
