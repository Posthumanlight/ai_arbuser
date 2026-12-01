import { describe, expect, it } from 'vitest';
import { ARENA_MAP } from './maps/arena';
import { buildRegistry } from './registry';
import { DUMMY_UNIT } from './units/dummy';
import { CHASER_UNIT } from './units/chaser';
import { ARC_BOLT } from './abilities/arcBolt';
import { STATUS_DEFS } from './statuses';

const withStats = (stats: unknown) => buildRegistry({ units: [{ ...DUMMY_UNIT, id: 'x', stats: stats as never }], map: ARENA_MAP });

describe('buildRegistry stat validation', () => {
  it('rejects unknown stat key', () => {
    expect(() => withStats({ base: { speed: 1 } })).toThrow(/unknown stat/);
  });
  it('rejects out-of-clamp base', () => {
    expect(() => withStats({ base: { moveSpeed: 20 } })).toThrow(/outside/);
  });
  it('rejects non-finite growth', () => {
    expect(() => withStats({ base: { moveSpeed: 5 }, growth: { maxHp: Number.NaN } })).toThrow(/not finite/);
  });
  it('accepts the shipped units', () => {
    expect(() => withStats(DUMMY_UNIT.stats)).not.toThrow();
  });
});

describe('buildRegistry ability validation', () => {
  const build = (units: unknown[], abilities?: unknown[]) =>
    buildRegistry({ units: units as never, map: ARENA_MAP, ...(abilities ? { abilities: abilities as never } : {}) });

  it('unknown ability id is rejected', () => {
    expect(() => build([{ ...DUMMY_UNIT, id: 'x', abilities: { Q: 'ability.nope' } }])).toThrow(/unknown ability/);
  });

  it('decreasing scalar without min is rejected', () => {
    const bad = { ...ARC_BOLT, id: 'ability.bad', cooldown: { base: 4, perLevel: -0.1 } };
    expect(() => build([DUMMY_UNIT], [ARC_BOLT, bad])).toThrow(/min/);
  });

  it('scalar ratio on an unknown stat is rejected', () => {
    const bad = { ...ARC_BOLT, id: 'ability.bad', range: { ratios: { speed: 1 } } };
    expect(() => build([DUMMY_UNIT], [ARC_BOLT, bad])).toThrow(/unknown stat/);
  });

  it('shipped data is valid', () => {
    const r = build([DUMMY_UNIT, CHASER_UNIT]);
    expect(r.ability('ability.arc-bolt').id).toBe('ability.arc-bolt');
    expect(r.abilities().length).toBeGreaterThan(0);
  });
});

describe('buildRegistry status validation', () => {
  const build = (statuses: unknown[], abilities?: unknown[]) =>
    buildRegistry({ units: [DUMMY_UNIT], map: ARENA_MAP, statuses: [...STATUS_DEFS, ...statuses] as never, ...(abilities ? { abilities: abilities as never } : {}) });
  const status = (over: Record<string, unknown>) => ({ id: 'status.t', name: 'T', duration: 1, stacking: 'refresh', ...over });

  it('a Scalar modifier with selfRatios is valid', () => {
    expect(() => build([status({ modifiers: [{ stat: 'abilityVamp', op: 'flat', value: { base: 0.1, selfRatios: { missingHpFrac: 0.3 } } }] })])).not.toThrow();
  });
  it('an unknown self ratio is rejected', () => {
    expect(() => build([status({ modifiers: [{ stat: 'abilityVamp', op: 'flat', value: { selfRatios: { manaFrac: 1 } } }] })])).toThrow(/unknown self ratio/);
  });
  it('selfRatios outside status modifiers are rejected', () => {
    const bad = { ...ARC_BOLT, id: 'ability.bad', range: { base: 5, selfRatios: { hpFrac: 1 } } };
    expect(() => build([], [ARC_BOLT, bad])).toThrow(/selfRatios/);
  });
  it('a stat and op listed twice in one status is rejected', () => {
    const m = { stat: 'armor', op: 'flat', value: 1 };
    expect(() => build([status({ modifiers: [m, m] })])).toThrow(/twice/);
  });
  it('an unknown tag is rejected', () => {
    expect(() => build([status({ tags: ['invisible'] })])).toThrow(/unknown tag/);
  });
});
