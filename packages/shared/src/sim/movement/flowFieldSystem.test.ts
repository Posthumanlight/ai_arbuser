import { describe, expect, it } from 'vitest';
import { World, type EntityId } from '../../ecs';
import type { ZoneId } from '../../data/maps/types';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { Motion, Position, UnitKind, Zone, type UnitKindId } from '../components/core';
import type { SimContext } from '../context';
import { FlowFields } from './flowField';
import { NavGrid } from './navGrid';
import { OccupancyGrid } from './occupancy';
import { FLOW_REBUILD_INTERVAL, createFlowFieldSystem } from './systems/flowFieldSystem';

function setup() {
  const nav = new NavGrid(OPEN_ARENA_MAP);
  const flow = new FlowFields(nav, OPEN_ARENA_MAP.zones.map((z) => z.id));
  const services = { flow, occupancy: new OccupancyGrid(nav) };
  const world = new World();
  const system = createFlowFieldSystem();
  let tick = 0;
  const unit = (kind: UnitKindId, zone: ZoneId, x: number, y: number, flowGoal = false): EntityId => {
    const e = world.create();
    world.add(e, UnitKind, { kind, defId: 'x' });
    world.add(e, Position, { x, y });
    world.add(e, Zone, { zone });
    world.add(e, Motion, { vx: 0, vy: 0, goal: flowGoal ? { kind: 'flow' } : null, lastDist: Infinity, stuckTicks: 0 });
    world.flush();
    return e;
  };
  const step = (): void => {
    tick++;
    system.run(world, { tick, services } as unknown as SimContext);
  };
  return { world, flow, unit, step, get tick() { return tick; } };
}

describe('FlowFieldSystem', () => {
  it('does not rebuild while no unit has a flow goal', () => {
    const t = setup();
    t.unit('hero', 'arena', 0, 0);
    t.unit('creep', 'arena', 5, 0);
    for (let i = 0; i < 12; i++) t.step();
    expect(t.flow.field('arena')!.rebuildCount).toBe(0);
  });

  it('a unit given a flow goal mid-run gets a usable field on that same tick', () => {
    const t = setup();
    t.unit('hero', 'arena', 0, 0);
    const creep = t.unit('creep', 'arena', 5, 0);
    for (let i = 0; i < 3; i++) t.step();
    t.world.getOrThrow(creep, Motion).goal = { kind: 'flow' };
    t.step();
    const out = { x: 0, y: 0 };
    expect(t.flow.field('arena')!.sample(5, 0, out)).toBe(true);
    expect(out.x).toBeLessThan(-0.9);
  });

  it('rebuilds every 5 ticks per zone, staggered between zones', () => {
    const t = setup();
    t.unit('hero', 'arena', 0, 0);
    t.unit('creep', 'arena', 5, 0, true);
    t.unit('hero', 'duel', 34, 0);
    t.unit('creep', 'duel', 38, 0, true);
    const ticks: Record<string, number[]> = { arena: [], duel: [] };
    const last: Record<string, number> = { arena: 0, duel: 0 };
    for (let i = 0; i < 20; i++) {
      t.step();
      for (const z of ['arena', 'duel'] as const) {
        const n = t.flow.field(z)!.rebuildCount;
        if (n !== last[z]) ticks[z]!.push(t.tick);
        last[z] = n;
      }
    }
    expect(FLOW_REBUILD_INTERVAL).toBe(5);
    expect(ticks.arena).toEqual([1, 5, 10, 15, 20]); // first source builds at once, then tick % 5 === 0
    expect(ticks.duel).toEqual([1, 4, 9, 14, 19]); // offset by the zone index
  });

  it('clears the field when the zone has no heroes left', () => {
    const t = setup();
    const hero = t.unit('hero', 'arena', 0, 0);
    t.unit('creep', 'arena', 5, 0, true);
    t.step();
    const field = t.flow.field('arena')!;
    const out = { x: 0, y: 0 };
    expect(field.sample(5, 0, out)).toBe(true);
    t.world.destroy(hero);
    t.world.flush();
    t.step();
    expect(field.sourceCount).toBe(0);
    expect(field.sample(5, 0, out)).toBe(false);
  });
});
