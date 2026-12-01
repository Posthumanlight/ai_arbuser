import { describe, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ARENA_MAP } from '../../data/maps/arena';
import { buildRegistry } from '../../data/registry';
import { CHASER_UNIT } from '../../data/units/chaser';
import { DUMMY_UNIT } from '../../data/units/dummy';
import type { PlayerId, QueuedIntent } from '../intents/types';
import type { System } from '../context';
import { createEffectContext } from '../effects/context';
import { Health } from '../components/core';
import { createSimulation } from '../simulation';

declare const performance: { now(): number };
declare const console: { log(message: string): void };

const HEROES = [
  { x: 4, y: 0 },
  { x: 1.2, y: 3.8 },
  { x: -3.2, y: 2.3 },
  { x: -3.2, y: -2.3 },
  { x: 1.2, y: -3.8 },
];
const CHASERS = 100;
const WARMUP_TICKS = 100;
const SAMPLE_TICKS = 400;
const CODEX = 'item.cinder-codex';
const BURN = 'status.cinder-burn';

/**
 * Status + trigger cost per tick (phases status → effects), with 5 Codex holders casting Arc Bolt every
 * second and all 100 chasers kept burning (re-applied every 4 s). Reported only (no gate). Chasers are
 * healed to full before every tick so all 100 stay alive and burning (worst case). Probes: an extra
 * combat-phase system starts the clock, an extra effects-phase system stops it.
 */
function measure(): number[] {
  let t0 = 0;
  const samples: number[] = [];
  const start: System = { name: 'StatusProbeStart', phase: 'combat', run: () => void (t0 = performance.now()) };
  const stop: System = { name: 'StatusProbeStop', phase: 'effects', run: () => void samples.push(performance.now() - t0) };
  const sim = createSimulation({ seed: 1, data: buildRegistry({ units: [DUMMY_UNIT, CHASER_UNIT], map: ARENA_MAP }), extraSystems: [start, stop] });
  const heroes = HEROES.map((at, i) => sim.spawnUnit(DUMMY_UNIT.id, { at, zone: 'arena', team: 'heroes', owner: `bench${i}` as PlayerId }));
  const chasers: EntityId[] = [];
  for (let i = 0; i < CHASERS; i++) {
    const a = (i / CHASERS) * Math.PI * 2;
    const r = 11 + (i % 5) * 0.8;
    chasers.push(sim.spawnUnit(CHASER_UNIT.id, { at: { x: Math.cos(a) * r, y: Math.sin(a) * r }, zone: 'arena', team: 'enemies' }));
  }
  let seq = 0;
  const first: QueuedIntent[] = heroes.map((h, i) => {
    sim.services.rewards.grantGold(h, 1100, 'debug');
    return { player: `bench${i}` as PlayerId, seq: seq++, intent: { type: 'buyItem', itemId: CODEX } };
  });
  sim.step(first);
  const step = (k: number): void => {
    const inbox: QueuedIntent[] = [];
    if (k % 20 === 0) {
      HEROES.forEach((_, i) => {
        const a = k * 0.07 + i * 1.3;
        inbox.push({ player: `bench${i}` as PlayerId, seq: seq++, intent: { type: 'cast', slot: 'Q', x: Math.cos(a) * 20, y: Math.sin(a) * 20 } });
      });
    }
    if (k % 80 === 0) {
      chasers.forEach((c, i) => {
        const h = heroes[i % heroes.length]!;
        if (sim.world.alive(c) && sim.world.alive(h)) {
          sim.services.statuses.apply(c, BURN, createEffectContext(sim.world, sim.stats, h, { kind: 'ability', id: 'ability.arc-bolt' }, 1, { target: c }), sim.tick);
        }
      });
    }
    for (const c of chasers) {
      const h = sim.world.get(c, Health);
      if (h) h.hp = sim.stats.get(c, 'maxHp');
    }
    sim.step(inbox);
  };
  for (let k = 0; k < WARMUP_TICKS; k++) step(k);
  samples.length = 0;
  for (let k = WARMUP_TICKS; k < WARMUP_TICKS + SAMPLE_TICKS; k++) step(k);
  return samples;
}

describe('status + trigger phases (ARENA_MAP, 5 Codex heroes + 100 burning chasers)', () => {
  it('reported', () => {
    const s = measure().sort((a, b) => a - b);
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    console.log(`status+effects phases: mean ${mean.toFixed(3)} ms, p50 ${s[s.length >> 1]!.toFixed(3)} ms, p95 ${s[Math.floor(s.length * 0.95)]!.toFixed(3)} ms, max ${s[s.length - 1]!.toFixed(3)} ms (reported, no gate)
`);
  });
});
