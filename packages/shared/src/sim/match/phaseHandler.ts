import type { EntityId, World } from '../../ecs';
import type { HeroTeamId } from '../../data/teams';
import type { SimContext } from '../context';
import type { MatchPhase } from './matchState';
import type { TeamId } from '../components/core';
import type { PlayerId } from '../intents/types';

/** The one unit factory (Simulation.spawnUnit), bound once the simulation exists. */
export type SpawnFn = (defId: string, o: { at: { x: number; y: number }; zone: string; team: TeamId; owner?: PlayerId }) => EntityId;

/** What a phase handler may read and change (State pattern, match-director.md). */
export interface MatchCtx {
  readonly spawn: SpawnFn;
  readonly world: World;
  readonly sim: SimContext;
  readonly teams: ReadonlyMap<HeroTeamId, EntityId>;
  readonly active: readonly HeroTeamId[];
  /** The singleton's state: phase, round, phaseEndsAt. */
  readonly state: { phase: MatchPhase; round: number; phaseEndsAt: number };
}

/** One phase of the match: entered and left once, ticked every tick in between. */
export interface PhaseHandler {
  enter(m: MatchCtx): void;
  /** The next phase, or null to stay. */
  tick(m: MatchCtx): MatchPhase | null;
  exit(m: MatchCtx): void;
}

/** True when the phase timer has run out (a 0 timer counts as run out: `skipPhase`). */
export const timerDone = (m: MatchCtx): boolean => m.sim.tick >= m.state.phaseEndsAt;
