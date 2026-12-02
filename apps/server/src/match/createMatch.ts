import { ARENA_MAP, MATCH_MAP, ROUNDS, SYNCED_COMPONENTS, UNIT_DEFS, buildRegistry, createSimulation, type DataRegistry, type Simulation, type System } from '@arena/shared';
import { buildNetSchemas, type MatchStateLike } from '../sync/buildNetSchemas';
import { SyncAdapter } from '../sync/SyncAdapter';

export interface Match {
  readonly sim: Simulation;
  /** The validated content the sim runs on (the room reads the hero roster from it). */
  readonly data: DataRegistry;
  readonly state: MatchStateLike;
  readonly adapter: SyncAdapter;
}

/**
 * Server composition root for one match: data → simulation → schemas → sync adapter.
 * `match`: 4 team arenas + the round table, started from the lobby. `sandbox`: free play on the single arena.
 */
export function createMatch(seed: number, extraSystems: readonly System[] = [], mode: 'match' | 'sandbox' = 'match'): Match {
  const data = mode === 'match' ? buildRegistry({ units: UNIT_DEFS, map: MATCH_MAP, rounds: ROUNDS }) : buildRegistry({ units: UNIT_DEFS, map: ARENA_MAP });
  const sim = createSimulation({ seed, data, extraSystems, mode });
  const schemas = buildNetSchemas(SYNCED_COMPONENTS, { filtered: true });
  const state = new schemas.MatchState() as unknown as MatchStateLike;
  const adapter = new SyncAdapter(sim.world, SYNCED_COMPONENTS, schemas, state);
  return { sim, data, state, adapter };
}
