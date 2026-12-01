import { describe, expect, it } from 'vitest';
import { evaluateScalar } from './scalar';
import type { StatKey } from '../sim/stats/stats';

const stats = (s: Partial<Record<StatKey, number>>) => (k: StatKey): number => s[k] ?? 0;

describe('evaluateScalar', () => {
  it('owner formula 5 × level + AD', () => {
    const s = { perLevel: 5, ratios: { attackDamage: 1 } };
    const ad50 = stats({ attackDamage: 50 });
    expect(evaluateScalar(s, 1, ad50)).toBe(55);
    expect(evaluateScalar(s, 10, ad50)).toBe(100);
    expect(evaluateScalar(s, 40, ad50)).toBe(250);
  });

  it('clamps', () => {
    expect(evaluateScalar({ base: 10, perLevel: -0.1, min: 6 }, 100, stats({}))).toBe(6);
    expect(evaluateScalar({ base: 1, perLevel: 1, max: 3 }, 9, stats({}))).toBe(3);
  });

  it('missing fields are 0', () => {
    expect(evaluateScalar({}, 7, stats({ attackDamage: 9 }))).toBe(0);
    expect(evaluateScalar({ base: 4 }, 7, stats({}))).toBe(4);
  });
});

describe('evaluateScalar targetRatios', () => {
  it('targetRatios scale by the target stat', () => {
    expect(evaluateScalar({ targetRatios: { maxHp: 0.1 } }, 1, stats({}), stats({ maxHp: 220 }))).toBeCloseTo(22);
  });
  it('targetRatios without a target are 0', () => {
    expect(evaluateScalar({ targetRatios: { maxHp: 0.1 } }, 1, stats({}))).toBe(0);
  });
});
