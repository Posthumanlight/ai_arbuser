import { NavGrid } from '../sim/movement/navGrid';
import type { ArenaMapDef } from './maps/types';
import type { UnitDef } from './units/types';

export interface DataRegistry {
  unit(id: string): UnitDef;
  units(): readonly UnitDef[];
  map(): ArenaMapDef;
}

/** Validates all content once at load; throws one error listing every problem. */
export function buildRegistry(raw: { units: readonly UnitDef[]; map: ArenaMapDef }): DataRegistry {
  const errors: string[] = [];
  const byId = new Map<string, UnitDef>();
  for (const u of raw.units) {
    if (byId.has(u.id)) errors.push(`${u.id}: duplicate unit id`);
    if (!(Number.isFinite(u.radius) && u.radius > 0)) errors.push(`${u.id}: radius must be a positive finite number`);
    if (u.radius > raw.map.navClearance + 1e-9) {
      errors.push(`${u.id}: radius ${u.radius} exceeds the map's navClearance ${raw.map.navClearance} (paths would not fit it)`);
    }
    for (const [k, v] of Object.entries(u.stats)) if (!Number.isFinite(v)) errors.push(`${u.id}: stat ${k} is not finite`);
    byId.set(u.id, u);
  }
  const grid = new NavGrid(raw.map);
  for (const z of raw.map.zones) {
    for (const p of z.spawnPoints) {
      const c = grid.worldToCell(p.x, p.y);
      if (grid.zoneAt(c.cx, c.cy) !== z.id) errors.push(`map: spawn point (${p.x}, ${p.y}) is not walkable in zone ${z.id}`);
    }
  }
  if (errors.length > 0) throw new Error(`Invalid game data:\n- ${errors.join('\n- ')}`);

  return {
    unit(id) {
      const u = byId.get(id);
      if (!u) throw new Error(`Unknown unit '${id}'`);
      return u;
    },
    units: () => raw.units,
    map: () => raw.map,
  };
}
