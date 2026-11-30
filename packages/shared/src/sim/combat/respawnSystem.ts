import type { EntityId, World } from '../../ecs';
import { Collider, Dead, Health, Mana, Motion, Position, Zone } from '../components/core';
import type { System } from '../context';
import type { MovementEnv } from '../movement/kernel';
import { createWorldEnv } from '../movement/kernel/worldEnv';
import { findFreeSpot } from '../spawn/findFreeSpot';

/**
 * Phase `director`: dead heroes whose timer ran out come back at full hp/mana on a free spot near one of
 * their zone's spawn points (demo rule until Prep revives everyone). Emits `unitRespawned`.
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
      for (const e of due) {
        world.remove(e, Dead);
        world.flush(); // active again now, so later respawns this tick see (and avoid) this hero
        const zone = world.getOrThrow(e, Zone).zone;
        const points = ctx.data.map().zones.find((z) => z.id === zone)?.spawnPoints ?? [];
        const at = points.length > 0 ? points[e % points.length]! : world.getOrThrow(e, Position);
        const spot = findFreeSpot(world, ctx.services, env, at, world.getOrThrow(e, Collider).radius, zone, e);
        const p = world.getOrThrow(e, Position);
        p.x = spot.x;
        p.y = spot.y;
        const m = world.get(e, Motion);
        if (m) {
          m.goal = null;
          m.vx = 0;
          m.vy = 0;
        }
        world.getOrThrow(e, Health).hp = ctx.services.stats.get(e, 'maxHp');
        const mana = world.get(e, Mana);
        if (mana) mana.mp = ctx.services.stats.get(e, 'maxMana');
        ctx.events.emit({ type: 'unitRespawned', unit: e });
      }
    },
  };
}
