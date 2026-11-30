import { STAT_KEYS, type HeroStatsData, type StatKey } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { formatHeroStats } from './formatHeroStats';

const finals = Object.fromEntries(STAT_KEYS.map((k) => [k, 0])) as Record<StatKey, number>;

const sample: HeroStatsData = {
  level: 2,
  xp: 50,
  xpToNext: 220,
  hp: 180.4,
  mp: 90,
  finals: { ...finals, maxHp: 685, maxMana: 330, moveSpeed: 8.4 },
  moveSpeed: { base: 5, flat: 0, addSum: 0.4, mulProd: 1.2, final: 8.4 },
  modifiers: [
    { stat: 'moveSpeed', op: 'pctAdd', value: 0.2, source: 'debug:haste:0' },
    { stat: 'moveSpeed', op: 'pctMul', value: 0.2, source: 'debug:surge:0' },
  ],
};

describe('formatHeroStats', () => {
  it('formats moveSpeed breakdown', () => {
    expect(formatHeroStats(sample)).toContain('moveSpeed 5 +0 ×(1+0.40) ×1.20 = 8.40');
  });

  it('shows level, resources and each modifier', () => {
    const text = formatHeroStats(sample);
    expect(text).toContain('Lv 2  xp 50/220');
    expect(text).toContain('hp 180/685  mp 90/330');
    expect(text).toContain('debug:haste:0 moveSpeed %add +0.2');
    expect(text).toContain('debug:surge:0 moveSpeed %mul +0.2');
  });
});
