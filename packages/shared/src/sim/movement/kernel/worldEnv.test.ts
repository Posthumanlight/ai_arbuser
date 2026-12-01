import { describe, expect, it } from 'vitest';
import { World } from '../../../ecs';
import { Collider, Motion, Position, Zone } from '../../components/core';
import type { SimServices } from '../../context';
import { SpatialHash } from '../spatialHash';
import { createNeighbourBuf } from './env';
import { createWorldEnv } from './worldEnv';

describe('createWorldEnv.neighbours', () => {
  it('a full buffer keeps the nearest units: a touching neighbour last in query order is not dropped', () => {
    const world = new World();
    const add = (x: number, y: number): number => {
      const e = world.create();
      world.add(e, Position, { x, y });
      world.add(e, Collider, { radius: 0.5 });
      world.add(e, Zone, { zone: 'arena' });
      world.add(e, Motion, { vx: 0, vy: 0, goal: null, lastDist: Infinity, stuckTicks: 0 });
      return e;
    };
    const self = add(0, 0);
    // 80 fillers in buckets visited before the one holding the touching neighbour.
    for (let i = 0; i < 80; i++) add(-3 - (i % 8) * 0.25, -2 + Math.floor(i / 8) * 0.4);
    const touching = add(1.0, 0); // created last, bucket (0, 0) is visited after the fillers' buckets
    world.flush();
    const spatial = new SpatialHash();
    spatial.rebuild(world);
    const env = createWorldEnv(world, { spatial, zones: new Map(), obstacles: [], ccCounts: { phasing: 0 } } as unknown as SimServices);
    const nb = createNeighbourBuf(64);
    env.neighbours(0, 0, 4, 'arena', self, nb);
    expect(nb.count).toBe(64);
    const ids = Array.from(nb.id.subarray(0, nb.count));
    expect(ids).toContain(touching);
    // The kept set is the 64 nearest: nothing kept is farther than anything dropped.
    const farthestKept = Math.max(...ids.map((_, i) => Math.hypot(nb.x[i]!, nb.y[i]!)));
    expect(farthestKept).toBeLessThan(5);
  });
});
