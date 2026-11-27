import { Encoder } from '@colyseus/schema';
import { Owner, Position, SYNCED_COMPONENTS, createTestWorld, type PlayerId } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { buildNetSchemas, type MatchStateLike } from './buildNetSchemas';
import { SyncAdapter } from './SyncAdapter';

function setup() {
  const t = createTestWorld();
  const schemas = buildNetSchemas(SYNCED_COMPONENTS);
  const state = new schemas.MatchState() as unknown as MatchStateLike;
  const adapter = new SyncAdapter(t.sim.world, SYNCED_COMPONENTS, schemas, state);
  return { t, schemas, state, adapter };
}

describe('SyncAdapter', () => {
  it('adds a NetEntity per entity with synced components, with field values equal to the components', () => {
    const { t, state, adapter } = setup();
    const e = t.spawn({ x: 3, y: -2 }, { owner: 'p1' as PlayerId });
    adapter.apply(t.sim.tick);
    const ne = state.entities.get(String(e));
    expect(ne).toBeDefined();
    expect(ne!.position!.x).toBeCloseTo(3, 2);
    expect(ne!.position!.y).toBeCloseTo(-2, 2);
    expect(ne!.owner!.player).toBe('p1');
    expect(ne!.unitKind!.defId).toBe('unit.dummy');
    expect(ne!.zone!.zone).toBe('arena');
  });

  it('updates only changed fields', () => {
    const { t, state, adapter } = setup();
    const e = t.spawn({ x: 0, y: 0 });
    t.spawn({ x: 5, y: 5 });
    adapter.apply(1);
    const encoder = new Encoder(state as never);
    encoder.encodeAll();
    encoder.discardChanges();

    expect(adapter.apply(1)).toBe(0);
    expect(encoder.encode().length).toBe(0);

    t.sim.world.getOrThrow(e, Position).x = 1.25;
    expect(adapter.apply(1)).toBe(1);
    expect(encoder.encode().length).toBeGreaterThan(0);
    expect(state.entities.get(String(e))!.position!.x).toBeCloseTo(1.25, 2);
  });

  it('removes destroyed entities', () => {
    const { t, state, adapter } = setup();
    const e = t.spawn({ x: 0, y: 0 });
    adapter.apply(1);
    expect(state.entities.has(String(e))).toBe(true);
    t.sim.despawn(e);
    adapter.apply(2);
    expect(state.entities.has(String(e))).toBe(false);
  });

  it('clears a component child when the component is removed from a living entity', () => {
    const { t, state, adapter } = setup();
    const e = t.spawn({ x: 0, y: 0 }, { owner: 'p1' as PlayerId });
    adapter.apply(1);
    expect(state.entities.get(String(e))!.owner).toBeDefined();
    t.sim.world.remove(e, Owner);
    t.sim.world.flush();
    adapter.apply(2);
    expect(state.entities.get(String(e))!.owner).toBeUndefined();
    expect(state.entities.get(String(e))!.position).toBeDefined();
  });

  it('writes the sim tick into state', () => {
    const { state, adapter } = setup();
    adapter.apply(42);
    expect(state.tick).toBe(42);
  });
});
