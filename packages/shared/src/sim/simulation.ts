import { World, type EntityId } from '../ecs';
import { SLOT_TUNING } from '../data/movement';
import type { ZoneId, ZoneShape } from '../data/maps/types';
import type { DataRegistry } from '../data/registry';
import type { Vec2 } from '../math/vec2';
import {
  Collider,
  Facing,
  Health,
  Modifiers,
  Motion,
  Owner,
  PathState,
  Position,
  Stats,
  Team,
  UnitKind,
  UnitStats,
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
import { createWorldEnv } from './movement/kernel/worldEnv';
import { createEngagementSlotSystem } from './movement/systems/engagementSlotSystem';
import { createFlowFieldSystem } from './movement/systems/flowFieldSystem';
import { createIntegrateSystem } from './movement/systems/integrateSystem';
import { createOccupancySystem } from './movement/systems/occupancySystem';
import { createPathSystem } from './movement/systems/pathSystem';
import { createSpatialIndexSystem } from './movement/systems/spatialIndexSystem';
import { createSteeringSystem } from './movement/systems/steeringSystem';
import { createForcedMotionSystem } from './movement/forcedMotion';
import { DT, SIM_PHASES, type SimPhase } from './phases';
import { createRng } from './rng';
import { ResourceService } from './resources/resourceService';
import { createRegenSystem } from './stats/regenSystem';
import { createStatRecomputeSystem } from './stats/statRecomputeSystem';
import { StatService } from './stats/statService';
import { DamageService } from './combat/damageService';
import { HealService } from './combat/healService';
import { EffectQueue } from './effects/effectQueue';
import { createEffectContext } from './effects/context';
import { createEffectResolveSystem } from './effects/effectResolveSystem';
import { createWorldTargetEnv } from './targeting/worldTargetEnv';
import { createDeathSystem } from './combat/deathSystem';
import { ActionView, createActionView } from './combat/actionView';
import { AttackState, AutoAttack, createAttackState, createAutoAttackSystem } from './combat/autoAttack';
import { createProjectileSystem } from './combat/projectile';
import { AbilityCooldowns, AbilitySet } from './abilities/abilitySet';
import { createCooldownView } from './abilities/cooldowns';
import { createCastSystem } from './abilities/castSystem';
import { createRespawnSystem } from './combat/respawnSystem';
import { despawnUnit } from './spawn/despawnUnit';
import { findFreeSpot } from './spawn/findFreeSpot';
import { ProgressService } from './progression/progressService';
import { TeamProgress } from './progression/teamProgress';
import { xpToNext } from '../data/progression';
import { DEFAULT_HERO_ID, HERO_TEAMS, type HeroTeamId } from '../data/teams';
import { MatchState } from './match/matchState';
import { idleTeamWave, TeamWave } from './match/teamWave';
import { emptyTeamScore, Score, TeamScore } from './match/score';
import { createScoreSystem } from './match/scoreSystem';
import { createMatchDirectorSystem, MatchService, type MatchRosters } from './match/matchService';
import { createStatsData } from './stats/stats';
import { StatusService } from './status/statusService';
import { createStatusTickSystem } from './status/statusTickSystem';
import { Statuses } from './status/statuses';
import { CcFlags, defaultCcFlags } from './status/ccFlags';
import { createCcFlagsSystem } from './status/ccFlagsSystem';
import { TriggerIndex } from './triggers/triggerIndex';
import { RewardService } from './economy/rewardService';
import { Wallet } from './economy/wallet';
import { emptyInventory, Inventory } from './items/inventory';
import { ItemService } from './items/itemService';
import { alwaysOpenShop, type ShopRules } from './items/shopRules';
import { createShopSystem, ShopRequests } from './items/shopSystem';
import type { Rng } from './rng';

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
  /** Stat modifiers and final stats (items, statuses, debug tooling write through it). */
  readonly stats: StatService;
  /** Team XP and level. */
  readonly progress: ProgressService;
  /**
   * Starts the match (match mode only): each player's hero spawns in its team's arena; returns the heroes.
   * Teams without players sit the match out.
   */
  startMatch(rosters: MatchRosters): Map<PlayerId, EntityId>;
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
  /** Shop availability and refunds; default: always open in sandbox, the match rules in a match. */
  readonly shopRules?: ShopRules;
  /**
   * `sandbox` (default): free play, no match, 5 s respawn. `match`: the match director runs once
   * `startMatch` is called (lobby until then); heroes revive at Prep.
   */
  readonly mode?: 'sandbox' | 'match';
  /** The hero of a roster entry that picked none (default: DEFAULT_HERO_ID). */
  readonly heroDefId?: string;
}

