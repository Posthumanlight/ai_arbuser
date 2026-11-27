import { describe, expect, it } from 'vitest';
import { ARENA_MAP } from '../../data/maps/arena';
import { NavGrid } from './navGrid';

describe('NavGrid', () => {
  const grid = new NavGrid(ARENA_MAP);

  it("arena centre cell is walkable and zoneAt is 'arena'", () => {
    const { cx, cy } = grid.worldToCell(0, 0);
    expect(grid.walkable(cx, cy)).toBe(true);
    expect(grid.zoneAt(cx, cy)).toBe('arena');
  });

  it('cell just outside r=18 is not walkable', () => {
    const { cx, cy } = grid.worldToCell(18.3, 0);
    expect(grid.walkable(cx, cy)).toBe(false);
  });

  it('duel zone cells belong to the duel zone', () => {
    const { cx, cy } = grid.worldToCell(38, 0);
    expect(grid.zoneAt(cx, cy)).toBe('duel');
  });

  it('nearestWalkable from outside the arena lands inside the arena', () => {
    const p = grid.nearestWalkable(30, -30, 'arena');
    expect(p).not.toBeNull();
    expect(Math.hypot(p!.x, p!.y)).toBeLessThan(18);
  });

  it('cells inside a pillar, inflated by the unit clearance, are not walkable', () => {
    const p = ARENA_MAP.obstacles[0]!;
    const inside = grid.worldToCell(p.x, p.y);
    expect(grid.walkable(inside.cx, inside.cy)).toBe(false);
    const nearRim = grid.worldToCell(p.x + p.r + ARENA_MAP.navClearance * 0.5, p.y);
    expect(grid.walkable(nearRim.cx, nearRim.cy)).toBe(false);
  });

  it('the band within one clearance of the arena edge is not walkable', () => {
    const { cx, cy } = grid.worldToCell(17.8, 0);
    expect(grid.walkable(cx, cy)).toBe(false);
    const ok = grid.worldToCell(17.2, 0);
    expect(grid.walkable(ok.cx, ok.cy)).toBe(true);
  });

  it('cellCenter inverts worldToCell', () => {
    const { cx, cy } = grid.worldToCell(3.3, -7.9);
    const c = grid.cellCenter(cx, cy);
    expect(Math.abs(c.x - 3.3)).toBeLessThanOrEqual(0.25);
    expect(Math.abs(c.y + 7.9)).toBeLessThanOrEqual(0.25);
  });
});
