import { describe, expect, it } from 'vitest';
import { ARENA_MAP } from './maps/arena';
import { buildRegistry } from './registry';
import { DUMMY_UNIT } from './units/dummy';
import { ITEM_DEFS } from './items';
import { STATUS_DEFS } from './statuses';
import type { ItemDef } from './items/types';
import type { StatusDef } from './statuses/types';
import { ARC_BOLT } from './abilities/arcBolt';

const comp = (id: string, cost = 100): ItemDef => ({ id, name: id, tier: 'component', cost, shopCategory: 'attack', visual: { icon: 'icon.x' } });
const build = (o: { items?: readonly unknown[]; statuses?: readonly unknown[]; abilities?: readonly unknown[] }) =>
  buildRegistry({
    units: [DUMMY_UNIT],
    map: ARENA_MAP,
    items: (o.items ?? []) as never,
    statuses: (o.statuses ?? []) as never,
    ...(o.abilities ? { abilities: o.abilities as never } : {}),
  });
const status = (s: Partial<StatusDef> & { id: string }): StatusDef => ({ name: s.id, stacking: 'refresh', duration: 1, ...s }) as StatusDef;
const passive = (s: Partial<StatusDef> & { id: string }): StatusDef => ({ name: s.id, stacking: 'ignore', permanent: true, ...s }) as StatusDef;

describe('buildRegistry item validation', () => {
  it('rejects an unknown component', () => {
    expect(() => build({ items: [{ ...comp('item.a', 500), tier: 'advanced', components: ['item.nope'] }] })).toThrow(/item\.a.*unknown component 'item\.nope'/);
  });
  it('rejects a recipe cycle', () => {
    const a = { ...comp('item.a', 500), tier: 'advanced', components: ['item.b'] };
    const b = { ...comp('item.b', 500), tier: 'advanced', components: ['item.a'] };
    expect(() => build({ items: [a, b] })).toThrow(/recipe cycle/);
  });
  it('rejects a cost below the sum of components', () => {
    expect(() => build({ items: [comp('item.c', 300), { ...comp('item.a', 200), tier: 'advanced', components: ['item.c'] }] })).toThrow(/item\.a.*cost/);
  });
  it('rejects more than 3 components', () => {
    const cs = ['item.c1', 'item.c2', 'item.c3', 'item.c4'].map((id) => comp(id, 10));
    expect(() => build({ items: [...cs, { ...comp('item.a', 500), tier: 'advanced', components: cs.map((c) => c.id) }] })).toThrow(/at most 3 components/);
  });
  it('rejects an unknown modifier stat', () => {
    expect(() => build({ items: [{ ...comp('item.a'), modifiers: [{ stat: 'speed', op: 'flat', value: 1 }] }] })).toThrow(/item\.a.*unknown stat 'speed'/);
  });
  it('rejects an unknown passive', () => {
    expect(() => build({ items: [{ ...comp('item.a'), passive: 'status.nope' }] })).toThrow(/unknown passive status/);
  });
  it('rejects a non-permanent passive', () => {
    expect(() => build({ items: [{ ...comp('item.a'), passive: 'status.t' }], statuses: [status({ id: 'status.t' })] })).toThrow(/passive .* must be permanent/);
  });
});

describe('buildRegistry status validation', () => {
  it('rejects periodic interval <= 0', () => {
    expect(() => build({ statuses: [status({ id: 'status.p', periodic: { interval: 0, effects: [] } })] })).toThrow(/interval/);
  });
  it('rejects a timed status without a positive duration', () => {
    expect(() => build({ statuses: [status({ id: 'status.d', duration: 0 })] })).toThrow(/duration/);
  });
  it('rejects applyStatus with an unknown status in a trigger', () => {
    const s = passive({ id: 'status.t', triggers: [{ on: 'onDamageDealt', effects: [{ type: 'applyStatus', status: 'status.nope' }] }] });
    expect(() => build({ statuses: [s] })).toThrow(/unknown status 'status\.nope'/);
  });
  it('rejects applyStatus with an unknown status inside an ability onHit', () => {
    const bad = { ...ARC_BOLT, id: 'ability.bad', effects: [{ ...ARC_BOLT.effects[0]!, onHit: [{ type: 'applyStatus', status: 'status.nope' }] }] };
    expect(() => build({ abilities: [ARC_BOLT, bad] })).toThrow(/unknown status 'status\.nope'/);
  });
  it('rejects applyStatus with an unknown status inside periodic effects', () => {
    expect(() => build({ statuses: [status({ id: 'status.p', periodic: { interval: 1, effects: [{ type: 'applyStatus', status: 'status.nope' }] } })] })).toThrow(/unknown status/);
  });
  it('rejects targetRatios outside a damage amount', () => {
    const bad = { ...ARC_BOLT, id: 'ability.bad', effects: [{ ...ARC_BOLT.effects[0]!, range: { base: 10, targetRatios: { maxHp: 1 } } }] };
    expect(() => build({ abilities: [ARC_BOLT, bad] })).toThrow(/targetRatios/);
  });
  it('rejects an unknown trigger type', () => {
    const s = passive({ id: 'status.t', triggers: [{ on: 'onSneeze' as never, effects: [] }] });
    expect(() => build({ statuses: [s] })).toThrow(/unknown trigger/);
  });
  it('rejects a trigger chance outside (0, 1]', () => {
    const s = passive({ id: 'status.t', triggers: [{ on: 'onDamageDealt', chance: 1.5, effects: [] }] });
    expect(() => build({ statuses: [s] })).toThrow(/chance/);
  });
});

describe('stock catalog', () => {
  it('validates', () => {
    const r = buildRegistry({ units: [DUMMY_UNIT], map: ARENA_MAP });
    expect(r.items().length).toBe(ITEM_DEFS.length);
    expect(r.statuses().length).toBe(STATUS_DEFS.length);
    expect(r.item('item.cinder-codex').cost).toBe(1100);
    expect(r.status('status.cinder-burn').duration).toBe(5);
  });
});