/** Built-in systems in registration order (order within a phase matters). */
function defaultSystems(mode: 'sandbox' | 'match'): System[] {
  return [
    createIntentIngestSystem(),
    createSpatialIndexSystem(), // fresh neighbours for avoidance + move resolution
    createOccupancySystem(), // unit footprints for occupancy-aware planning
    createFlowFieldSystem(), // heroes -> per-zone flow fields for chasers
    createChaserBrainSystem(), // phase ai: decisions become AiCommandSink pushes, ingested next tick
    createEngagementSlotSystem(), // claims slots, rewrites follow goals before planning
    createPathSystem(),
    createForcedMotionSystem(), // dashes step (pillars/edges stop them), hit what they pass; steering skips dashers
    createSteeringSystem(),
    createIntegrateSystem(), // MOBA-style resolution: slide or stay, never push (ADR 0009)
    createSpatialIndexSystem(), // settled positions for later phases
    createShopSystem(), // phase casting: buy/sell orders (recipes, gold, item modifiers and passives)
    createCastSystem(), // phase casting: validate, pay, cooldown, enqueue ability effects
    createAutoAttackSystem(), // phase combat: swings enqueue melee damage
    createProjectileSystem(), // phase combat: skillshots sweep for their first hit
    createStatusTickSystem(), // phase status: periodic pulses enqueue, then expiry, then dynamic modifiers
    createCcFlagsSystem(), // phase status, after the ticks: status tags → CcFlags (phasing that ends → free spot)
    createEffectResolveSystem(), // phase effects: drains the effect queue (damage, selections)
    createStatRecomputeSystem(), // phase stats: dirty units only
    createRegenSystem(), // phase stats, after recompute: never above the new max
    createDeathSystem(), // phase death: Dying → dead hero / removed creep (+ bounty XP)
    ...(mode === 'sandbox' ? [createRespawnSystem()] : []), // phase director: sandbox only — dead heroes back after RESPAWN_SECONDS
    createMatchDirectorSystem(), // phase director: the match phases (no-op in sandbox)
    createScoreSystem(), // phase score: hero and team score from this tick's events
  ];
}

