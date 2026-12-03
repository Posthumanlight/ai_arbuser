import { NeighbourFill, type ArenaMapDef, type MovementEnv, type NeighbourBuf, type Vec2, type ZoneId, type ZoneShape } from '@arena/shared';
import { mirrorPhasing } from './mirrorTargetEnv';
import type { MirrorEntity, StateMirror } from './StateMirror';

/**
 * Client MovementEnv over the replicated mirror, for own-hero prediction (the server's is worldEnv over
 * the ECS). Neighbours are the other units at their latest server positions, with velocities from their
 * last two snapshots. A linear scan: the mirror holds at most a few hundred units, and the closure-based
 * `forEach` keeps the per-query path allocation-free.
 * `solidSelf` (as the server's worldEnv option): the queried unit sees the solid units around it even while its
 * synced flags say it phases (the predicted dash end is placed before the server's patch says it stopped phasing).
 */
export function createClientEnv(mirror: StateMirror, map: ArenaMapDef, opts: { readonly solidSelf?: boolean } = {}): MovementEnv {
  const solidSelf = opts.solidSelf === true;
  const zones = new Map<ZoneId, ZoneShape>(map.zones.map((z) => [z.id, z.shape]));
  const vel: Vec2 = { x: 0, y: 0 };
  // Query state, bound for `visit` (no closure per query).
  const fill = new NeighbourFill(); // keeps the nearest when more units than the buffer holds (as worldEnv)
  let qx = 0;
  let qy = 0;
  let qReach = 0;
  let qZone: ZoneId = 'arena';
  let qSelf = -1;
  let out: NeighbourBuf | null = null;

  const visit = (e: MirrorEntity): void => {
    if (e.eid === qSelf || mirrorPhasing(e.components)) return;
    if ((e.components.zone as { zone?: string } | undefined)?.zone !== qZone) return;
    const p = e.components.position as { x?: number; y?: number } | undefined;
    if (!p || typeof p.x !== 'number' || typeof p.y !== 'number') return;
    const r = (e.components.collider as { radius?: number } | undefined)?.radius ?? 0;
    const limit = qReach + r;
    if ((p.x - qx) ** 2 + (p.y - qy) ** 2 > limit * limit) return;
    const slot = fill.claim(p.x, p.y);
    if (slot < 0) return;
    const buf = out!;
    e.interp.velocity(vel);
    buf.x[slot] = p.x;
    buf.y[slot] = p.y;
    buf.r[slot] = r;
    buf.vx[slot] = vel.x;
    buf.vy[slot] = vel.y;
    buf.id[slot] = e.eid;
    fill.placed(slot);
  };

  return {
    obstacles: map.obstacles,
    zoneShape: (zone) => zones.get(zone),
    neighbours(x, y, reach, zone, self, buf) {
      qx = x;
      qy = y;
      qReach = reach;
      qZone = zone;
      qSelf = self;
      out = buf;
      fill.begin(buf, x, y);
      // Phasing (synced CcFlags) ignores unit collision both ways, as on the server's worldEnv.
      if (solidSelf || !mirrorPhasing(mirror.entities.get(String(self))?.components)) mirror.entities.forEach(visit);
      fill.end();
      out = null;
    },
  };
}
