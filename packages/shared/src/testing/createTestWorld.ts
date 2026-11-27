import type { EntityId } from '../ecs';
import type { ArenaMapDef, ZoneId } from '../data/maps/types';
import { buildRegistry } from '../data/registry';
import { CHASER_UNIT } from '../data/units/chaser';
import { DUMMY_UNIT } from '../data/units/dummy';
import type { UnitDef } from '../data/units/types';
import type { Vec2 } from '../math/vec2';
import { Position } from '../sim/components/core';
import type { Intent, PlayerId, QueuedIntent } from '../sim/intents/types';
import { createSimulation, type Simulation } from '../sim/simulation';
import { OPEN_ARENA_MAP } from './fixtures';

export interface TestWorld {
  readonly sim: Simulation;
  spawn(at: Vec2, o?: { owner?: PlayerId; defId?: string; zone?: ZoneId }): EntityId;
  /** Queue an intent for the next step. */
  intent(player: PlayerId, i: Intent): void;
  /** Take (and clear) the queued intents — for tests that call sim.step directly. */
  drain(): QueuedIntent[];
  step(n?: number): void;
  pos(e: EntityId): Vec2;
}

/** Same composition root as the server, without the network. */
export function createTestWorld(o: { seed?: number; units?: readonly UnitDef[]; map?: ArenaMapDef } = {}): TestWorld {
  const sim = createSimulation({
    seed: o.seed ?? 1,
    // Default: the demo arena without pillars, so mechanics tests are independent of the layout.
    data: buildRegistry({ units: [DUMMY_UNIT, CHASER_UNIT, ...(o.units ?? [])], map: o.map ?? OPEN_ARENA_MAP }),
  });
  let queued: QueuedIntent[] = [];
  let seq = 0;
  const drain = (): QueuedIntent[] => {
    const out = queued;
    queued = [];
    return out;
  };
  return {
    sim,
    spawn: (at, s = {}) =>
      sim.spawnUnit(s.defId ?? DUMMY_UNIT.id, { at, zone: s.zone ?? 'arena', team: 'heroes', ...(s.owner ? { owner: s.owner } : {}) }),
    intent: (player, intent) => {
      queued.push({ player, seq: seq++, intent });
    },
    drain,
    step: (n = 1) => {
      for (let i = 0; i < n; i++) sim.step(drain());
    },
    pos: (e) => {
      const p = sim.world.getOrThrow(e, Position);
      return { x: p.x, y: p.y };
    },
  };
}
