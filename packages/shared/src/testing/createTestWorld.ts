import type { EntityId } from '../ecs';
import type { ArenaMapDef, ZoneId } from '../data/maps/types';
import { buildRegistry } from '../data/registry';
import { ABILITY_DEFS } from '../data/abilities';
import { RESOURCE_DEFS } from '../data/resources';
import type { ResourceDef } from '../data/resources/types';
import { STATUS_DEFS } from '../data/statuses';
import type { StatusDef } from '../data/statuses/types';
import { ITEM_DEFS } from '../data/items';
import type { ItemDef } from '../data/items/types';
import type { ShopRules } from '../sim/items/shopRules';
import type { RoundDef } from '../data/rounds';
import type { AbilityDef } from '../sim/abilities/types';
import { CHASER_UNIT } from '../data/units/chaser';
import { DUMMY_UNIT } from '../data/units/dummy';
import type { UnitDef } from '../data/units/types';
import type { Vec2 } from '../math/vec2';
import { Position, type TeamId } from '../sim/components/core';
import type { Intent, PlayerId, QueuedIntent } from '../sim/intents/types';
import type { System } from '../sim/context';
import { createSimulation, type Simulation } from '../sim/simulation';
import { OPEN_ARENA_MAP } from './fixtures';

export interface TestWorld {
  readonly sim: Simulation;
  spawn(at: Vec2, o?: { owner?: PlayerId; defId?: string; zone?: ZoneId; team?: TeamId }): EntityId;
  /** Queue an intent for the next step. */
  intent(player: PlayerId, i: Intent): void;
  /** Take (and clear) the queued intents — for tests that call sim.step directly. */
  drain(): QueuedIntent[];
  step(n?: number): void;
  pos(e: EntityId): Vec2;
}

/** Same composition root as the server, without the network. */
/**
 * `combat: false` strips auto-attacks from the stock units (same ids), for movement scenarios that must not
 * turn into fights.
 */
export function createTestWorld(
  o: {
    seed?: number;
    units?: readonly UnitDef[];
    abilities?: readonly AbilityDef[];
    statuses?: readonly StatusDef[];
    resources?: readonly ResourceDef[];
    items?: readonly ItemDef[];
    shopRules?: ShopRules;
    /** `match` mode needs a map with team arenas (MATCH_MAP) and a round table. */
    mode?: 'sandbox' | 'match';
    rounds?: readonly RoundDef[];
    map?: ArenaMapDef;
    combat?: boolean;
    /** Extra systems (run after the built-ins of their phase). */
    extraSystems?: readonly System[];
  } = {},
): TestWorld {
  const stock: UnitDef[] = [DUMMY_UNIT, CHASER_UNIT].map((u) => (o.combat === false ? { ...u, attack: undefined } : u));
  const sim = createSimulation({
    seed: o.seed ?? 1,
    ...(o.shopRules ? { shopRules: o.shopRules } : {}),
    ...(o.mode ? { mode: o.mode } : {}),
    ...(o.extraSystems ? { extraSystems: o.extraSystems } : {}),
    // Default: the demo arena without pillars, so mechanics tests are independent of the layout.
    data: buildRegistry({ units: [...stock, ...(o.units ?? [])], abilities: [...ABILITY_DEFS, ...(o.abilities ?? [])],
      statuses: [...STATUS_DEFS, ...(o.statuses ?? [])],
      items: [...ITEM_DEFS, ...(o.items ?? [])],
      resources: [...RESOURCE_DEFS, ...(o.resources ?? [])],
      ...(o.rounds ? { rounds: o.rounds } : {}),
      map: o.map ?? OPEN_ARENA_MAP,
    }),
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
      sim.spawnUnit(s.defId ?? DUMMY_UNIT.id, { at, zone: s.zone ?? 'arena', team: s.team ?? 'team1', ...(s.owner ? { owner: s.owner } : {}) }),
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
