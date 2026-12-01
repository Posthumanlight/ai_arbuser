import type { EntityId, World } from '../../../ecs';
import { WAVES } from '../../../data/waves';
import { Dead, UnitKind } from '../../components/core';
import type { MovementEnv } from '../../movement/kernel';
import { createWorldEnv } from '../../movement/kernel/worldEnv';
import { secondsToTicks } from '../../phases';
import { reviveHero } from '../../spawn/reviveHero';
import { timerDone, type PhaseHandler } from '../phaseHandler';

/** Prep: next round number, every dead hero revives in its arena, the shop opens (matchShopRules), timer. */
export function createPrepPhase(): PhaseHandler {
  let env: MovementEnv | null = null;
  let envWorld: World | null = null;
  const dead: EntityId[] = [];
  return {
    enter(m) {
      m.state.round += 1;
      m.state.phaseEndsAt = m.sim.tick + secondsToTicks(WAVES.prepSeconds);
      dead.length = 0;
      for (const e of m.world.query(Dead, UnitKind).entities) if (m.world.getOrThrow(e, UnitKind).kind === 'hero') dead.push(e);
      if (dead.length === 0) return;
      if (envWorld !== m.world || !env) {
        env = createWorldEnv(m.world, m.sim.services);
        envWorld = m.world;
      }
      for (const e of dead) reviveHero(m.world, m.sim, env, e);
    },
    tick: (m) => (timerDone(m) ? 'wave' : null),
    exit() {},
  };
}
