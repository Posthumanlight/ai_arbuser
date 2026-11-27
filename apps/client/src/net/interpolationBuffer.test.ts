import { describe, expect, it } from 'vitest';
import { InterpolationBuffer } from './InterpolationBuffer';

describe('InterpolationBuffer', () => {
  it('returns false when empty', () => {
    expect(new InterpolationBuffer().sample(0, { x: 0, y: 0 })).toBe(false);
  });

  it('returns the exact sample at a pushed time and the midpoint between two', () => {
    const b = new InterpolationBuffer();
    b.push(100, 0, 0);
    b.push(150, 10, -4);
    const out = { x: 0, y: 0 };
    b.sample(100, out);
    expect(out).toEqual({ x: 0, y: 0 });
    b.sample(125, out);
    expect(out).toEqual({ x: 5, y: -2 });
  });

  it('clamps before the first sample and extrapolates at most 50 ms past the last', () => {
    const b = new InterpolationBuffer();
    b.push(100, 0, 0);
    b.push(150, 5, 0); // 0.1 units per ms
    const out = { x: 0, y: 0 };
    b.sample(0, out);
    expect(out).toEqual({ x: 0, y: 0 });
    b.sample(170, out);
    expect(out.x).toBeCloseTo(7, 9);
    b.sample(1000, out);
    expect(out.x).toBeCloseTo(10, 9); // 50 ms cap
  });

  it('keeps only the last 20 samples', () => {
    const b = new InterpolationBuffer();
    for (let i = 0; i < 30; i++) b.push(i * 50, i, 0);
    expect(b.size).toBe(20);
  });

  it('velocity: units per second from the two newest samples (0 with fewer than two)', () => {
    const b = new InterpolationBuffer();
    const v = { x: 9, y: 9 };
    b.velocity(v);
    expect(v).toEqual({ x: 0, y: 0 });
    b.push(100, 0, 0);
    b.push(150, 0.25, -0.5);
    b.velocity(v);
    expect(v.x).toBeCloseTo(5, 9);
    expect(v.y).toBeCloseTo(-10, 9);
  });
});
