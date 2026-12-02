import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { MATCH_MAP } from '../../data/maps/match';
import type { RoundDef } from '../../data/rounds';
import { WAVES } from '../../data/waves';
import { INNAE_UNIT } from '../../data/heroes/innae';
import { DEFAULT_HERO_ID } from '../../data/teams';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Dead, Health, UnitKind, Zone } from '../components/core';
import { createEffectContext } from '../effects/context';
import type { SimEvent } from '../events';
import type { PlayerId } from '../intents/types';
import { secondsToTicks } from '../phases';
import { MatchState } from './matchState';
import { TeamWave } from './teamWave';

const P1 = 'p1' as PlayerId;
const P2 = 'p2' as PlayerId;
const small = (final = false): RoundDef => ({
  kind: 'wave',
  chunks: [{ groups: [{ creep: 'unit.chaser', count: 1, spawn: 0, interval: 1 }], delay: 10 }],
  ...(final ? { final: true } : {}),
});
const TABLE: readonly RoundDef[] = [small(), small(), small(true)];

function rig(): { t: TestWorld; heroes: Map<PlayerId, EntityId> } {
  const t = createTestWorld({ mode: 'match', map: MATCH_MAP, rounds: TABLE, combat: false, units: [INNAE_UNIT] });
  const heroes = t.sim.startMatch({ team1: [{ player: P1 }], team2: [{ player: P2 }] });
  return { t, heroes };
}
const phase = (t: TestWorld) => {
  for (const e of t.sim.world.query(MatchState).entities) return t.sim.world.getOrThrow(e, MatchState);
  throw new Error('no match state');
};
function run(t: TestWorld, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...t.sim.step(t.drain()).events);
  return out;
}
/** Test stand-in for the spawner (T5): every active team's wave counts as cleared. */
const clearWaves = (t: TestWorld) => {
  for (const e of t.sim.world.query(TeamWave).entities) {
    const w = t.sim.world.getOrThrow(e, TeamWave);
    if (w.outcome === 'fighting') w.outcome = 'cleared';
  }
};
const PREP = secondsToTicks(WAVES.prepSeconds);

describe('startMatch hero select', () => {
  const defOf = (t: TestWorld, e: EntityId) => t.sim.world.getOrThrow(e, UnitKind).defId;
  const world = () => createTestWorld({ mode: 'match', map: MATCH_MAP, rounds: TABLE, combat: false, units: [INNAE_UNIT] });

  it('each roster entry spawns its own hero; an entry without a heroId gets the default; duplicates are allowed', () => {
    const t = world();
    const heroes = t.sim.startMatch({
      team1: [{ player: P1, heroId: 'unit.innae' }, { player: P2 }],
      team2: [{ player: 'p3' as PlayerId, heroId: 'unit.innae' }],
    });
    expect(defOf(t, heroes.get(P1)!)).toBe('unit.innae');
    expect(defOf(t, heroes.get(P2)!)).toBe(DEFAULT_HERO_ID);
    expect(defOf(t, heroes.get('p3' as PlayerId)!)).toBe('unit.innae');
  });

  it('an unknown or non-selectable hero id throws', () => {
    expect(() => world().sim.startMatch({ team1: [{ player: P1, heroId: 'unit.nope' }] })).toThrow(/hero/);
    expect(() => world().sim.startMatch({ team1: [{ player: P1, heroId: 'unit.chaser' }] })).toThrow(/hero/);
  });
});

