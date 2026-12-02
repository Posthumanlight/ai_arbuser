import { describe, expect, it } from 'vitest';
import { POINT_AIM_FULL_PX, POINT_AIM_TAP_PX, pointAim } from './pointAim';

describe('pointAim (mobile point targeting)', () => {
  it('the drag length maps to the distance, linearly up to the full-range drag', () => {
    const half = pointAim({ x: POINT_AIM_FULL_PX / 2, y: 0 }, 6);
    expect(half!.x).toBeCloseTo(3, 9);
    expect(half!.y).toBeCloseTo(0, 9);
    const full = pointAim({ x: 0, y: POINT_AIM_FULL_PX }, 6); // screen down = sim +y (fixed yaw)
    expect(full!.x).toBeCloseTo(0, 9);
    expect(full!.y).toBeCloseTo(6, 9);
  });

  it('a drag past the full-range length clamps to the range, keeping the direction', () => {
    const p = pointAim({ x: -3 * POINT_AIM_FULL_PX, y: 4 * POINT_AIM_FULL_PX }, 6)!;
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(6, 9);
    expect(p.x).toBeCloseTo(-3.6, 9);
    expect(p.y).toBeCloseTo(4.8, 9);
  });

  it('a tap (a drag that never left the button) gives null: the caller uses aim assist, never a zero-length dash', () => {
    expect(pointAim({ x: 0, y: 0 }, 6)).toBeNull();
    expect(pointAim({ x: POINT_AIM_TAP_PX * 0.6, y: POINT_AIM_TAP_PX * 0.6 }, 6)).toBeNull();
    expect(pointAim({ x: POINT_AIM_TAP_PX, y: 0 }, 6)).toBeNull();
    // Just past the button: a short but clearly non-zero distance.
    const short = pointAim({ x: POINT_AIM_TAP_PX + 1, y: 0 }, 6)!;
    expect(short.x).toBeGreaterThan(1);
  });

  it('writes into `out` when given (no allocation per frame)', () => {
    const out = { x: 9, y: 9 };
    expect(pointAim({ x: POINT_AIM_FULL_PX, y: 0 }, 2, out)).toBe(out);
    expect(out).toEqual({ x: 2, y: 0 });
  });
});
