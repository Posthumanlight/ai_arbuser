import { ARENA_MAP, SYNCED_COMPONENTS, UNIT_DEFS, buildRegistry, createSimulation, type Simulation, type System } from '@arena/shared';
import { buildNetSchemas, type MatchStateLike } from '../sync/buildNetSchemas';
import { SyncAdapter } from '../sync/SyncAdapter';

export interface Match {
  readonly sim: Simulation;
  readonly state: MatchStateLike;
  readonly adapter: SyncAdapter;
}

/** Server composition root for one match: data → simulation → schemas → sync adapter. */
export function createMatch(seed: number, extraSystems: readonly System[] = []): Match {
  const data = buildRegistry({ units: UNIT_DEFS, map: ARENA_MAP });
  const sim = createSimulation({ seed, data, extraSystems });
  const schemas = buildNetSchemas(SYNCED_COMPONENTS);
  const state = new schemas.MatchState() as unknown as MatchStateLike;
  const adapter = new SyncAdapter(sim.world, SYNCED_COMPONENTS, schemas, state);
  return { sim, state, adapter };
}
