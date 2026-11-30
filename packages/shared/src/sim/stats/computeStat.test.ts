import { describe, expect, it } from 'vitest';
import { STAT_CLAMPS } from '../../data/stats';
import { computeStat } from './computeStat';

const OPEN = { min: 0, max: Infinity };

describe('computeStat (final = clamp((base + Σflat) × (1 + Σ%add) × Π(1 + %mul)))', () => {
  it('flat only', () => {
    expect(computeStat(5, 2, 0, 1, OPEN)).toBe(7);
  });
  it('two %add sources sum', () => {
    expect(computeStat(5, 0, 0.4, 1, OPEN)).toBeCloseTo(7);
  });
  it('two %mul sources compound', () => {
    expect(computeStat(5, 0, 0, 1.2 * 1.2, OPEN)).toBeCloseTo(7.2);
  });
  it('%mul applies after %add, flat first', () => {
    expect(computeStat(5, 1, 0.4, 1.44, OPEN)).toBeCloseTo(6 * 1.4 * 1.44);
  });
  it('negative %mul is a slow', () => {
    expect(computeStat(5, 0, 0, 0.7, OPEN)).toBeCloseTo(3.5);
  });
  it('clamps', () => {
    expect(computeStat(20, 0, 0, 1, STAT_CLAMPS.moveSpeed)).toBe(9);
    expect(computeStat(0.5, 0, 0, 1, STAT_CLAMPS.moveSpeed)).toBe(1.5);
  });
});
