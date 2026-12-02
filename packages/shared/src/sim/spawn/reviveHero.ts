import type { EntityId, World } from '../../ecs';
import { Collider, Dead, Health, Motion, Position, Zone } from '../components/core';
import type { SimContext } from '../context';
import type { MovementEnv } from '../movement/kernel';
import { endForcedMotion } from '../movement/forcedMotion';
import { findFreeSpot } from './findFreeSpot';

/**
 * Brings a dead hero back (sandbox respawn timer, match Prep): not `Dead` any more, full hp and its resource reset, stopped,
 * on a free spot near one of its zone's spawn points. Emits `unitRespawned`. The one revive path (DRY).
 */
export function reviveHero(world: World, ctx: SimContext, env: MovementEnv, e: EntityId): void {
  world.remove(e, Dead);
  world.flush(); // active again now, so later revives this tick see (and avoid) this hero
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
  endForcedMotion(world, e, ctx.tick); // a relocated unit never keeps a dash that started elsewhere (its goal is already cleared)
  world.getOrThrow(e, Health).hp = ctx.services.stats.get(e, 'maxHp');
  ctx.services.resources.reset(e);
  ctx.events.emit({ type: 'unitRespawned', unit: e });
}
