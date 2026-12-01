import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { TRAINING_POST_UNIT } from '../../data/units/trainingPost';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Health } from '../components/core';
import { Wallet } from '../economy/wallet';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { Statuses } from '../status/statuses';

const P1 = 'p1' as PlayerId;
const P2 = 'p2' as PlayerId;
const BURN = 'status.cinder-burn';
const BURN_TRACE = 'ability:ability.arc-bolt > trigger:item.cinder-codex > status:status.cinder-burn';
const CODEX_COST = 1100;

type Ev = { tick: number; e: SimEvent };

/** A hero (P1) holding a Cinder Codex bought with exactly its price, and a training post 4 units east. */
function rig(postAt = { x: 4, y: 0 }): { t: TestWorld; hero: EntityId; post: EntityId } {
  const t = createTestWorld({ units: [TRAINING_POST_UNIT] });
  const hero = t.spawn({ x: 0, y: 0 }, { owner: P1 });
  const post = t.sim.spawnUnit(TRAINING_POST_UNIT.id, { at: postAt, zone: 'arena', team: 'enemies' });
  t.step();
  equip(t, hero, P1);
  return { t, hero, post };
}
function equip(t: TestWorld, hero: EntityId, player: PlayerId): void {
  t.sim.services.rewards.grantGold(hero, CODEX_COST, 'debug');
  t.intent(player, { type: 'buyItem', itemId: 'item.cinder-codex' });
  t.step();
}
function run(t: TestWorld, n: number): Ev[] {
  const out: Ev[] = [];
  for (let i = 0; i < n; i++) {
    const r = t.sim.step(t.drain());
    for (const e of r.events) out.push({ tick: r.tick, e });
  }
  return out;
}
const castAt = (t: TestWorld, player: PlayerId, x: number, y: number) => t.intent(player, { type: 'cast', slot: 'Q', x, y });
const dealt = (evs: Ev[], target: EntityId) =>
  evs.filter((x): x is { tick: number; e: Extract<SimEvent, { type: 'damageDealt' }> } => x.e.type === 'damageDealt' && x.e.target === target);
const boltHit = (evs: Ev[], target: EntityId) => dealt(evs, target).find((x) => x.e.origin === 'ability:ability.arc-bolt');
const burnsApplied = (evs: Ev[]) => evs.filter((x) => x.e.type === 'statusApplied' && x.e.statusId === BURN);
const burnInstances = (t: TestWorld, e: EntityId) => t.sim.world.getOrThrow(e, Statuses).list.filter((s) => s.statusId === BURN);

describe('Cinder Codex (data-only item: passive status → trigger → burn status)', () => {
  it('an Arc Bolt hit burns 10% of max HP (true damage) at +1..+5 s, each pulse traced ability > trigger > status', () => {
    const { t, post } = rig();
    castAt(t, P1, 4, 0);
    const evs = run(t, 140);
    const hit = boltHit(evs, post)!;
    expect(hit).toBeDefined();
    const burns = dealt(evs, post).filter((x) => x.e.trace === BURN_TRACE);
    expect(burns.map((x) => x.tick)).toEqual([1, 2, 3, 4, 5].map((k) => hit.tick + 20 * k));
    const maxHp = t.sim.stats.get(post, 'maxHp');
    for (const b of burns) {
      expect(b.e.damageType).toBe('true');
      expect(b.e.amount).toBeCloseTo(0.1 * maxHp, 5);
      expect(b.e.origin).toBe('status:status.cinder-burn');
    }
    expect(burnInstances(t, post)).toHaveLength(0);
  });

  it('auto-attacks never burn', () => {
    const { t, post } = rig({ x: 1.2, y: 0 });
    const evs = run(t, 200);
    expect(dealt(evs, post).filter((x) => x.e.origin.startsWith('attack:')).length).toBeGreaterThan(0);
    expect(burnsApplied(evs)).toHaveLength(0);
  });

  it('a second hit refreshes the burn (one instance, expiry moved)', () => {
    const { t, post } = rig();
    // The Codex now adds attack damage, so the post needs more HP to survive two bolts plus burns.
    t.sim.stats.addModifier(post, { stat: 'maxHp', op: 'flat', value: 1000, source: 'test' });
    t.step();
    castAt(t, P1, 4, 0);
    const first = run(t, 90);
    const firstExpiry = burnInstances(t, post)[0]!.expiresAt!;
    castAt(t, P1, 4, 0);
    const second = run(t, 20);
    const hit2 = boltHit(second, post)!;
    expect(boltHit(first, post)).toBeDefined();
    expect(hit2).toBeDefined();
    expect(burnInstances(t, post)).toHaveLength(1);
    expect(burnInstances(t, post)[0]!.expiresAt).toBe(hit2.tick + 100);
    expect(burnInstances(t, post)[0]!.expiresAt).toBeGreaterThan(firstExpiry);
  });

  it('two holders burn the same target independently', () => {
    const { t, post } = rig();
    const hero2 = t.spawn({ x: 0, y: 3 }, { owner: P2 });
    t.step();
    equip(t, hero2, P2);
    castAt(t, P1, 4, 0);
    castAt(t, P2, 4, 0);
    run(t, 20);
    expect(burnInstances(t, post).map((s) => s.source).sort()).toHaveLength(2);
  });

  it('after selling the Codex no new burn is applied', () => {
    const { t, post } = rig();
    t.intent(P1, { type: 'sellItem', slot: 0 });
    t.step();
    castAt(t, P1, 4, 0);
    const evs = run(t, 40);
    expect(boltHit(evs, post)).toBeDefined();
    expect(burnsApplied(evs)).toHaveLength(0);
  });

  it('a burn kill credits the holder with the bounty gold', () => {
    const { t, hero, post } = rig();
    castAt(t, P1, 4, 0);
    const evs = run(t, 20);
    expect(boltHit(evs, post)).toBeDefined();
    t.sim.world.getOrThrow(post, Health).hp = 5;
    const after = run(t, 25);
    expect(after.some((x) => x.e.type === 'unitDied' && x.e.unit === post && x.e.killer === hero)).toBe(true);
    expect(after.filter((x) => x.e.type === 'goldGained').map((x) => x.e)).toEqual([{ type: 'goldGained', unit: hero, amount: 25, reason: 'kill' }]);
    expect(t.sim.world.getOrThrow(hero, Wallet).gold).toBe(25);
  });

  it('a bolt that kills applies no burn to the dying target', () => {
    const { t, post } = rig();
    t.sim.world.getOrThrow(post, Health).hp = 1;
    castAt(t, P1, 4, 0);
    const evs = run(t, 30);
    expect(evs.some((x) => x.e.type === 'unitDied' && x.e.unit === post)).toBe(true);
    expect(burnsApplied(evs)).toHaveLength(0);
  });
});
