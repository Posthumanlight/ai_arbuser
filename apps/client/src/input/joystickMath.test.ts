import { describe, expect, it } from 'vitest';
import { joystickVector } from './joystickMath';

describe('joystickVector', () => {
  it('joystickVector: dead zone, clamp, direction', () => {
    const o = { x: 100, y: 200 };
    // Inside the 10 % dead zone (6 px of 64): no movement.
    expect(joystickVector(o, { x: 106, y: 200 }, 64)).toEqual({ x: 0, y: 0 });
    expect(joystickVector(o, { x: 100, y: 200 }, 64)).toEqual({ x: 0, y: 0 });
    // Just past the dead zone: proportional, not rescaled.
    const v = joystickVector(o, { x: 100, y: 180 }, 100);
    expect(v.x).toBeCloseTo(0, 9);
    expect(v.y).toBeCloseTo(-0.2, 9);
    // Direction is kept (screen pixels: +y is down).
    const d = joystickVector(o, { x: 130, y: 240 }, 100);
    expect(d.x).toBeCloseTo(0.3, 9);
    expect(d.y).toBeCloseTo(0.4, 9);
    // Beyond the radius: clamped to unit length, same direction.
    const c = joystickVector(o, { x: 400, y: -200 }, 100);
    expect(Math.hypot(c.x, c.y)).toBeCloseTo(1, 9);
    expect(c.x).toBeCloseTo(0.6, 9);
    expect(c.y).toBeCloseTo(-0.8, 9);
    // A custom dead zone.
    expect(joystickVector(o, { x: 125, y: 200 }, 100, 0.3)).toEqual({ x: 0, y: 0 });
    expect(joystickVector(o, { x: 135, y: 200 }, 100, 0.3).x).toBeCloseTo(0.35, 9);
  });
});
