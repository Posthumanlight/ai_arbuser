import { describe, expect, it } from 'vitest';
import { ARENA_MAP } from './maps/arena';
import { buildRegistry } from './registry';
import { DUMMY_UNIT } from './units/dummy';
import { CHASER_UNIT } from './units/chaser';
import { ARC_BOLT } from './abilities/arcBolt';
import { STATUS_DEFS } from './statuses';
import { UNIT_DEFS } from './units';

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

  it('an ability in the passive slot P is rejected (passives are statuses)', () => {
    expect(() => build([{ ...DUMMY_UNIT, id: 'x', abilities: { P: ARC_BOLT.id } }])).toThrow(/slot P/);
  });

  it('unit passives must be known permanent statuses', () => {
    const timed = { id: 'status.timed', name: 'Timed', duration: 1, stacking: 'refresh' };
    const permanent = { id: 'status.perm', name: 'Perm', permanent: true, stacking: 'ignore' };
    const withPassives = (passives: string[]) =>
      buildRegistry({ units: [{ ...DUMMY_UNIT, id: 'x', passives }] as never, map: ARENA_MAP, statuses: [...STATUS_DEFS, timed, permanent] as never });
    expect(() => withPassives(['status.nope'])).toThrow(/unknown passive/);
    expect(() => withPassives(['status.timed'])).toThrow(/must be permanent/);
    expect(() => withPassives(['status.perm'])).not.toThrow();
  });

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
  it('an unknown attackStyle is rejected, a known one is valid', () => {
    expect(() => build([status({ attackStyle: 'frenzied' })])).toThrow(/unknown attackStyle 'frenzied'/);
    expect(() => build([status({ attackStyle: 'empowered' })])).not.toThrow();
  });
});

describe('buildRegistry hero roster', () => {
  const build = (units: unknown[]) => buildRegistry({ units: units as never, map: ARENA_MAP });

  it('heroes() lists the selectable heroes in data order', () => {
    const second = { ...DUMMY_UNIT, id: 'unit.second', selectable: true };
    const hidden = { ...DUMMY_UNIT, id: 'unit.hidden', selectable: undefined };
    const reg = build([second, CHASER_UNIT, hidden, { ...DUMMY_UNIT, selectable: true }]);
    expect(reg.heroes().map((u) => u.id)).toEqual(['unit.second', DUMMY_UNIT.id]);
  });

  it('only a hero can be selectable', () => {
    expect(() => build([{ ...CHASER_UNIT, selectable: true }])).toThrow(/selectable/);
  });

  it('a selectable hero needs a display name (the lobby hero picker shows it)', () => {
    expect(() => build([{ ...DUMMY_UNIT, name: undefined }])).toThrow(/name/);
    expect(() => build([{ ...DUMMY_UNIT, name: ' ' }])).toThrow(/name/);
  });

  it('the shipped roster is the placeholder hero and Innae, with a complete stat block and her four slots', () => {
    const reg = buildRegistry({ units: UNIT_DEFS, map: ARENA_MAP });
    expect(reg.heroes().map((u) => u.id)).toEqual(['unit.dummy', 'unit.innae']);
    const innae = reg.unit('unit.innae');
    expect(innae.visual).toBe('c1_innae');
    // Numbers are balance data (tweaked freely): assert she ships a complete, sane stat block, not its values.
    for (const k of ['maxHp', 'hpRegen', 'attackDamage', 'armor', 'magicResist', 'attackSpeed', 'attackRange', 'critMultiplier', 'moveSpeed'] as const) {
      expect(innae.stats.base[k], `base ${k}`).toBeGreaterThan(0);
    }
    for (const k of ['maxHp', 'attackDamage'] as const) expect(innae.stats.growth?.[k] ?? 0, `growth ${k}`).toBeGreaterThan(0);
    expect(innae.kind).toBe('hero');
    expect(innae.selectable).toBe(true);
    expect(Object.keys(innae.abilities ?? {}).sort()).toEqual(['E', 'Q', 'R', 'W']);
    expect(innae.passives).toHaveLength(1);
  });
});
