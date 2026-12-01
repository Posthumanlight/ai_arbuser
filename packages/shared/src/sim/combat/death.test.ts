import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { RESPAWN_SECONDS } from '../../data/combat';
import { CHASER_UNIT } from '../../data/units/chaser';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Brain } from '../ai/components';
import { Collider, Dead, Health, Mana, Motion, Position } from '../components/core';
import { createEffectContext } from '../effects/context';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { secondsToTicks } from '../phases';
import { TeamProgress } from '../progression/teamProgress';

const P = 'p' as PlayerId;
const Q = 'q' as PlayerId;

const lethal = (t: TestWorld, source: EntityId, target: EntityId): void =>
  t.sim.services.effects.enqueue(
    { type: 'damage', damageType: 'true', amount: { base: 100_000 } },
    createEffectContext(t.sim.world, t.sim.stats, source, { kind: 'attack', id: 'test' }, 1, { target }),
  );
const chaser = (t: TestWorld, x: number, y: number): EntityId => t.sim.spawnUnit(CHASER_UNIT.id, { at: { x, y }, zone: 'arena', team: 'enemies' });
const teamXp = (t: TestWorld): number => {
  const e = t.sim.world.query(TeamProgress).entities[0]!;
  return t.sim.world.getOrThrow(e, TeamProgress).xp;
};
const of = (events: readonly SimEvent[], type: SimEvent['type']) => events.filter((e) => e.type === type);

describe('death, respawn, kill XP', () => {
  it('a chaser at 0 hp is gone after the tick and the team gains 20 XP', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const c = chaser(t, 3, 0);
    lethal(t, hero, c);
    const ev = t.sim.step([]).events;
    expect(t.sim.world.alive(c)).toBe(false);
    expect(of(ev, 'unitDied')).toEqual([{ type: 'unitDied', unit: c, killer: hero, kind: 'creep', defId: 'unit.chaser', rank: 'normal' }]);
    expect(teamXp(t)).toBe(20);
  });

  it('overkill in one tick grants bounty once', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const c = chaser(t, 3, 0);
    lethal(t, hero, c);
    lethal(t, hero, c);
    const ev = t.sim.step([]).events;
    expect(of(ev, 'unitDied')).toHaveLength(1);
    expect(teamXp(t)).toBe(20);
  });

  it('a chaser killed by a non-hero gives no XP', () => {
    const t = createTestWorld();
    const a = chaser(t, 3, 0);
    const b = chaser(t, -3, 0);
    lethal(t, b, a);
    t.step();
    expect(t.sim.world.alive(a)).toBe(false);
    expect(teamXp(t)).toBe(0);
  });

  it('a dead hero neither moves nor blocks', () => {
    const t = createTestWorld();
    const dead = t.spawn({ x: 0, y: 0 }, { owner: P });
    const walker = t.spawn({ x: -3, y: 0 }, { owner: Q });
    const killer = chaser(t, 0, 8);
    lethal(t, killer, dead);
    t.step();
    expect(t.sim.world.has(dead, Dead)).toBe(true);
    t.intent(P, { type: 'moveDir', dx: 1, dy: 0 });
    t.intent(Q, { type: 'moveDir', dx: 1, dy: 0 });
    t.step(30);
    expect(t.pos(dead)).toEqual({ x: 0, y: 0 });
    expect(t.pos(walker).x).toBeGreaterThan(3); // walked straight through the dead hero's spot
    expect(Math.abs(t.pos(walker).y)).toBeLessThan(0.05);
  });

  it('chasers and the flow field ignore a dead hero', () => {
    const t = createTestWorld();
    const dead = t.spawn({ x: 0, y: 0 }, { owner: P });
    const live = t.spawn({ x: 10, y: 0 }, { owner: Q });
    const cs = [chaser(t, 3, 3), chaser(t, 3, -3), chaser(t, -2, 2)];
    lethal(t, cs[0]!, dead);
    t.step(40);
    for (const c of cs) expect(t.sim.world.getOrThrow(c, Brain).target).toBe(live);
  });

  it('respawn at exactly 5 s with full hp and mp, on a free spot', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const killer = chaser(t, 0, 8);
    t.sim.world.getOrThrow(hero, Mana).mp = 0;
    lethal(t, killer, hero);
    const diedAt = t.sim.step([]).tick;
    let respawnedAt = -1;
    for (let i = 0; i < secondsToTicks(RESPAWN_SECONDS) + 5 && respawnedAt < 0; i++) {
      const res = t.sim.step([]);
      if (of(res.events, 'unitRespawned').length > 0) respawnedAt = res.tick;
    }
    expect(respawnedAt - diedAt).toBe(secondsToTicks(RESPAWN_SECONDS));
    t.step(); // flush of the removed Dead marker
    expect(t.sim.world.has(hero, Dead)).toBe(false);
    expect(t.sim.world.getOrThrow(hero, Health).hp).toBe(600);
    expect(t.sim.world.getOrThrow(hero, Mana).mp).toBe(300);
    const p = t.sim.world.getOrThrow(hero, Position);
    const kp = t.sim.world.getOrThrow(killer, Position);
    expect(Math.hypot(p.x - kp.x, p.y - kp.y)).toBeGreaterThanOrEqual(t.sim.world.getOrThrow(hero, Collider).radius + 0.4 - 1e-6);
  });

  it('stateHash is stable across death and respawn', () => {
    const run = (): string => {
      const t = createTestWorld({ seed: 3 });
      const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
      const k = chaser(t, 0, 8);
      lethal(t, k, hero);
      t.step(130);
      return t.sim.stateHash();
    };
    expect(run()).toBe(run());
  });
});

describe('commands while dead', () => {
  it('are dropped: after respawn the hero is idle', () => {
    const t = createTestWorld();
    const hero = t.spawn({ x: 0, y: 0 }, { owner: P });
    const killer = chaser(t, 0, 8);
    lethal(t, killer, hero);
    t.step();
    t.intent(P, { type: 'moveTo', x: 10, y: 0 });
    t.intent(P, { type: 'cast', slot: 'Q', x: 10, y: 0 });
    t.step(secondsToTicks(RESPAWN_SECONDS) + 2);
    expect(t.sim.world.has(hero, Dead)).toBe(false);
    expect(t.sim.world.getOrThrow(hero, Motion).goal).toBeNull();
  });
});

describe('same-tick respawns', () => {
  it('heroes respawning on the same tick never overlap', () => {
    const t = createTestWorld();
    const heroes = Array.from({ length: 7 }, (_, i) => t.spawn({ x: -6 + i * 2, y: 4 }, { owner: `h${i}` as PlayerId }));
    const killer = chaser(t, 0, -12);
    for (const h of heroes) lethal(t, killer, h);
    t.step(secondsToTicks(RESPAWN_SECONDS) + 3);
    for (let i = 0; i < heroes.length; i++) {
      for (let j = i + 1; j < heroes.length; j++) {
        const a = t.pos(heroes[i]!);
        const b = t.pos(heroes[j]!);
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(1 - 1e-6); // two radii 0.5
      }
    }
  });
});
