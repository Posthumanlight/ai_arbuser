import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ITEM_DEFS } from '../../data/items';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Dead, Health, Modifiers } from '../components/core';
import { Wallet } from '../economy/wallet';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { STAT_KEYS } from '../stats/stats';
import { Statuses } from '../status/statuses';
import { createEffectContext } from '../effects/context';
import { Inventory, inventorySlots } from './inventory';
import type { ShopRules } from './shopRules';

const P1 = 'p1' as PlayerId;
const cost = (id: string) => ITEM_DEFS.find((d) => d.id === id)!.cost;

function rig(o: { gold?: number; shopRules?: ShopRules } = {}): { t: TestWorld; hero: EntityId } {
  const t = createTestWorld({ combat: false, ...(o.shopRules ? { shopRules: o.shopRules } : {}) });
  const hero = t.spawn({ x: 0, y: 0 }, { owner: P1 });
  t.step();
  if (o.gold) t.sim.services.rewards.grantGold(hero, o.gold, 'debug');
  return { t, hero };
}
function run(t: TestWorld, n = 1): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}
const buy = (t: TestWorld, itemId: string) => {
  t.intent(P1, { type: 'buyItem', itemId });
  return run(t);
};
const sell = (t: TestWorld, slot: number) => {
  t.intent(P1, { type: 'sellItem', slot });
  return run(t);
};
const gold = (t: TestWorld, e: EntityId) => t.sim.world.getOrThrow(e, Wallet).gold;
const slots = (t: TestWorld, e: EntityId) => inventorySlots(t.sim.world.getOrThrow(e, Inventory));
const rejected = (evs: SimEvent[]) => evs.filter((e) => e.type === 'shopRejected').map((e) => (e.type === 'shopRejected' ? e.reason : null));
const passives = (t: TestWorld, e: EntityId) => t.sim.world.getOrThrow(e, Statuses).list.filter((s) => s.statusId === 'item.cinder-codex').length;

describe('shop: buy and sell', () => {
  it('buy deducts the price, fills a slot and adds the modifiers (source item:<slot>:<id>)', () => {
    const { t, hero } = rig({ gold: 500 });
    const ad = t.sim.stats.get(hero, 'attackDamage');
    const evs = buy(t, 'item.runed-warhammer');
    expect(gold(t, hero)).toBe(150);
    expect(slots(t, hero)[0]).toBe('item.runed-warhammer');
    expect(t.sim.stats.get(hero, 'attackDamage')).toBe(ad + 12);
    expect(t.sim.world.getOrThrow(hero, Modifiers).list.map((m) => m.source)).toEqual(['item:0:item.runed-warhammer']);
    expect(evs).toContainEqual({ type: 'itemBought', unit: hero, itemId: 'item.runed-warhammer', slot: 0, price: 350 });
  });

  it('buy then sell restores the exact final stats; the refund is floor(cost × 0.6)', () => {
    const { t, hero } = rig({ gold: 5000 });
    const before = STAT_KEYS.map((k) => t.sim.stats.get(hero, k));
    for (const id of ['item.runed-warhammer', 'item.quickened-band', 'item.cinder-codex', 'item.swiftstep-greaves']) buy(t, id);
    const spent = 5000 - gold(t, hero);
    expect(spent).toBe(350 + 300 + 1100 + 300);
    let refunds = 0;
    for (let s = 0; s < 4; s++) {
      const ev = sell(t, s).find((e) => e.type === 'itemSold');
      refunds += ev && ev.type === 'itemSold' ? ev.refund : 0;
    }
    expect(refunds).toBe(Math.floor(350 * 0.6) + Math.floor(300 * 0.6) + Math.floor(1100 * 0.6) + Math.floor(300 * 0.6));
    expect(gold(t, hero)).toBe(5000 - spent + refunds);
    expect(STAT_KEYS.map((k) => t.sim.stats.get(hero, k))).toEqual(before);
    expect(t.sim.world.getOrThrow(hero, Modifiers).list).toHaveLength(0);
    expect(passives(t, hero)).toBe(0);
  });

  it('maxHp items: current HP follows the gain, and is clamped to the new max on sale', () => {
    const { t, hero } = rig({ gold: 1000 });
    const max0 = t.sim.stats.get(hero, 'maxHp');
    t.sim.world.getOrThrow(hero, Health).hp = 50;
    buy(t, 'item.vital-crystal');
    const hp = t.sim.world.getOrThrow(hero, Health).hp;
    expect(hp).toBeGreaterThanOrEqual(200);
    expect(hp).toBeLessThan(201);
    t.sim.world.getOrThrow(hero, Health).hp = max0 + 150;
    sell(t, 0);
    expect(t.sim.world.getOrThrow(hero, Health).hp).toBeLessThanOrEqual(max0);
  });

  it('a recipe buy emits one itemBought and no itemSold for the consumed components', () => {
    const { t, hero } = rig({ gold: 2000 });
    buy(t, 'item.runed-warhammer');
    buy(t, 'item.vital-crystal');
    const evs = buy(t, 'item.cinder-codex');
    expect(evs.filter((e) => e.type === 'itemBought')).toEqual([{ type: 'itemBought', unit: hero, itemId: 'item.cinder-codex', slot: 0, price: 400 }]);
    expect(evs.some((e) => e.type === 'itemSold')).toBe(false);
    expect(slots(t, hero)).toEqual(['item.cinder-codex', null, null, null, null, null]);
    expect(gold(t, hero)).toBe(2000 - 1100);
    expect(t.sim.world.getOrThrow(hero, Modifiers).list.every((m) => m.source === 'item:0:item.cinder-codex')).toBe(true);
  });
});

