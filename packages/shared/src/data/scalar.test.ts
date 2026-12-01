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

describe('evaluateScalar selfRatios', () => {
  it('selfRatios scale by the holder HP state', () => {
    const s = { base: 0.1, selfRatios: { missingHpFrac: 0.3 } };
    expect(evaluateScalar(s, 1, stats({}), undefined, { hpFrac: 1, missingHpFrac: 0 })).toBeCloseTo(0.1);
    expect(evaluateScalar(s, 1, stats({}), undefined, { hpFrac: 0.5, missingHpFrac: 0.5 })).toBeCloseTo(0.25);
    expect(evaluateScalar(s, 1, stats({}), undefined, { hpFrac: 0, missingHpFrac: 1 })).toBeCloseTo(0.4);
    expect(evaluateScalar({ selfRatios: { hpFrac: 2 } }, 1, stats({}), undefined, { hpFrac: 0.25, missingHpFrac: 0.75 })).toBeCloseTo(0.5);
  });
  it('selfRatios without a holder are 0', () => {
    expect(evaluateScalar({ base: 0.1, selfRatios: { missingHpFrac: 0.3 } }, 1, stats({}))).toBeCloseTo(0.1);
  });
});
