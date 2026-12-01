import type { ZoneId } from '../../../data/maps/types';
import type { Vec2 } from '../../../math/vec2';
import type { System } from '../../context';
import { Motion, Position, UnitKind, Zone } from '../../components/core';
import { isActive } from '../../combat/life';
import { isTargetable } from '../../status/ccFlags';

/** Fields are rebuilt this often per zone (engine tuning). Zones are staggered by index. */
export const FLOW_REBUILD_INTERVAL = 5;

/**
 * Rebuilds each zone's flow field from the living, targetable heroes in it, every few ticks and only while some
 * unit in the zone follows a flow goal (a field nobody reads is not worth a Dijkstra).
 * A zone's first rebuild (or one after a gap) happens on the tick it is needed.
 */
export function createFlowFieldSystem(): System {
  const sources = new Map<ZoneId, Vec2[]>();
  const demand = new Set<ZoneId>();
  const lastBuilt = new Map<ZoneId, number>();
  return {
    name: 'FlowFieldSystem',
    phase: 'movement',
    run(world, ctx) {
      const { flow, occupancy } = ctx.services;
      for (const list of sources.values()) list.length = 0;
      demand.clear();
      for (const e of world.query(Motion, Zone).entities) {
        if (world.getOrThrow(e, Motion).goal?.kind === 'flow') demand.add(world.getOrThrow(e, Zone).zone);
      }
      if (demand.size === 0) return;
      for (const e of world.query(UnitKind, Position, Zone).entities) {
        // Creeps do not hunt an untargetable hero (status-effects.md): it is no flow source.
        if (world.getOrThrow(e, UnitKind).kind !== 'hero' || !isActive(world, e) || !isTargetable(world, e)) continue;
        const zone = world.getOrThrow(e, Zone).zone;
        if (!demand.has(zone)) continue;
        let list = sources.get(zone);
        if (!list) sources.set(zone, (list = []));
        list.push(world.getOrThrow(e, Position));
      }
      const zones = flow.zones;
      for (let i = 0; i < zones.length; i++) {
        const zone = zones[i]!;
        if (!demand.has(zone)) continue;
        const field = flow.field(zone)!;
        const list = sources.get(zone);
        const n = list?.length ?? 0;
        const last = lastBuilt.get(zone) ?? Number.NEGATIVE_INFINITY;
        const firstSource = n > 0 && field.sourceCount === 0;
        const clear = n === 0 && field.sourceCount > 0;
        const stale = ctx.tick - last > FLOW_REBUILD_INTERVAL;
        if (firstSource || clear || stale || (n > 0 && (ctx.tick + i) % FLOW_REBUILD_INTERVAL === 0)) {
          field.rebuild(list ?? [], zone, occupancy);
          lastBuilt.set(zone, ctx.tick);
        }
      }
    },
  };
}
