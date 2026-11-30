import { describe, expect, it } from 'vitest';
import { mitigate } from './mitigate';

describe('mitigate', () => {
  it('table, including negative resist', () => {
    expect(mitigate(0)).toBe(1);
    expect(mitigate(100)).toBe(0.5);
    expect(mitigate(20)).toBeCloseTo(100 / 120, 12);
    expect(mitigate(-50)).toBeCloseTo(2 - 100 / 150, 12);
  });
});
