import type { Vec2 } from '../../math/vec2';
import { HERO_TEAMS, teamArena } from '../teams';
import { ARENA_MAP } from './arena';
import type { ArenaMapDef, ZoneDef } from './types';

/**
 * Where the team arenas and the PvP arena sit (ADR 0013, my call): a 2×2 grid of team arenas (radius 18,
 * 12 units apart) around a 16×16 PvP arena in the centre. Everything stays inside the ±64 sync range.
 */
export const MATCH_LAYOUT = {
  centres: [
    { x: -24, y: -24 },
    { x: 24, y: -24 },
    { x: -24, y: 24 },
    { x: 24, y: 24 },
  ] as readonly Vec2[],
  pvp: { kind: 'rect' as const, x: -8, y: -8, w: 16, h: 16 },
  /** PvP spawn points: side A on the left, side B on the right, 3 each. */
  pvpSpawns: [
    { x: -5, y: -3 },
    { x: -5, y: 0 },
    { x: -5, y: 3 },
    { x: 5, y: -3 },
    { x: 5, y: 0 },
    { x: 5, y: 3 },
  ] as readonly Vec2[],
};

const shift = (p: Vec2, o: Vec2): Vec2 => ({ x: p.x + o.x, y: p.y + o.y });

/**
 * One map for a match: the template's `arena` zone (shape, spawn points, pillars) copied once per hero team
 * at the layout centres (`arena1`…`arena4`), plus the `pvp` zone. Pure data, shared by server and client.
 */
export function buildMatchMap(template: ArenaMapDef, layout = MATCH_LAYOUT): ArenaMapDef {
  const tpl = template.zones.find((z) => z.id === 'arena');
  if (!tpl || tpl.shape.kind !== 'circle') throw new Error('match map template needs a circular `arena` zone');
  const { cx, cy, r } = tpl.shape;
  const zones: ZoneDef[] = HERO_TEAMS.map((team, k) => {
    const c = layout.centres[k]!;
    const off = { x: c.x - cx, y: c.y - cy };
    return { id: teamArena(team), shape: { kind: 'circle', cx: c.x, cy: c.y, r }, spawnPoints: tpl.spawnPoints.map((p) => shift(p, off)) };
  });
  zones.push({ id: 'pvp', shape: layout.pvp, spawnPoints: layout.pvpSpawns });
  const obstacles = HERO_TEAMS.flatMap((_, k) => {
    const c = layout.centres[k]!;
    const off = { x: c.x - cx, y: c.y - cy };
    return template.obstacles.map((o) => ({ x: o.x + off.x, y: o.y + off.y, r: o.r }));
  });
  return { cellSize: template.cellSize, navClearance: template.navClearance, zones, blocked: [], obstacles };
}

/** The match map (4 team arenas + PvP arena), built from the v1 arena template. */
export const MATCH_MAP: ArenaMapDef = buildMatchMap(ARENA_MAP);
