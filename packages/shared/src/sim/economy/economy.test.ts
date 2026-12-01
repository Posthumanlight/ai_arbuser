import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import type { StatusDef } from '../../data/statuses/types';
import { CHASER_UNIT } from '../../data/units/chaser';
import { TRAINING_POST_UNIT } from '../../data/units/trainingPost';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { TeamProgress } from '../progression/teamProgress';
import { createEffectContext } from '../effects/context';
import type { SimEvent } from '../events';
import { Wallet } from './wallet';

const lethalPulse: StatusDef = {
  id: 'status.test-lethal',
  name: 'Lethal',
  duration: 2,
  stacking: 'refresh',
  periodic: { interval: 1, effects: [{ type: 'damage', damageType: 'true', amount: { base: 1e6 } }] },
};

function rig(): { t: TestWorld; hero: EntityId; post: EntityId; creep: EntityId } {
  const t = createTestWorld({ combat: false, units: [TRAINING_POST_UNIT], statuses: [lethalPulse] });
  const hero = t.spawn({ x: 0, y: 0 });
  const post = t.sim.spawnUnit(TRAINING_POST_UNIT.id, { at: { x: 4, y: 0 }, zone: 'arena', team: 'enemies' });
  const creep = t.sim.spawnUnit(CHASER_UNIT.id, { at: { x: 4, y: 4 }, zone: 'arena', team: 'enemies' });
  t.step();
  return { t, hero, post, creep };
}
const lethal = (t: TestWorld, from: EntityId, to: EntityId) =>
  t.sim.services.effects.enqueue(
    { type: 'damage', damageType: 'true', amount: { base: 1e6 } },
    createEffectContext(t.sim.world, t.sim.stats, from, { kind: 'ability', id: 'ability.test' }, 1, { target: to }),
  );
function run(t: TestWorld, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}
const gold = (t: TestWorld, e: EntityId) => t.sim.world.getOrThrow(e, Wallet).gold;
const teamXp = (t: TestWorld) => {
  for (const e of t.sim.world.query(TeamProgress).entities) return t.sim.world.getOrThrow(e, TeamProgress);
  throw new Error('no team progress');
};

describe('rewards', () => {
  it('the chaser bounty is 25 gold and 20 XP (data)', () => {
    expect(CHASER_UNIT.bounty).toEqual({ xp: 20, gold: 25 });
  });

  it('a kill pays 25 gold and 20 XP exactly once, even with overkill in one tick', () => {
    const { t, hero, post } = rig();
    const xp0 = teamXp(t).xp;
    lethal(t, hero, post);
    lethal(t, hero, post);
    const evs = run(t, 2);
    expect(gold(t, hero)).toBe(25);
    expect(teamXp(t).xp).toBe(xp0 + 20);
    expect(evs.filter((e) => e.type === 'goldGained')).toEqual([{ type: 'goldGained', unit: hero, amount: 25, reason: 'kill' }]);
  });

  it('a kill by a status pulse pays its applier', () => {
    const { t, hero, post } = rig();
    t.sim.services.statuses.apply(post, lethalPulse.id, createEffectContext(t.sim.world, t.sim.stats, hero, { kind: 'ability', id: 'ability.x' }, 1, { target: post }), t.sim.tick);
    run(t, 25);
    expect(t.sim.world.has(post, Wallet)).toBe(false);
    expect(gold(t, hero)).toBe(25);
  });

  it('a creep killer pays nothing', () => {
    const { t, post, creep } = rig();
    const xp0 = teamXp(t).xp;
    lethal(t, creep, post);
    const evs = run(t, 2);
    expect(evs.some((e) => e.type === 'goldGained')).toBe(false);
    expect(teamXp(t).xp).toBe(xp0);
  });

  it('a killer that left the world is ignored', () => {
    const { t, hero, post } = rig();
    lethal(t, hero, post);
    t.sim.despawn(hero);
    expect(() => run(t, 2)).not.toThrow();
  });

  it('grantGold adds to the wallet and emits goldGained', () => {
    const { t, hero } = rig();
    t.sim.services.rewards.grantGold(hero, 500, 'debug');
    const evs = run(t, 1);
    expect(gold(t, hero)).toBe(500);
    expect(evs).toContainEqual({ type: 'goldGained', unit: hero, amount: 500, reason: 'debug' });
  });

  it('heroes start with an empty wallet; creeps have none', () => {
    const { t, hero, creep } = rig();
    expect(gold(t, hero)).toBe(0);
    expect(t.sim.world.has(creep, Wallet)).toBe(false);
  });
});