describe('match director', () => {
  it('startMatch spawns each player in its team arena and enters prep, round 1', () => {
    const { t, heroes } = rig();
    expect(t.sim.world.getOrThrow(heroes.get(P1)!, Zone).zone).toBe('arena1');
    expect(t.sim.world.getOrThrow(heroes.get(P2)!, Zone).zone).toBe('arena2');
    expect(phase(t)).toMatchObject({ phase: 'prep', round: 1 });
    expect(t.sim.services.match.activeTeams()).toEqual(['team1', 'team2']);
  });

  it('phases run prep → wave → prep … → end, round by round', () => {
    const { t } = rig();
    const changes: string[] = [];
    for (let i = 0; i < 3 * (PREP + 5) + 10; i++) {
      for (const e of t.sim.step(t.drain()).events) if (e.type === 'matchPhaseChanged') changes.push(`${e.phase}${e.round}`);
      if (phase(t).phase === 'wave') clearWaves(t);
    }
    expect(changes).toEqual(['prep1', 'wave1', 'prep2', 'wave2', 'prep3', 'wave3', 'end3']);
    expect(phase(t).phase).toBe('end');
  });

  it('only active teams fight a wave', () => {
    const { t } = rig();
    run(t, PREP + 1);
    const outcomes = [...t.sim.world.query(TeamWave).entities].map((e) => t.sim.world.getOrThrow(e, TeamWave).outcome);
    expect(outcomes).toEqual(['fighting', 'fighting', 'idle', 'idle']);
  });

  it('the dead stay dead through the wave and revive at the next prep, full and in their arena', () => {
    const { t, heroes } = rig();
    const h = heroes.get(P1)!;
    run(t, PREP + 1);
    t.sim.services.effects.enqueue({ type: 'damage', damageType: 'true', amount: { base: 1e6 } }, createEffectContext(t.sim.world, t.sim.stats, h, { kind: 'ability', id: 'ability.kill' }, 1, { target: h }));
    run(t, 300);
    expect(t.sim.world.has(h, Dead)).toBe(true);
    clearWaves(t);
    run(t, 2);
    expect(phase(t)).toMatchObject({ phase: 'prep', round: 2 });
    expect(t.sim.world.has(h, Dead)).toBe(false);
    expect(t.sim.world.getOrThrow(h, Health).hp).toBe(t.sim.stats.get(h, 'maxHp'));
    expect(t.sim.world.getOrThrow(h, Zone).zone).toBe('arena1');
  });

  it('the shop is open in prep and closed during a wave', () => {
    const { t, heroes } = rig();
    t.sim.services.rewards.grantGold(heroes.get(P1)!, 1000, 'debug');
    t.intent(P1, { type: 'buyItem', itemId: 'item.plated-vest' });
    expect(run(t, 1).some((e) => e.type === 'itemBought')).toBe(true);
    run(t, PREP);
    expect(phase(t).phase).toBe('wave');
    t.intent(P1, { type: 'buyItem', itemId: 'item.plated-vest' });
    expect(run(t, 1).filter((e) => e.type === 'shopRejected').map((e) => (e.type === 'shopRejected' ? e.reason : ''))).toEqual(['closed']);
  });

  it('a wave whose timer runs out fails every unfinished team (timedOut)', () => {
    const { t } = rig();
    run(t, PREP + 1);
    run(t, secondsToTicks(WAVES.waveTimer.wave) + 1);
    const outcomes = [...t.sim.world.query(TeamWave).entities].map((e) => t.sim.world.getOrThrow(e, TeamWave).outcome);
    expect(outcomes.slice(0, 2)).toEqual(['timedOut', 'timedOut']);
  });

  it('skipPhase ends prep now', () => {
    const { t } = rig();
    t.sim.services.match.skipPhase();
    run(t, 1);
    expect(phase(t).phase).toBe('wave');
  });

  it('the state hash covers the match phase', () => {
    const a = rig();
    const b = rig();
    expect(a.t.sim.stateHash()).toBe(b.t.sim.stateHash());
    b.t.sim.services.match.skipPhase();
    run(a.t, 1);
    run(b.t, 1);
    expect(a.t.sim.stateHash()).not.toBe(b.t.sim.stateHash());
  });

  it('sandbox mode (default) keeps free play: no match, 5 s respawn, shop always open', () => {
    const t = createTestWorld({ combat: false });
    const h = t.spawn({ x: 0, y: 0 });
    t.step();
    expect(phase(t).phase).toBe('sandbox');
    t.sim.services.effects.enqueue({ type: 'damage', damageType: 'true', amount: { base: 1e6 } }, createEffectContext(t.sim.world, t.sim.stats, h, { kind: 'ability', id: 'ability.kill' }, 1, { target: h }));
    run(t, 2);
    expect(t.sim.world.has(h, Dead)).toBe(true);
    run(t, 101);
    expect(t.sim.world.has(h, Dead)).toBe(false);
  });
});
