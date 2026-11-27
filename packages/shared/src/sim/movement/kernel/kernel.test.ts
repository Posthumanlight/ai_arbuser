import { describe, expect, it } from 'vitest';
import { AVOIDANCE_TUNING } from '../../../data/movement';
import type { CircleObstacle, ZoneShape } from '../../../data/maps/types';
import {
  advancePath,
  avoidance,
  createHeading,
  createNeighbourBuf,
  createStepResult,
  integrateStep,
  overlapsAny,
  resolveStep,
  steerToPoint,
  moveDirection,
  moveTarget,
  NeighbourFill,
  type MovementEnv,
} from './index';

interface FakeUnit {
  id: number;
  x: number;
  y: number;
  r: number;
}

function fakeEnv(units: FakeUnit[], obstacles: CircleObstacle[] = [], shape?: ZoneShape): MovementEnv {
  return {
    zoneShape: () => shape,
    obstacles,
    neighbours(x, y, reach, _zone, self, out) {
      let n = 0;
      for (const u of units) {
        if (u.id === self || Math.hypot(u.x - x, u.y - y) > reach + u.r) continue;
        out.x[n] = u.x;
        out.y[n] = u.y;
        out.r[n] = u.r;
        out.id[n] = u.id;
        n++;
      }
      out.count = n;
    },
  };
}

const ARENA: ZoneShape = { kind: 'rect', x: -20, y: -20, w: 40, h: 40 };

