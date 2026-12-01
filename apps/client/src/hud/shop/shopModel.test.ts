import { ITEM_DEFS, STATUS_DEFS } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { describeModifier } from '../describe';
import { shopView } from './shopModel';

const item = (id: string) => ITEM_DEFS.find((d) => d.id === id)!;
const status = (id: string) => STATUS_DEFS.find((s) => s.id === id);
const empty = (): (string | null)[] => [null, null, null, null, null, null];
const card = (slots: (string | null)[], gold: number, id: string) => shopView(ITEM_DEFS, slots, gold, item, status).find((c) => c.id === id)!;

describe('shopView', () => {
  it('lists every item in catalog order with name and cost', () => {
    const v = shopView(ITEM_DEFS, empty(), 0, item, status);
    expect(v.map((c) => c.id)).toEqual(ITEM_DEFS.map((d) => d.id));
    expect(card(empty(), 0, 'item.runed-warhammer')).toMatchObject({ name: 'Runed Warhammer', cost: 350, price: 350 });
  });

  it('the effective price uses the shared recipe rule: 450 with both Codex components', () => {
    const s = empty();
    s[0] = 'item.runed-warhammer';
    s[1] = 'item.vital-crystal';
    expect(card(s, 400, 'item.cinder-codex')).toMatchObject({ cost: 1100, price: 400, affordable: true, disabledReason: null });
  });

  it("disabledReason 'gold' when short", () => {
    expect(card(empty(), 349, 'item.runed-warhammer')).toMatchObject({ affordable: false, disabledReason: 'gold' });
  });

  it("disabledReason 'slots' when full and nothing to consume", () => {
    const s = Array<string | null>(6).fill('item.runed-warhammer');
    expect(card(s, 9999, 'item.plated-vest')).toMatchObject({ disabledReason: 'slots' });
  });

  it('lines: modifiers as text, then the passive name and description', () => {
    const c = card(empty(), 0, 'item.cinder-codex');
    expect(c.lines).toEqual(['+150 Max Health', '+12 Attack Damage', '+15 Ability Haste', `Cinderbrand: ${status('item.cinder-codex')!.description}`]);
  });
});

describe('describeModifier', () => {
  it('flat, pctAdd and pctMul text', () => {
    expect(describeModifier({ stat: 'attackDamage', op: 'flat', value: 12 })).toBe('+12 Attack Damage');
    expect(describeModifier({ stat: 'attackSpeed', op: 'pctAdd', value: 0.15 })).toBe('+15% Attack Speed');
    expect(describeModifier({ stat: 'moveSpeed', op: 'pctMul', value: -0.3 })).toBe('×0.7 Move Speed');
    expect(describeModifier({ stat: 'moveSpeed', op: 'flat', value: 0.6 })).toBe('+0.6 Move Speed');
  });
});
