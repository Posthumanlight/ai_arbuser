import { describe, expect, it } from 'vitest';
import { ITEM_DEFS } from '../../data/items';
import type { ItemDef } from '../../data/items/types';
import { resolvePurchase } from './resolvePurchase';

const lookup = (defs: readonly ItemDef[]) => (id: string) => defs.find((d) => d.id === id)!;
const item = lookup(ITEM_DEFS);
const empty = (): (string | null)[] => [null, null, null, null, null, null];
const CRYSTAL = 'item.vital-crystal';
const PRISM = 'item.mana-prism';
const CODEX = item('item.cinder-codex');
const WARHAMMER = item('item.runed-warhammer');

describe('resolvePurchase', () => {
  it('a component into an empty inventory costs its price and lands in slot 0', () => {
    expect(resolvePurchase(empty(), WARHAMMER, item)).toEqual({ ok: true, price: 350, consume: [], slot: 0 });
  });

  it('an advanced item with both components charges the difference and lands in the lowest empty or freed slot', () => {
    const s = empty();
    s[2] = PRISM;
    s[4] = CRYSTAL;
    expect(resolvePurchase(s, CODEX, item)).toEqual({ ok: true, price: 1100 - 300 - 350, consume: [2, 4], slot: 0 });
    s[0] = 'item.runed-warhammer';
    s[1] = 'item.plated-vest';
    expect(resolvePurchase(s, CODEX, item)).toEqual({ ok: true, price: 450, consume: [2, 4], slot: 2 });
  });

  it('one of two components: price 1100 − 350, lowest free or freed slot', () => {
    const s = empty();
    s[3] = CRYSTAL;
    expect(resolvePurchase(s, CODEX, item)).toEqual({ ok: true, price: 750, consume: [3], slot: 0 });
  });

  it('a full inventory whose components sit in slots 1 and 4 still buys, into slot 1', () => {
    const s = ['item.runed-warhammer', PRISM, 'item.plated-vest', 'item.quickened-band', CRYSTAL, 'item.swiftstep-greaves'];
    expect(resolvePurchase(s, CODEX, item)).toEqual({ ok: true, price: 450, consume: [1, 4], slot: 1 });
  });

  it('a full inventory without components is rejected (slots)', () => {
    const s = Array<string | null>(6).fill('item.runed-warhammer');
    expect(resolvePurchase(s, CODEX, item)).toEqual({ ok: false, reason: 'slots' });
  });

  it('a duplicate component is consumed once (the lowest slot)', () => {
    const s = empty();
    s[1] = CRYSTAL;
    s[3] = CRYSTAL;
    s[5] = PRISM;
    expect(resolvePurchase(s, CODEX, item)).toEqual({ ok: true, price: 450, consume: [1, 5], slot: 0 });
  });

  it("nested recipes consume a missing component's own components", () => {
    const top: ItemDef = { id: 'item.top', name: 'Top', tier: 'advanced', cost: 2000, components: ['item.bastion-plate', 'item.runed-warhammer'], shopCategory: 'defense', visual: { icon: 'x' } };
    const defs = [...ITEM_DEFS, top];
    const s = empty();
    s[0] = 'item.plated-vest';
    s[1] = CRYSTAL;
    s[2] = 'item.runed-warhammer';
    expect(resolvePurchase(s, top, lookup(defs))).toEqual({ ok: true, price: 2000 - 300 - 350 - 350, consume: [0, 1, 2], slot: 0 });
  });
});
