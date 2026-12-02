import type { EntityId, World } from '../../ecs';
import { HERO_TEAMS, TEAM_SIZE, teamArena, type HeroTeamId } from '../../data/teams';
import type { SimContext, System } from '../context';
import type { PlayerId } from '../intents/types';
import type { ShopRules } from '../items/shopRules';
import { ECONOMY } from '../../data/economy';
import { MatchState, type MatchPhase } from './matchState';
import type { MatchCtx, PhaseHandler, SpawnFn } from './phaseHandler';
import { createPrepPhase } from './phases/prep';
import { createEndPhase, createPvpPhase } from './phases/pvpEnd';
import { createWavePhase } from './phases/wave';


/** One player of a roster: the hero they picked (omitted: the default hero). */
export interface RosterEntry {
  readonly player: PlayerId;
  readonly heroId?: string;
}

/** Lobby result: each team's players in slot order. */
export type MatchRosters = Partial<Record<HeroTeamId, readonly RosterEntry[]>>;

/**
 * The match director's state and transitions (match-director.md). Phases are global; handlers live in
 * `phases/` (State pattern). `MatchDirectorSystem` only calls `tick` each tick.
 */
export class MatchService {
  private readonly handlers: { readonly [P in MatchPhase]?: PhaseHandler } = {
    prep: createPrepPhase(),
    wave: createWavePhase(),
    pvp: createPvpPhase(),
    end: createEndPhase(),
  };
  private active: HeroTeamId[] = [];
  private spawn: SpawnFn | null = null;

  constructor(
    private readonly world: World,
    private readonly matchEntity: EntityId,
    private readonly teams: ReadonlyMap<HeroTeamId, EntityId>,
  ) {}

  private state(): { phase: MatchPhase; round: number; phaseEndsAt: number } {
    return this.world.getOrThrow(this.matchEntity, MatchState);
  }

  phase(): MatchPhase {
    return this.state().phase;
  }

  round(): number {
    return this.state().round;
  }

  /** Binds the simulation's unit factory (composition root; the sim object exists after the services). */
  bindSpawn(fn: SpawnFn): void {
    this.spawn = fn;
  }

  /** Teams with at least one player, in HERO_TEAMS order. */
  activeTeams(): readonly HeroTeamId[] {
    return this.active;
  }

  /** Ends the current phase now (dev tooling): prep → wave next tick; a wave times out every unfinished team. */
  skipPhase(): void {
    const s = this.state();
    if (s.phase === 'prep' || s.phase === 'wave') s.phaseEndsAt = 0;
  }

  /**
   * Starts the match (lobby → prep, round 1): each player's hero (their pick, else the default) spawns in its team's arena, and teams with
   * players become active.
   */
  begin(ctx: SimContext, rosters: MatchRosters, defaultHeroId: string): Map<PlayerId, EntityId> {
    const spawn = this.spawnFn();
    if (this.state().phase !== 'lobby') throw new Error(`startMatch: the match is already ${this.state().phase}`);
    if (ctx.data.rounds().length === 0) throw new Error('startMatch: the registry has no rounds');
    const heroes = new Map<PlayerId, EntityId>();
    this.active = [];
    for (const team of HERO_TEAMS) {
      const players = rosters[team] ?? [];
      if (players.length === 0) continue;
      if (players.length > TEAM_SIZE) throw new Error(`startMatch: ${team} has ${players.length} players (max ${TEAM_SIZE})`);
      const zone = ctx.data.map().zones.find((z) => z.id === teamArena(team));
      if (!zone || zone.spawnPoints.length < TEAM_SIZE) throw new Error(`startMatch: the map has no arena with ${TEAM_SIZE} spawn points for ${team}`);
      players.forEach(({ player, heroId = defaultHeroId }, i) => {
        if (!ctx.data.heroes().some((h) => h.id === heroId)) throw new Error(`startMatch: '${heroId}' is not a selectable hero`);
        heroes.set(player, spawn(heroId, { at: zone.spawnPoints[i]!, zone: zone.id, team, owner: player }));
      });
      this.active.push(team);
    }
    this.transition(ctx, 'prep');
    return heroes;
  }

  /** Advances the current phase (MatchDirectorSystem, phase `director`). */
  tick(ctx: SimContext): void {
    const h = this.handlers[this.state().phase];
    if (!h) return;
    const next = h.tick(this.ctx(ctx));
    if (next !== null) this.transition(ctx, next);
  }

  /** Shop rules for a match (items-inventory.md): open in Prep (PvP spectators arrive in M7). */
  shopRules(): ShopRules {
    return { isOpen: () => this.state().phase === 'prep', sellRatio: () => ECONOMY.sellRatio };
  }

  private transition(ctx: SimContext, to: MatchPhase): void {
    const m = this.ctx(ctx);
    this.handlers[m.state.phase]?.exit(m);
    m.state.phase = to;
    this.handlers[to]?.enter(m);
    ctx.events.emit({ type: 'matchPhaseChanged', phase: to, round: m.state.round });
  }

  private spawnFn(): SpawnFn {
    if (!this.spawn) throw new Error('MatchService: spawn not bound');
    return this.spawn;
  }

  private ctx(sim: SimContext): MatchCtx {
    return { spawn: this.spawnFn(), world: this.world, sim, teams: this.teams, active: this.active, state: this.state() };
  }
}

/** Phase `director`: advances the match (a no-op in sandbox, lobby and after the end). */
export function createMatchDirectorSystem(): System {
  return {
    name: 'MatchDirectorSystem',
    phase: 'director',
    run(_world, ctx) {
      ctx.services.match.tick(ctx);
    },
  };
}
