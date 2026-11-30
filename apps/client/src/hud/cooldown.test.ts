import { describe, expect, it } from 'vitest';
import { cooldownFraction } from './cooldown';

describe('cooldownFraction', () => {
  it('is the remaining share of the cooldown, 0 when ready', () => {
    expect(cooldownFraction(100, 20, 60)).toBe(0.5);
    expect(cooldownFraction(100, 20, 100)).toBe(0);
    expect(cooldownFraction(100, 20, 140)).toBe(0);
    expect(cooldownFraction(50, 50, 10)).toBe(0);
  });
});
