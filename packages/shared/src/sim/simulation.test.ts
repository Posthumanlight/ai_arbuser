import { describe, expect, it } from 'vitest';
import { ARENA_MAP } from '../data/maps/arena';
import { buildRegistry } from '../data/registry';
import { DUMMY_UNIT } from '../data/units/dummy';
import { createTestWorld } from '../testing/createTestWorld';
import type { System } from './context';
import type { PlayerId } from './intents/types';
import { SIM_PHASES, type SimPhase } from './phases';
import { createSimulation } from './simulation';

describe('simulation', () => {
  it('step advances tick and runs phases in SIM_PHASES order', () => {
    const calls: SimPhase[] = [];
    const probes: System[] = [...SIM_PHASES].reverse().map((phase) => ({
      name: `probe-${phase}`,
      phase,
      run: () => {
        calls.push(phase);
      },
    }));
    const sim = createSimulation({ seed: 1, data: buildRegistry({ units: [DUMMY_UNIT], map: ARENA_MAP }), extraSystems: probes });
    expect(sim.tick).toBe(0);
    const res = sim.step([]);
    expect(res.tick).toBe(1);
    expect(sim.tick).toBe(1);
    expect(calls).toEqual([...SIM_PHASES]);
  });

  it('same seed + same intents → same stateHash after 200 ticks', () => {
    const run = (): string => {
      const t = createTestWorld({ seed: 7 });
      const players = ['p1', 'p2', 'p3'] as PlayerId[];
      players.forEach((p, i) => t.spawn({ x: i, y: 0 }, { owner: p }));
      for (let k = 0; k < 200; k++) {
        if (k % 25 === 0) {
          players.forEach((p, i) => t.intent(p, { type: 'moveTo', x: ((k * 7 + i * 13) % 30) - 15, y: ((k * 3 + i * 5) % 30) - 15 }));
        }
        t.step();
      }
      return t.sim.stateHash();
    };
    expect(run()).toBe(run());
  });

  it('spawnUnit emits unitSpawned on the next step', () => {
    const t = createTestWorld();
    const e = t.spawn({ x: 0, y: 0 });
    const res = t.sim.step([]);
    expect(res.events).toContainEqual({ type: 'unitSpawned', unit: e });
  });

  it('buildRegistry throws listing every invalid unit', () => {
    expect(() =>
      buildRegistry({
        units: [
          { ...DUMMY_UNIT, id: 'bad.radius', radius: 0 },
          { ...DUMMY_UNIT, id: 'bad.stat', stats: { base: { moveSpeed: Number.NaN } } },
        ],
        map: ARENA_MAP,
      }),
    ).toThrow(/bad\.radius[\s\S]*bad\.stat/);
  });
});