/** Composition root of the simulation — shared by server, tests and (later) the client predictor. */
export function createSimulation(o: SimulationOptions): Simulation {
  const world = new World();
  const events = new EventQueue();
  // One entity per hero team, created first in HERO_TEAMS order: each holds its team's progress (ADR 0013).
  const teamEntities = new Map<HeroTeamId, EntityId>();
  for (const team of HERO_TEAMS) {
    const te = world.create();
    world.add(te, TeamProgress, { team, xp: 0, level: 1, xpToNext: xpToNext(1) });
    world.add(te, TeamWave, idleTeamWave());
    world.add(te, TeamScore, emptyTeamScore());
    teamEntities.set(team, te);
  }
  // The match singleton: the global phase (sandbox in free play, lobby until a match starts).
  const mode = o.mode ?? 'sandbox';
  const matchEntity = world.create();
  world.add(matchEntity, MatchState, { phase: mode === 'match' ? 'lobby' : 'sandbox', round: 0, phaseEndsAt: 0 });
  world.flush();
  const match = new MatchService(world, matchEntity, teamEntities);
  // Read lazily: the progress service is built after the stat service that needs the levels.
  let progressRef: ProgressService | null = null;
  const teamLevel = { levelOf: (e: EntityId): number => progressRef!.levelOf(e) };
  const map = o.data.map();
  const nav = new NavGrid(map);
  const statService = new StatService(world, teamLevel);
  const spatial = new SpatialHash();
  const zones = new Map<ZoneId, ZoneShape>(map.zones.map((z) => [z.id, z.shape]));
  const progress = new ProgressService(world, events, statService, teamEntities);
  progressRef = progress;
  const effects = new EffectQueue();
  // Read at fire time (after `ctx` below exists): procs use the sim tick and seeded rng.
  const triggers = new TriggerIndex(world, statService, teamLevel, effects, { tick: () => ctx.tick, rng: (): Rng => ctx.rng });
  const heal = new HealService(world, statService, events);
  const statuses = new StatusService(world, o.data, statService, events);
  statuses.setHooks(triggers);
  const services: SimServices = {
    nav,
    spatial,
    occupancy: new OccupancyGrid(nav),
    flow: new FlowFields(nav, map.zones.map((z) => z.id)),
    slots: new EngagementSlots(SLOT_TUNING),
    ai: new AiCommandQueue(),
    zones,
    obstacles: map.obstacles,
    stats: statService,
    resources: new ResourceService(world, o.data, statService, teamLevel),
    effects,
    heal,
    damage: new DamageService(world, statService, events, triggers, heal),
    targets: createWorldTargetEnv(world, { spatial, obstacles: map.obstacles, zones }),
    progress,
    rewards: new RewardService(world, o.data, progress, events),
    statuses,
    triggers,
    items: new ItemService(world, o.data, statService, statuses, teamLevel),
    shopRules: o.shopRules ?? (mode === 'match' ? match.shopRules() : alwaysOpenShop),
    match,
    shopRequests: new ShopRequests(),
    ccCounts: { phasing: 0 },
  };

  const moveEnv = createWorldEnv(world, services);
  const byPhase = new Map<SimPhase, System[]>(SIM_PHASES.map((p) => [p, []]));
  for (const s of [...defaultSystems(mode), ...(o.extraSystems ?? [])]) byPhase.get(s.phase)!.push(s);

  const ctx: { -readonly [K in keyof SimContext]: SimContext[K] } = {
    tick: 0,
    dt: DT,
    rng: createRng(o.seed),
    data: o.data,
    events,
    eventLog: events,
    inbox: [],
    services,
  };

  const sim: Simulation = {
    world,
    services,
    stats: services.stats,
    progress,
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
      const at = findFreeSpot(world, services, moveEnv, s.at, def.radius, s.zone);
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
      world.add(e, Stats, createStatsData(def.stats));
      world.add(e, Modifiers, { list: [] });
      world.add(e, Statuses, { list: [] });
      world.add(e, CcFlags, defaultCcFlags());
      world.add(e, UnitStats, { maxHp: 0, moveSpeed: 0, attackRange: 0 });
      if (def.brain) world.add(e, Brain, { kind: def.brain.kind, target: null, targetSince: 0, nextThinkAt: nextThinkTick(ctx.tick, e, def.brain.thinkInterval) });
      if (s.owner !== undefined) world.add(e, Owner, { player: s.owner });
      if (def.kind === 'hero') {
        world.add(e, Wallet, { gold: 0 });
        world.add(e, Score, { damage: 0, kills: 0, total: 0 });
        world.add(e, Inventory, emptyInventory());
      }
      if (def.abilities) {
        const slots: Record<string, { abilityId: string; readyAt: number; startedAt: number }> = {};
        for (const [slot, id] of Object.entries(def.abilities)) if (id !== undefined) slots[slot] = { abilityId: id, readyAt: 0, startedAt: 0 };
        world.add(e, AbilitySet, { slots, pending: null, casting: null });
        world.add(e, AbilityCooldowns, createCooldownView(def.abilities));
      }
      if (def.abilities || def.attack) world.add(e, ActionView, createActionView());
      if (def.attack) {
        world.add(e, AutoAttack, { windupFrac: def.attack.windupFrac });
        world.add(e, AttackState, createAttackState());
      }
      world.flush();
      services.stats.recompute(e); // valid finals before the first tick
      world.add(e, Health, { hp: services.stats.get(e, 'maxHp') });
      services.resources.init(e); // only units whose def declares a hero resource (ADR 0014)
      world.flush();
      events.emit({ type: 'unitSpawned', unit: e });
      if (def.passives && def.passives.length > 0) {
        // Innate passives (permanent statuses): applied once, here; death keeps them, despawn removes them.
        const passiveCtx = createEffectContext(world, services.stats, e, { kind: 'passive', id: def.id }, progress.levelOf(e));
        for (const id of def.passives) services.statuses.apply(e, id, passiveCtx, ctx.tick);
      }
      return e;
    },

    startMatch(rosters) {
      if (mode !== 'match') throw new Error('startMatch needs a simulation in match mode');
      return match.begin(ctx, rosters, o.heroDefId ?? DEFAULT_HERO_ID);
    },

    despawn(e) {
      despawnUnit(world, services, events, e);
    },

    stateHash: () => hashWorld(world, ctx.tick),
  };
  match.bindSpawn((defId, s) => sim.spawnUnit(defId, s));
  return sim;
}