describe('movement kernel', () => {
  it('resolveStep slides along a unit', () => {
    const env = fakeEnv([{ id: 2, x: 1, y: 0, r: 0.5 }], [], ARENA);
    const out = { x: 0, y: 0 };
    // Mover (r 0.5) at origin pushes diagonally into the unit; it should slide, not stop.
    resolveStep(env, 1, 'arena', 0.5, { x: 0, y: 0 }, { x: 0.4, y: 0.3 }, out);
    expect(Math.hypot(out.x - 1, out.y - 0)).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(out.y).toBeGreaterThan(0.1);
    expect(overlapsAny(env, 1, 'arena', 0.5, out)).toBe(false);
  });

  it('resolveStep stays when wedged', () => {
    // Two units pinch a gap narrower than the mover: no overlap-free position exists nearby.
    const env = fakeEnv(
      [
        { id: 2, x: 0, y: 0.8, r: 0.5 },
        { id: 3, x: 0, y: -0.8, r: 0.5 },
      ],
      [],
      { kind: 'rect', x: -20, y: -0.9, w: 40, h: 1.8 },
    );
    const out = { x: 0, y: 0 };
    resolveStep(env, 1, 'arena', 0.5, { x: -3, y: 0 }, { x: 0, y: 0 }, out);
    expect(out).toEqual({ x: -3, y: 0 });
  });

  it('avoidance passes on the right when the neighbour is dead ahead', () => {
    const nb = createNeighbourBuf(4);
    nb.count = 1;
    nb.x[0] = 1.5;
    nb.y[0] = 0;
    nb.r[0] = 0.5;
    nb.id[0] = 2;
    const out = { x: 0, y: 0 };
    avoidance(0, 0, 0.5, 1, 0, 3, nb, out, AVOIDANCE_TUNING);
    expect(out.y).toBeLessThan(0); // heading +x: right-hand side is -y
    expect(out.x).toBeGreaterThan(0);
    expect(Math.hypot(out.x, out.y)).toBeCloseTo(3, 6);
  });

  it('avoidance ignores a neighbour outrunning us, and reacts to one still too far to touch but closing fast', () => {
    const nb = createNeighbourBuf(4);
    nb.count = 1;
    nb.x[0] = 1.5;
    nb.y[0] = 0;
    nb.r[0] = 0.5;
    nb.vx[0] = 6; // faster than us, same way: the gap only grows
    const out = { x: 0, y: 0 };
    avoidance(0, 0, 0.5, 1, 0, 3, nb, out, AVOIDANCE_TUNING);
    expect(out).toEqual({ x: 3, y: 0 });
    nb.x[0] = 4; // 3 u beyond touching distance: harmless while it is idle, imminent head-on at a closing speed of 9 u/s
    nb.vx[0] = 0;
    avoidance(0, 0, 0.5, 1, 0, 3, nb, out, AVOIDANCE_TUNING);
    expect(out.y).toBe(0);
    nb.vx[0] = -6;
    avoidance(0, 0, 0.5, 1, 0, 3, nb, out, AVOIDANCE_TUNING);
    expect(out.y).toBeLessThan(0);
  });

  describe('boxed in (idle neighbours touching on several sides)', () => {
    /** Idle neighbours at the given angles, surfaces 0.1 from ours (all within the contact margin). */
    function ring(angles: number[]) {
      const nb = createNeighbourBuf(8);
      nb.count = angles.length;
      angles.forEach((a, i) => {
        nb.x[i] = Math.cos(a) * 1.1;
        nb.y[i] = Math.sin(a) * 1.1;
        nb.r[i] = 0.5;
        nb.id[i] = i + 2;
      });
      return nb;
    }
    const into = (nb: ReturnType<typeof ring>, out: { x: number; y: number }) =>
      Math.max(...Array.from({ length: nb.count }, (_, i) => (out.x * nb.x[i]! + out.y * nb.y[i]!) / 1.1));

    it('stops pressing into touching idle neighbours when one is straight ahead', () => {
      const nb = ring([0, 2.1, -2.1]);
      const out = { x: 0, y: 0 };
      avoidance(0, 0, 0.5, 1, 0, 3, nb, out, AVOIDANCE_TUNING);
      expect(into(nb, out)).toBeLessThanOrEqual(1e-3);
    });

    it('does not apply with only two contacts', () => {
      const nb = ring([0, 2.5]);
      const out = { x: 0, y: 0 };
      avoidance(0, 0, 0.5, 1, 0, 3, nb, out, AVOIDANCE_TUNING);
      expect(Math.hypot(out.x, out.y)).toBeCloseTo(3, 6);
    });

    it('does not apply when the contacts are behind', () => {
      const nb = ring([Math.PI, Math.PI - 0.9, Math.PI + 0.9]);
      const out = { x: 0, y: 0 };
      avoidance(0, 0, 0.5, 1, 0, 3, nb, out, AVOIDANCE_TUNING);
      expect(out.x).toBeCloseTo(3, 6);
      expect(out.y).toBeCloseTo(0, 6);
    });

    it('keeps an escape route open: a gap in the ring lets the unit slide out', () => {
      const nb = ring([0.3, 1.2, 2.0]); // all on the left, the right-hand side is open
      const out = { x: 0, y: 0 };
      avoidance(0, 0, 0.5, 1, 0, 3, nb, out, AVOIDANCE_TUNING);
      expect(Math.hypot(out.x, out.y)).toBeGreaterThan(0.5); // not frozen: it slides along the free side
      expect(into(nb, out)).toBeLessThanOrEqual(1e-3);
    });
  });

  it('avoidance leaves a clear path untouched', () => {
    const nb = createNeighbourBuf(4);
    const out = { x: 0, y: 0 };
    avoidance(0, 0, 0.5, 0, 1, 2, nb, out, AVOIDANCE_TUNING);
    expect(out.x).toBeCloseTo(0, 9);
    expect(out.y).toBeCloseTo(2, 9);
  });

  it('overlapsAny detects pillars and units', () => {
    const env = fakeEnv([{ id: 2, x: 5, y: 5, r: 0.5 }], [{ x: -5, y: -5, r: 1 }]);
    expect(overlapsAny(env, 1, 'arena', 0.5, { x: -5.5, y: -5 })).toBe(true);
    expect(overlapsAny(env, 1, 'arena', 0.5, { x: 5.4, y: 5 })).toBe(true);
    expect(overlapsAny(env, 1, 'arena', 0.5, { x: 0, y: 0 })).toBe(false);
    // `self` is excluded; null excludes nobody.
    expect(overlapsAny(env, 2, 'arena', 0.5, { x: 5, y: 5 })).toBe(false);
    expect(overlapsAny(env, null, 'arena', 0.5, { x: 5, y: 5 })).toBe(true);
  });

  it('advancePath skips waypoints within reach and reports isLast', () => {
    const pts = [
      { x: 0.1, y: 0 },
      { x: 5, y: 0 },
      { x: 5, y: 5 },
    ];
    const h = createHeading();
    advancePath(pts, 0, 0, 0, 9, 9, h);
    expect(h.index).toBe(1);
    expect(h.advanced).toBe(true);
    expect(h.isLast).toBe(false);
    expect(h.dist).toBeCloseTo(5, 9);
    expect(h.dx).toBeCloseTo(1, 9);
    expect(h.dy).toBeCloseTo(0, 9);
    // Standing on the second-to-last waypoint moves on to the final one.
    advancePath(pts, 1, 5, 0.05, 9, 9, h);
    expect(h.index).toBe(2);
    expect(h.isLast).toBe(true);
    expect(h.dy).toBeCloseTo(1, 9);
  });

  it('advancePath aims straight at the goal with no waypoints', () => {
    const h = createHeading();
    advancePath([], 0, 0, 0, 3, 4, h);
    expect(h.index).toBe(0);
    expect(h.advanced).toBe(false);
    expect(h.isLast).toBe(true);
    expect(h.dist).toBeCloseTo(5, 9);
    expect(h.dx).toBeCloseTo(0.6, 9);
    expect(h.dy).toBeCloseTo(0.8, 9);
  });

  it('integrateStep moves and reports facing; leaves facing unset below the minimum speed', () => {
    const env = fakeEnv([], [], ARENA);
    const r = createStepResult();
    const p = { x: 0, y: 0 };
    integrateStep(env, 1, 'arena', 0.5, p, 0, 2, 0.5, r);
    expect(r.x).toBeCloseTo(0, 9);
    expect(r.y).toBeCloseTo(1, 9);
    expect(r.faced).toBe(true);
    expect(r.facing).toBeCloseTo(Math.PI / 2, 9);
    integrateStep(env, 1, 'arena', 0.5, p, 0.001, 0, 0.5, r);
    expect(r.x).toBeCloseTo(0.0005, 9);
    expect(r.faced).toBe(false);
  });

  it('steerToPoint: full speed far away, slows into the final point, then reports the move finished', () => {
    const h = createHeading();
    const track = { lastDist: Infinity, stuckTicks: 0 };
    const dt = 0.05;
    expect(steerToPoint([], 0, 0, 0, 3, 4, 5, dt, track, h)).toBeCloseTo(5, 9);
    expect(h.dx).toBeCloseTo(0.6, 9);
    expect(track.lastDist).toBeCloseTo(5, 9);
    const near = steerToPoint([], 0, 2.82, 3.76, 3, 4, 5, dt, track, h); // 0.3 away: arrive slowdown
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(5);
    expect(steerToPoint([], 0, 2.99, 4, 3, 4, 5, dt, track, h)).toBe(-1); // within the arrive epsilon
    expect(track).toEqual({ lastDist: Infinity, stuckTicks: 0 }); // reset for the next move
  });

  it('steerToPoint: a blocked destination close by ends the move after the no-progress ticks', () => {
    const h = createHeading();
    const track = { lastDist: Infinity, stuckTicks: 0 };
    let result = 0;
    let ticks = 0;
    while (result >= 0 && ticks < 50) {
      result = steerToPoint([], 0, 0, 0, 1, 0, 5, 0.05, track, h); // never gets closer
      ticks++;
    }
    expect(result).toBe(-1);
    expect(ticks).toBeGreaterThan(5);
    expect(ticks).toBeLessThan(15);
  });

  it('steerToPoint: advancing to a new waypoint resets no-progress tracking', () => {
    const h = createHeading();
    const track = { lastDist: 0.1, stuckTicks: 6 };
    steerToPoint([{ x: 0.05, y: 0 }, { x: 4, y: 0 }], 0, 0, 0, 4, 0, 5, 0.05, track, h);
    expect(h.index).toBe(1);
    expect(track.stuckTicks).toBe(0);
    expect(track.lastDist).toBeCloseTo(4, 9);
  });

  it('moveDirection: unit vector, false for no direction; moveTarget: clamped into the zone, false when not finite', () => {
    const v = { x: 9, y: 9 };
    expect(moveDirection(3, 4, v)).toBe(true);
    expect(v.x).toBeCloseTo(0.6, 12);
    expect(v.y).toBeCloseTo(0.8, 12);
    expect(moveDirection(0, 0, v)).toBe(false);
    expect(moveDirection(Number.NaN, 1, v)).toBe(false);
    expect(moveTarget(30, 0, 0.5, ARENA, v)).toBe(true);
    expect(v).toEqual({ x: 19.5, y: 0 });
    expect(moveTarget(3, -2, 0.5, undefined, v)).toBe(true);
    expect(v).toEqual({ x: 3, y: -2 });
    expect(moveTarget(Number.POSITIVE_INFINITY, 0, 0.5, ARENA, v)).toBe(false);
  });

  it('NeighbourFill keeps the nearest units when there are more than the buffer holds', () => {
    const buf = createNeighbourBuf(3);
    const fill = new NeighbourFill();
    fill.begin(buf, 0, 0);
    for (const [id, x] of [
      [1, 5],
      [2, 1],
      [3, 4],
      [4, 2],
      [5, 9],
      [6, 3],
    ] as const) {
      const slot = fill.claim(x, 0);
      if (slot < 0) continue;
      buf.x[slot] = x;
      buf.y[slot] = 0;
      buf.id[slot] = id;
      fill.placed(slot);
    }
    fill.end();
    expect(buf.count).toBe(3);
    expect([...buf.id].sort()).toEqual([2, 4, 6]);
  });
});
