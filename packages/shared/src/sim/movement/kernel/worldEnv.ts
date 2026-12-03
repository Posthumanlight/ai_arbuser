import type { EntityId, World } from '../../../ecs';
import type { ZoneId, ZoneShape } from '../../../data/maps/types';
import { Collider, Motion, Position, Zone } from '../../components/core';
import type { SimServices } from '../../context';
import { isPhasing } from '../../status/ccFlags';
import { NeighbourFill, type MovementEnv, type NeighbourBuf } from './env';

/**
 * Server MovementEnv over the ECS world + spatial hash. Phasing units (CcFlags) are skipped both ways.
 * `solidSelf`: the queried unit counts as solid even while it phases, so it still sees the solid units around it
 * (a dash placing its unit off the bodies it ends on, while the dash still phases it).
 */
export function createWorldEnv(world: World, services: SimServices, opts: { readonly solidSelf?: boolean } = {}): MovementEnv {
  const solidSelf = opts.solidSelf === true;
  const near: EntityId[] = [];
  const fill = new NeighbourFill(); // keeps the nearest when more units than the buffer holds
  return {
    obstacles: services.obstacles,
    zoneShape: (zone: ZoneId): ZoneShape | undefined => services.zones.get(zone),
    neighbours(x, y, reach, zone, self, out: NeighbourBuf) {
      fill.begin(out, x, y);
      // Phasing ignores unit collision both ways: a phasing unit has no neighbours and is nobody's neighbour.
      // The lookups run only while some unit phases (CcFlagsSystem's count): usually none does.
      const anyPhasing = services.ccCounts.phasing > 0;
      if (anyPhasing && !solidSelf && isPhasing(world, self as EntityId)) {
        fill.end();
        return;
      }
      const spatial = services.spatial;
      spatial.queryCircle(x, y, reach + spatial.maxRadius, near);
      for (const other of near) {
        if (other === self || world.get(other, Zone)?.zone !== zone || (anyPhasing && isPhasing(world, other))) continue;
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
