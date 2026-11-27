import { describe, expect, it } from 'vitest';
import { createTestWorld } from '../../testing/createTestWorld';
import { Motion, PathState } from '../components/core';
import type { PlayerId } from './types';

describe('IntentIngestSystem', () => {
  it('three moveTo intents for one unit in one tick → only the last goal is used', () => {
    const t = createTestWorld();
    const p = 'p' as PlayerId;
    const e = t.spawn({ x: 0, y: 0 }, { owner: p });
    t.intent(p, { type: 'moveTo', x: 5, y: 0 });
    t.intent(p, { type: 'moveTo', x: -5, y: 0 });
    t.intent(p, { type: 'moveTo', x: 0, y: 7 });
    t.step(1);
    expect(t.sim.world.getOrThrow(e, Motion).goal).toEqual({ kind: 'point', x: 0, y: 7 });
  });

  it('with 20 units issuing moveTo in the same tick, at most 8 paths are computed per tick and all within 3 ticks', () => {
    const t = createTestWorld();
    const es = Array.from({ length: 20 }, (_, i) => {
      const p = `p${i}` as PlayerId;
      const e = t.spawn({ x: (i % 5) * 1.5 - 3, y: Math.floor(i / 5) * 1.5 - 3 }, { owner: p });
      t.intent(p, { type: 'moveTo', x: 10, y: (i % 7) - 3 });
      return e;
    });
    const pending = () => es.filter((e) => t.sim.world.getOrThrow(e, PathState).pending).length;
    t.step(1);
    expect(pending()).toBe(12);
    t.step(1);
    expect(pending()).toBe(4);
    t.step(1);
    expect(pending()).toBe(0);
  });

  it('intent from a player with no unit emits intentRejected', () => {
    const t = createTestWorld();
    t.intent('ghost' as PlayerId, { type: 'stop' });
    const res = t.sim.step(t.drain());
    expect(res.events).toContainEqual({ type: 'intentRejected', player: 'ghost', reason: 'noUnit' });
  });

  it('non-finite moveTo is ignored and never produces NaN positions', () => {
    const t = createTestWorld();
    const p = 'p' as PlayerId;
    const e = t.spawn({ x: 1, y: 2 }, { owner: p });
    t.intent(p, { type: 'moveTo', x: Number.NaN, y: 3 });
    t.step(5);
    expect(t.pos(e)).toEqual({ x: 1, y: 2 });
  });
});
