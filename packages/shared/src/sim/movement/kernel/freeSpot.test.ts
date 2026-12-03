import { describe, expect, it } from 'vitest';
import type { CircleObstacle, ZoneShape } from '../../../data/maps/types';
import { freeSpot, overlapsAny, type MovementEnv } from './index';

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
        out.vx[n] = 0;
        out.vy[n] = 0;
        out.id[n] = u.id;
        n++;
      }
      out.count = n;
    },
  };
}

const ARENA: ZoneShape = { kind: 'rect', x: -20, y: -20, w: 40, h: 40 };
const MOVER = 1;
const R = 0.5;
/** A creep-sized body at the origin. */
const BODY: FakeUnit = { id: 2, x: 0, y: 0, r: 0.4 };
const TOUCH = R + BODY.r;

describe('freeSpot (shared by spawn, revive, phasing end and dash end; client prediction too)', () => {
  it('a free start is kept', () => {
    const env = fakeEnv([BODY], [], ARENA);
    expect(freeSpot(env, { x: 3, y: 0 }, R, 'arena', MOVER)).toEqual({ x: 3, y: 0 });
  });

  it('without a preferred direction: the ring search as before (first free angle from +x)', () => {
    const env = fakeEnv([BODY], [], ARENA);
    const p = freeSpot(env, { x: 0, y: 0 }, R, 'arena', MOVER);
    expect(p.x).toBeCloseTo(1, 9); // ring 4 (4 × 0.25), angle 0
    expect(p.y).toBeCloseTo(0, 9);
  });

  it.each([
    ['west', -1, 0],
    ['east', 1, 0],
    ['north', 0, 1],
    ['diagonal', Math.SQRT1_2, -Math.SQRT1_2],
  ])('a preferred direction (%s) continues beyond the body along it, touching its far surface', (_name, dx, dy) => {
    const env = fakeEnv([BODY], [], ARENA);
    const p = freeSpot(env, { x: 0, y: 0 }, R, 'arena', MOVER, { x: dx, y: dy });
    expect(p.x).toBeCloseTo(dx * TOUCH, 6);
    expect(p.y).toBeCloseTo(dy * TOUCH, 6);
    expect(overlapsAny(env, MOVER, 'arena', R, p)).toBe(false);
  });

  it('ending short of the body centre still continues forward (not back where the mover came from)', () => {
    const env = fakeEnv([BODY], [], ARENA);
    // Stopped 0.3 before the centre while heading west: the nearest free spot would be behind (east).
    const p = freeSpot(env, { x: 0.3, y: 0 }, R, 'arena', MOVER, { x: -1, y: 0 });
    expect(p.x).toBeCloseTo(-TOUCH, 6);
    expect(p.y).toBeCloseTo(0, 9);
  });

  it('passes a chain of touching bodies along the direction', () => {
    const second: FakeUnit = { id: 3, x: -0.8, y: 0, r: 0.4 };
    const env = fakeEnv([BODY, second], [], ARENA);
    const p = freeSpot(env, { x: 0, y: 0 }, R, 'arena', MOVER, { x: -1, y: 0 });
    expect(p.x).toBeCloseTo(second.x - (R + second.r), 6);
    expect(overlapsAny(env, MOVER, 'arena', R, p)).toBe(false);
  });

  it('a blocked forward spot (pillar) falls back to the nearest free spot, searched from the direction outward', () => {
    const pillar: CircleObstacle = { x: -1.5, y: 0, r: 0.7 };
    const env = fakeEnv([BODY], [pillar], ARENA);
    const p = freeSpot(env, { x: 0, y: 0 }, R, 'arena', MOVER, { x: -1, y: 0 });
    expect(overlapsAny(env, MOVER, 'arena', R, p)).toBe(false);
    // Ring 4 (1.0): west and ±22.5°/±45° from west touch the pillar; ±67.5° is the first free pair (+ side first).
    const a = Math.PI + (3 * Math.PI) / 8;
    expect(p.x).toBeCloseTo(Math.cos(a), 9);
    expect(p.y).toBeCloseTo(Math.sin(a), 9);
  });

  it('a forward spot outside the zone falls back too', () => {
    const edge: ZoneShape = { kind: 'rect', x: -0.6, y: -20, w: 40, h: 40 }; // west edge 0.1 past the start
    const env = fakeEnv([BODY], [], edge);
    const p = freeSpot(env, { x: 0, y: 0 }, R, 'arena', MOVER, { x: -1, y: 0 });
    expect(overlapsAny(env, MOVER, 'arena', R, p)).toBe(false);
    expect(p.x).toBeGreaterThanOrEqual(-0.1 - 1e-9);
  });

  it('is deterministic', () => {
    const env = fakeEnv([BODY, { id: 3, x: -0.8, y: 0.3, r: 0.4 }], [{ x: -2, y: 0.5, r: 0.7 }], ARENA);
    const a = freeSpot(env, { x: 0.1, y: 0 }, R, 'arena', MOVER, { x: -0.8, y: 0.6 });
    const b = freeSpot(env, { x: 0.1, y: 0 }, R, 'arena', MOVER, { x: -0.8, y: 0.6 });
    expect(a).toEqual(b);
  });
});
