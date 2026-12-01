import { describe, expect, it } from 'vitest';
import { NavGrid } from '../../sim/movement/navGrid';
import { POS_SYNC_RANGE } from '../../net/sync';
import { HERO_TEAMS, teamArena } from '../teams';
import { ARENA_MAP } from './arena';
import { MATCH_LAYOUT, MATCH_MAP } from './match';
import { shapeBounds as box, shapesOverlap } from './shapes';

describe('MATCH_MAP', () => {
  it('has one arena per hero team plus the pvp zone', () => {
    expect(MATCH_MAP.zones.map((z) => z.id)).toEqual([...HERO_TEAMS.map(teamArena), 'pvp']);
  });

  it('zones are pairwise disjoint and inside the sync position range', () => {
    const boxes = MATCH_MAP.zones.map((z) => box(z.shape));
    for (const b of boxes) {
      expect(Math.max(Math.abs(b.x0), Math.abs(b.x1), Math.abs(b.y0), Math.abs(b.y1))).toBeLessThanOrEqual(POS_SYNC_RANGE);
    }
    const zs = MATCH_MAP.zones;
    for (let i = 0; i < zs.length; i++) for (let j = i + 1; j < zs.length; j++) expect(shapesOverlap(zs[i]!.shape, zs[j]!.shape)).toBe(false);
    expect(shapesOverlap({ kind: 'circle', cx: 0, cy: 0, r: 2 }, { kind: 'rect', x: 1, y: 1, w: 4, h: 4 })).toBe(true);
    expect(shapesOverlap({ kind: 'circle', cx: 0, cy: 0, r: 1 }, { kind: 'rect', x: 1, y: 1, w: 4, h: 4 })).toBe(false);
  });

  it('every arena copies the template: its pillars and spawn points, offset to its centre', () => {
    expect(MATCH_MAP.obstacles).toHaveLength(ARENA_MAP.obstacles.length * HERO_TEAMS.length);
    const tpl = ARENA_MAP.zones.find((z) => z.id === 'arena')!;
    HERO_TEAMS.forEach((team, k) => {
      const z = MATCH_MAP.zones.find((zz) => zz.id === teamArena(team))!;
      const c = MATCH_LAYOUT.centres[k]!;
      expect(z.shape).toMatchObject({ kind: 'circle', cx: c.x, cy: c.y });
      expect(z.spawnPoints).toEqual(tpl.spawnPoints.map((p) => ({ x: p.x + c.x, y: p.y + c.y })));
    });
  });

  it('the pvp zone has two sides of three spawn points', () => {
    expect(MATCH_MAP.zones.find((z) => z.id === 'pvp')!.spawnPoints).toHaveLength(6);
  });

  it('the nav grid resolves each arena centre to its zone', () => {
    const grid = new NavGrid(MATCH_MAP);
    HERO_TEAMS.forEach((team, k) => {
      const c = MATCH_LAYOUT.centres[k]!;
      const cell = grid.worldToCell(c.x, c.y);
      expect(grid.zoneAt(cell.cx, cell.cy)).toBe(teamArena(team));
    });
  });
});

describe('registry zone checks', () => {
  const units = [] as const;
  it('accepts MATCH_MAP', async () => {
    const { buildRegistry } = await import('../registry');
    expect(() => buildRegistry({ units, map: MATCH_MAP })).not.toThrow();
  });
  it('rejects overlapping zones, duplicate ids and zones outside the sync range', async () => {
    const { buildRegistry } = await import('../registry');
    const z = MATCH_MAP.zones;
    expect(() => buildRegistry({ units, map: { ...MATCH_MAP, zones: [...z, { ...z[0]!, id: 'extra' }] } })).toThrow(/overlap/);
    expect(() => buildRegistry({ units, map: { ...MATCH_MAP, zones: [...z, { ...z[4]!, shape: { kind: 'rect', x: 100, y: 0, w: 4, h: 4 } }] } })).toThrow(/duplicate zone|sync range/);
    expect(() => buildRegistry({ units, map: { ...MATCH_MAP, zones: [z[0]!, { id: 'far', shape: { kind: 'rect', x: 60, y: 0, w: 8, h: 4 }, spawnPoints: [] }] } })).toThrow(/sync range/);
  });
});