describe('shop: item passives', () => {
  it('two Codexes give one passive; selling one keeps it; selling both removes it', () => {
    const { t, hero } = rig({ gold: 3000 });
    buy(t, 'item.cinder-codex');
    buy(t, 'item.cinder-codex');
    expect(passives(t, hero)).toBe(1);
    expect(t.sim.services.triggers.count(hero)).toBe(1);
    sell(t, 0);
    expect(passives(t, hero)).toBe(1);
    sell(t, 1);
    expect(passives(t, hero)).toBe(0);
    expect(t.sim.services.triggers.count(hero)).toBe(0);
  });

  it('despawning a holder releases its statuses and trigger subscriptions', () => {
    const { t, hero } = rig({ gold: 2000 });
    buy(t, 'item.cinder-codex');
    expect(t.sim.services.triggers.count(hero)).toBe(1);
    t.sim.despawn(hero);
    const evs = run(t);
    expect(t.sim.services.triggers.count(hero)).toBe(0);
    expect(evs.some((e) => e.type === 'statusRemoved' && e.unit === hero && e.reason === 'despawn')).toBe(true);
  });

  it('a dead hero can buy; the passive is held while dead and after respawn', () => {
    const { t, hero } = rig({ gold: 2000 });
    t.sim.services.effects.enqueue(
      { type: 'damage', damageType: 'true', amount: { base: 1e6 } },
      createEffectContext(t.sim.world, t.sim.stats, hero, { kind: 'ability', id: 'ability.kill' }, 1, { target: hero }),
    );
    run(t);
    expect(t.sim.world.has(hero, Dead)).toBe(true);
    buy(t, 'item.cinder-codex');
    expect(slots(t, hero)[0]).toBe('item.cinder-codex');
    expect(passives(t, hero)).toBe(1);
    run(t, 120);
    expect(t.sim.world.has(hero, Dead)).toBe(false);
    expect(passives(t, hero)).toBe(1);
  });
});

describe('shop: rejections', () => {
  it('closed: the injected rules say no', () => {
    const { t } = rig({ gold: 1000, shopRules: { isOpen: () => false, sellRatio: () => 0.6 } });
    expect(rejected(buy(t, 'item.runed-warhammer'))).toEqual(['closed']);
  });
  it('gold: not enough', () => {
    const { t, hero } = rig({ gold: 100 });
    expect(rejected(buy(t, 'item.runed-warhammer'))).toEqual(['gold']);
    expect(gold(t, hero)).toBe(100);
  });
  it('slots: inventory full and no components to consume', () => {
    const { t } = rig({ gold: 5000 });
    for (let i = 0; i < 6; i++) buy(t, 'item.runed-warhammer');
    expect(rejected(buy(t, 'item.plated-vest'))).toEqual(['slots']);
  });
  it('unknownItem', () => {
    const { t } = rig({ gold: 5000 });
    expect(rejected(buy(t, 'item.nope'))).toEqual(['unknownItem']);
  });
  it('emptySlot: nothing there, or out of range', () => {
    const { t } = rig({ gold: 5000 });
    expect(rejected(sell(t, 3))).toEqual(['emptySlot']);
    expect(rejected(sell(t, 99))).toEqual(['emptySlot']);
  });
  it('the cost table matches the data', () => {
    expect(cost('item.cinder-codex')).toBe(1100);
  });
});
