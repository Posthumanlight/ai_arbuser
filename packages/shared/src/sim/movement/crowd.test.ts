import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Collider, Motion, Position } from '../components/core';
import type { PlayerId } from '../intents/types';

const STUCK_LIMIT_TICKS = 60; // 3 s at 20 Hz
const ROW_GAP = 1.1; // rows almost touch: the crowds must interleave to pass
const COL_GAP = 1.6;

/** Two 3x5 blocks of 15 units that swap sides, each unit walking to its mirror position. */
function crossingCrowds(): { t: TestWorld; ids: EntityId[] } {
  const t = createTestWorld();
  const ids: EntityId[] = [];
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 5; r++) {
      const y = (r - 2) * ROW_GAP;
      const left = `l${c}_${r}` as PlayerId;
      const right = `r${c}_${r}` as PlayerId;
      ids.push(t.spawn({ x: -9 - c * COL_GAP, y }, { owner: left }));
      ids.push(t.spawn({ x: 9 + c * COL_GAP, y }, { owner: right }));
      t.intent(left, { type: 'moveTo', x: 9 + c * COL_GAP, y });
      t.intent(right, { type: 'moveTo', x: -9 - c * COL_GAP, y });
    }
  }
  return { t, ids };
}

function maxOverlap(t: TestWorld, ids: readonly EntityId[]): number {
  let worst = 0;
  for (let i = 0; i < ids.length; i++) {
    const a = t.sim.world.getOrThrow(ids[i]!, Position);
    const ra = t.sim.world.getOrThrow(ids[i]!, Collider).radius;
    for (let j = i + 1; j < ids.length; j++) {
      const b = t.sim.world.getOrThrow(ids[j]!, Position);
      const rb = t.sim.world.getOrThrow(ids[j]!, Collider).radius;
      worst = Math.max(worst, ra + rb - Math.hypot(a.x - b.x, a.y - b.y));
    }
  }
  return worst;
}

describe('crowd avoidance', () => {
  it('two crowds of 15 crossing never overlap (≤ 1e-6)', () => {
    const { t, ids } = crossingCrowds();
    for (let k = 0; k < 260; k++) {
      t.step();
      expect(maxOverlap(t, ids)).toBeLessThanOrEqual(1e-6);
    }
  });

  it('no unit is stuck > 3 s in open space', () => {
    const { t, ids } = crossingCrowds();
    // Units that arrive leave the field: a unit parked on a neighbour's destination is a different
    // problem (destination crowding, see hasArrived) than the crossing this test is about.
    let live = ids;
    let worst = 0;
    for (let k = 0; k < 400 && live.length > 0; k++) {
      t.step();
      const keep: EntityId[] = [];
      for (const e of live) {
        const m = t.sim.world.getOrThrow(e, Motion);
        worst = Math.max(worst, m.stuckTicks);
        if (m.goal === null) t.sim.despawn(e);
        else keep.push(e);
      }
      live = keep;
    }
    expect(live).toHaveLength(0); // everybody reached their goal
    expect(worst).toBeLessThan(STUCK_LIMIT_TICKS);
  });

  it('head-on units start sidestepping from further than the old 1.2 u reach (reach covers the 0.5 s horizon)', () => {
    const t = createTestWorld();
    const A = 'a' as PlayerId;
    const B = 'b' as PlayerId;
    const a = t.spawn({ x: -4, y: 0 }, { owner: A });
    const b = t.spawn({ x: 4, y: 0 }, { owner: B });
    t.intent(A, { type: 'moveDir', dx: 1, dy: 0 }); // straight lines: a planned path has cell-centre waypoints that bend slightly
    t.intent(B, { type: 'moveDir', dx: -1, dy: 0 });
    let firstDeviation = -1;
    for (let k = 0; k < 40 && firstDeviation < 0; k++) {
      t.step();
      if (Math.abs(t.pos(a).y) > 0.01 || Math.abs(t.pos(b).y) > 0.01) firstDeviation = k;
    }
    // Closing at 10 u/s, the old reach (surfaces within 1.2 u, i.e. centres 2.2 u apart) only sees the other
    // unit after ~0.58 s (tick ~8 incl. spatial-bucket slack). The horizon-based reach sees it at ~6 u (tick ~4).
    expect(firstDeviation, `first deviation at tick ${firstDeviation}`).toBeGreaterThanOrEqual(0);
    expect(firstDeviation).toBeLessThan(6);
  });

  it('two adjacent units swapping sides both reach their goals (no deadlock)', () => {
    const t = createTestWorld();
    const A = 'a' as PlayerId;
    const B = 'b' as PlayerId;
    const a = t.spawn({ x: 0, y: 0 }, { owner: A });
    const b = t.spawn({ x: 1.05, y: 0 }, { owner: B });
    t.intent(A, { type: 'moveTo', x: 6, y: 0 });
    t.intent(B, { type: 'moveTo', x: -5, y: 0 });
    t.step(300);
    expect(Math.hypot(t.pos(a).x - 6, t.pos(a).y)).toBeLessThan(0.1);
    expect(Math.hypot(t.pos(b).x + 5, t.pos(b).y)).toBeLessThan(0.1);
  });
});
