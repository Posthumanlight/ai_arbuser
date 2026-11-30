import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { CHASER_UNIT } from '../../data/units/chaser';
import { createTestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { firstOnRay, type RayHit, type RayQuery } from './firstOnRay';
import { createWorldTargetEnv } from './worldTargetEnv';

const PILLAR_MAP = { ...OPEN_ARENA_MAP, obstacles: [{ x: 3, y: 0, r: 0.7 }] };

function setup(map = OPEN_ARENA_MAP) {
  const t = createTestWorld({ map });
  const hero = t.spawn({ x: 0, y: 0 });
  const chaser = (x: number, y: number): EntityId => t.sim.spawnUnit(CHASER_UNIT.id, { at: { x, y }, zone: 'arena', team: 'enemies' });
  const env = () => {
    t.sim.services.spatial.rebuild(t.sim.world);
    return createWorldTargetEnv(t.sim.world, t.sim.services);
  };
  const ray = (over: Partial<RayQuery> = {}): RayQuery => ({
    seeker: { self: hero, team: 'heroes', zone: 'arena' },
    filter: { team: 'enemy' },
    x: 0,
    y: 0,
    dirX: 1,
    dirY: 0,
    length: 10,
    radius: 0.3,
    ...over,
  });
  return { t, hero, chaser, env, ray };
}

const hit = (): RayHit => ({ target: null, distance: 0, blocked: false });

describe('firstOnRay', () => {
  it('hits the nearest of three in line', () => {
    const { chaser, env, ray } = setup();
    chaser(7, 0);
    const first = chaser(3, 0);
    chaser(5, 0);
    const out = hit();
    firstOnRay(env(), ray(), out);
    expect(out.target).toBe(first);
    expect(out.distance).toBeCloseTo(3 - 0.4 - 0.3, 6); // combined radii
    expect(out.blocked).toBe(false);
  });

  it('ignores allies', () => {
    const { t, chaser, env, ray } = setup();
    t.spawn({ x: 2, y: 0 });
    const enemy = chaser(5, 0);
    const out = hit();
    firstOnRay(env(), ray(), out);
    expect(out.target).toBe(enemy);
  });

  it('is blocked by a pillar', () => {
    const { chaser, env, ray } = setup(PILLAR_MAP);
    chaser(6, 0);
    const out = hit();
    firstOnRay(env(), ray(), out);
    expect(out.target).toBeNull();
    expect(out.blocked).toBe(true);
    expect(out.distance).toBeCloseTo(3 - 0.7 - 0.3, 6);
  });

  it('stops at the zone edge', () => {
    const { env, ray } = setup();
    const shape = OPEN_ARENA_MAP.zones.find((z) => z.id === 'arena')!.shape;
    const r = shape.kind === 'circle' ? shape.r : 0;
    const out = hit();
    firstOnRay(env(), ray({ length: 100 }), out);
    expect(out.target).toBeNull();
    expect(out.blocked).toBe(true);
    expect(out.distance).toBeCloseTo(r - 0.3, 6);
  });

  it('accounts for the target radius', () => {
    const { chaser, env, ray } = setup();
    const grazed = chaser(4, 0.65); // 0.3 + 0.4 = 0.7 > 0.65
    const out = hit();
    firstOnRay(env(), ray(), out);
    expect(out.target).toBe(grazed);
  });

  it('reaches nothing past its length', () => {
    const { chaser, env, ray } = setup();
    chaser(8, 0);
    const out = hit();
    firstOnRay(env(), ray({ length: 5 }), out);
    expect(out.target).toBeNull();
    expect(out.blocked).toBe(false);
    expect(out.distance).toBe(5);
  });
});
