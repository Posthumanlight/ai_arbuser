import type { EntityId, World } from '../../ecs';
import { Dead } from '../components/core';
import type { System } from '../context';
import type { MovementEnv } from '../movement/kernel';
import { createWorldEnv } from '../movement/kernel/worldEnv';
import { reviveHero } from '../spawn/reviveHero';

/**
 * Phase `director`, **sandbox mode only**: dead heroes whose timer ran out come back (`reviveHero`: full hp, their
 * resource reset) on a free spot near one of their zone's spawn points. In a match, heroes revive at Prep instead (match director).
 */
export function createRespawnSystem(): System {
  const due: EntityId[] = [];
  let env: MovementEnv | null = null;
  let envWorld: World | null = null;
  return {
    name: 'RespawnSystem',
    phase: 'director',
    run(world, ctx) {
      due.length = 0;
      for (const e of world.query(Dead).entities) if (ctx.tick >= world.getOrThrow(e, Dead).respawnAt) due.push(e);
      if (due.length === 0) return;
      if (envWorld !== world || !env) {
        env = createWorldEnv(world, ctx.services);
        envWorld = world;
      }
      for (const e of due) reviveHero(world, ctx, env, e);
    },
  };
}
