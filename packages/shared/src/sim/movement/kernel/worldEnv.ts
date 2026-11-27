import type { EntityId, World } from '../../../ecs';
import type { ZoneId, ZoneShape } from '../../../data/maps/types';
import { Collider, Motion, Position, Zone } from '../../components/core';
import type { SimServices } from '../../context';
import { NeighbourFill, type MovementEnv, type NeighbourBuf } from './env';

/** Server MovementEnv over the ECS world + spatial hash. */
export function createWorldEnv(world: World, services: SimServices): MovementEnv {
  const near: EntityId[] = [];
  const fill = new NeighbourFill(); // keeps the nearest when more units than the buffer holds
  return {
    obstacles: services.obstacles,
    zoneShape: (zone: ZoneId): ZoneShape | undefined => services.zones.get(zone),
    neighbours(x, y, reach, zone, self, out: NeighbourBuf) {
      const spatial = services.spatial;
      spatial.queryCircle(x, y, reach + spatial.maxRadius, near);
      fill.begin(out, x, y);
      for (const other of near) {
        if (other === self || world.get(other, Zone)?.zone !== zone) continue;
        const q = world.getOrThrow(other, Position);
        const slot = fill.claim(q.x, q.y);
        if (slot < 0) continue;
        out.x[slot] = q.x;
        out.y[slot] = q.y;
        out.r[slot] = world.getOrThrow(other, Collider).radius;
        const m = world.get(other, Motion);
        out.vx[slot] = m ? m.vx : 0;
        out.vy[slot] = m ? m.vy : 0;
        out.id[slot] = other;
        fill.placed(slot);
      }
      fill.end();
    },
  };
}
