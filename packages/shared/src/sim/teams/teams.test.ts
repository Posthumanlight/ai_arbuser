import { describe, expect, it } from 'vitest';
import { MATCH_MAP, MATCH_LAYOUT } from '../../data/maps/match';
import { CHASER_UNIT } from '../../data/units/chaser';
import { HERO_TEAMS, isHeroTeam, teamArena } from '../../data/teams';
import { createTestWorld } from '../../testing/createTestWorld';
import { Brain } from '../ai/components';
import { Collider, Position, Zone } from '../components/core';
import { canInteract } from '../targeting/canInteract';

describe('teams', () => {
  it('teamArena and isHeroTeam', () => {
    expect(teamArena('team3')).toBe('arena3');
    expect(HERO_TEAMS).toEqual(['team1', 'team2', 'team3', 'team4']);
    expect(isHeroTeam('team2')).toBe(true);
    expect(isHeroTeam('enemies')).toBe(false);
  });

  it('heroes of two teams are enemies to canInteract (same zone)', () => {
    const t = createTestWorld({ combat: false });
    const a = t.spawn({ x: 0, y: 0 }, { team: 'team1' });
    const b = t.spawn({ x: 3, y: 0 }, { team: 'team2' });
    const c = t.spawn({ x: -3, y: 0 }, { team: 'team1' });
    t.step();
    const seeker = { self: a, team: 'team1' as const, zone: 'arena' };
    expect(canInteract(t.sim.services.targets, seeker, b, { team: 'enemy' })).toBe(true);
    expect(canInteract(t.sim.services.targets, seeker, c, { team: 'enemy' })).toBe(false);
  });

  it('arenas are isolated: a chaser in arena2 only ever chases the arena2 hero, no unit leaves its zone', () => {
    const t = createTestWorld({ map: MATCH_MAP, combat: false });
    const [c1, c2] = [MATCH_LAYOUT.centres[0]!, MATCH_LAYOUT.centres[1]!];
    const h1 = t.spawn({ x: c1.x, y: c1.y }, { team: 'team1', zone: 'arena1' });
    const h2 = t.spawn({ x: c2.x + 6, y: c2.y }, { team: 'team2', zone: 'arena2' });
    const chaser = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: c2.x - 6, y: c2.y }, zone: 'arena2', team: 'enemies' });
    const zones = new Map([h1, h2, chaser].map((e) => [e, t.sim.world.getOrThrow(e, Zone).zone]));
    for (let i = 0; i < 100; i++) {
      t.step();
      const target = t.sim.world.get(chaser, Brain)?.target;
      if (target !== null && target !== undefined) expect(target).toBe(h2);
      for (const [e, z] of zones) expect(t.sim.world.getOrThrow(e, Zone).zone).toBe(z);
    }
    const p = t.sim.world.getOrThrow(chaser, Position);
    const h1p = t.pos(h1);
    expect(Math.hypot(p.x - h1p.x, p.y - h1p.y)).toBeGreaterThan(20);
    expect(Math.hypot(p.x - c2.x, p.y - c2.y)).toBeLessThanOrEqual(18 + t.sim.world.getOrThrow(chaser, Collider).radius);
  });
});
