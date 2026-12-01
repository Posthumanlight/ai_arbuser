import type { EntityId, World } from '../../ecs';
import { Collider, Health, Position, Team, UnitKind, Zone } from '../components/core';
import type { SimServices } from '../context';
import { isActive } from '../combat/life';
import { isTargetable } from '../status/ccFlags';
import type { TargetEnv } from './targetEnv';

/** TargetEnv over the ECS world; the broadphase is the spatial hash (rebuilt in the movement phase). */
export function createWorldTargetEnv(world: World, services: Pick<SimServices, 'spatial' | 'obstacles' | 'zones'>): TargetEnv {
  return {
    candidates(x, y, r, out) {
      return services.spatial.queryCircle(x, y, r + services.spatial.maxRadius, out);
    },
    pos: (e: EntityId) => world.get(e, Position),
    radius: (e: EntityId) => world.get(e, Collider)?.radius ?? 0,
    team: (e: EntityId) => world.get(e, Team)?.team,
    zone: (e: EntityId) => world.get(e, Zone)?.zone,
    kind: (e: EntityId) => world.get(e, UnitKind)?.kind,
    active: (e: EntityId) => isActive(world, e),
    targetable: (e: EntityId) => isTargetable(world, e),
    hp: (e: EntityId) => world.get(e, Health)?.hp ?? 0,
    obstacles: services.obstacles,
    zoneShape: (zone) => services.zones.get(zone),
  };
}
