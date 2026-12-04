import { describe, expect, it } from 'vitest';
import { waitToExit } from './waitToExit';

describe('waitToExit', () => {
  it('is the time to the next exit time at the current timeScale', () => {
    expect(waitToExit(0.1, 1, [0.3, 0.8], 1)).toBeCloseTo(0.2, 9);
    expect(waitToExit(0.1, 2, [0.3, 0.8], 1)).toBeCloseTo(0.1, 9);
    expect(waitToExit(0.4, 1, [0.3, 0.8], 1)).toBeCloseTo(0.4, 9);
  });

  it('wraps across the clip end (an exit time just past the wrap)', () => {
    expect(waitToExit(0.9, 1, [0.05], 1)).toBeCloseTo(0.15, 9);
    expect(waitToExit(0.95, 1, [0.02, 0.5], 1)).toBeCloseTo(0.07, 9);
    expect(waitToExit(0.95, 2, [0.02], 1)).toBeCloseTo(0.035, 9);
  });

  it('is capped at half a cycle', () => {
    expect(waitToExit(0.1, 1, [0.05], 1)).toBeCloseTo(0.5, 9); // 0.95 s away: capped to duration / 2
    expect(waitToExit(0.1, 2, [0.05], 1)).toBeCloseTo(0.25, 9);
  });

  it('is 0 when an exit time is exactly now, and for no exit times', () => {
    expect(waitToExit(0.3, 1, [0.3, 0.8], 1)).toBe(0);
    expect(waitToExit(0.5, 1, [], 1)).toBe(0);
  });

  it('is 0 for a degenerate clock (no tempo, no length)', () => {
    expect(waitToExit(0.1, 0, [0.5], 1)).toBe(0);
    expect(waitToExit(0.1, 1, [0.5], 0)).toBe(0);
  });
});
