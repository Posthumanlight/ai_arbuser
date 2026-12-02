import { describe, expect, it } from 'vitest';
import { parseCast } from './castMessage';

describe('parseCast', () => {
  it('accepts every castable slot', () => {
    for (const slot of ['Q', 'W', 'E', 'R']) expect(parseCast({ slot, x: 1, y: -2 })).toEqual({ slot, x: 1, y: -2 });
  });
  it('drops the passive slot P (never castable)', () => {
    expect(parseCast({ slot: 'P', x: 1, y: -2 })).toBeNull();
  });
  it('drops an unknown slot, lowercase slot, bad coordinates and non-objects', () => {
    for (const bad of [{ slot: 'Z', x: 0, y: 0 }, { slot: 'w', x: 0, y: 0 }, { slot: 'W', x: NaN, y: 0 }, { slot: 'W', x: 1e9, y: 0 }, { slot: 'W' }, null, 'W', 3]) {
      expect(parseCast(bad)).toBeNull();
    }
  });
});
