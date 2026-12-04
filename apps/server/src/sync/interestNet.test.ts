import { ColyseusTestServer } from '@colyseus/testing';
import { CHASER_UNIT, LOBBY_MSG, MATCH_LAYOUT, MATCH_ROOM, Position, Zone, type EntityId, type Simulation } from '@arena/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { MatchRoom } from '../match/MatchRoom';
import type { MatchStateLike, NetEntityLike } from './buildNetSchemas';

let colyseus: ColyseusTestServer;

// Own port: the other server test files listen on 2568/2598/2599/2600/2610/2620 in parallel.
beforeAll(async () => {
  const server = createApp();
  await server.listen(2630);
  colyseus = new ColyseusTestServer(server);
});
afterEach(async () => {
  await colyseus.cleanup();
});
afterAll(async () => {
  await colyseus.shutdown();
});

const ids = (state: unknown): string[] => [...((state as MatchStateLike).entities as unknown as Map<string, NetEntityLike>).keys()];
const get = (state: unknown, id: string): NetEntityLike | undefined => ((state as MatchStateLike).entities as unknown as Map<string, NetEntityLike>).get(id);
const simOf = (room: MatchRoom): Simulation => (room as unknown as { sim: Simulation }).sim;

async function ticks(room: MatchRoom, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await room.waitForNextSimulationTick();
}
async function until(room: MatchRoom, done: () => boolean, maxTicks = 40): Promise<void> {
  for (let i = 0; i < maxTicks && !done(); i++) await ticks(room, 1);
}

/** A match with client a in team 1 and client b in team 2, started. */
async function started() {
  const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, {});
  const a = await colyseus.connectTo(room);
  const b = await colyseus.connectTo(room);
  await ticks(room, 1);
  a.send(LOBBY_MSG.pick, { slot: 0 });
  b.send(LOBBY_MSG.pick, { slot: 3 });
  await ticks(room, 2);
  a.send(LOBBY_MSG.start, {});
  await until(room, () => ids(a.state).some((k) => get(a.state, k)?.owner?.player === a.sessionId));
  return { room, a, b };
}

describe('interest management by zone', () => {
  it("a team-1 client never receives units in arena 2, but gets team entities and the match state", async () => {
    const { room, a, b } = await started();
    const sim = simOf(room);
    const c2 = MATCH_LAYOUT.centres[1]!;
    const creep = sim.spawnUnit(CHASER_UNIT.id, { at: { x: c2.x, y: c2.y + 6 }, zone: 'arena2', team: 'enemies' });
    await until(room, () => ids(b.state).includes(String(creep)));
    await ticks(room, 3);
    expect(ids(b.state)).toContain(String(creep));
    expect(ids(a.state)).not.toContain(String(creep));
    const bHero = ids(b.state).find((k) => get(b.state, k)?.owner?.player === b.sessionId)!;
    expect(ids(a.state)).not.toContain(bHero);
    expect(ids(a.state).filter((k) => get(a.state, k)?.teamProgress !== undefined)).toHaveLength(4);
    expect(ids(a.state).some((k) => get(a.state, k)?.matchState !== undefined)).toBe(true);
  });

  it('actionView reaches a client only for units in its zones', async () => {
    const { room, a, b } = await started();
    const sim = simOf(room);
    const c2 = MATCH_LAYOUT.centres[1]!;
    const creep = sim.spawnUnit(CHASER_UNIT.id, { at: { x: c2.x, y: c2.y + 6 }, zone: 'arena2', team: 'enemies' });
    await until(room, () => get(b.state, String(creep))?.actionView !== undefined);
    await ticks(room, 3);
    expect(get(b.state, String(creep))?.actionView).toBeDefined();
    expect(typeof get(b.state, String(creep))?.actionView?.style).toBe('number'); // the attack style rides the synced view
    expect(get(a.state, String(creep))).toBeUndefined();
    const aHero = ids(a.state).find((k) => get(a.state, k)?.owner?.player === a.sessionId)!;
    expect(get(a.state, aHero)?.actionView).toBeDefined();
    const bHero = ids(b.state).find((k) => get(b.state, k)?.owner?.player === b.sessionId)!;
    expect(get(a.state, bHero)).toBeUndefined();
  });

  it('a unit moved to another arena leaves the old views and enters the new ones within a tick or two', async () => {
    const { room, a, b } = await started();
    const sim = simOf(room);
    const c1 = MATCH_LAYOUT.centres[0]!;
    const c2 = MATCH_LAYOUT.centres[1]!;
    const creep: EntityId = sim.spawnUnit(CHASER_UNIT.id, { at: { x: c1.x, y: c1.y + 6 }, zone: 'arena1', team: 'enemies' });
    await until(room, () => ids(a.state).includes(String(creep)));
    expect(ids(b.state)).not.toContain(String(creep));
    const p = sim.world.getOrThrow(creep, Position);
    p.x = c2.x;
    p.y = c2.y + 6;
    sim.world.getOrThrow(creep, Zone).zone = 'arena2';
    await ticks(room, 2);
    expect(ids(a.state)).not.toContain(String(creep));
    expect(ids(b.state)).toContain(String(creep));
  });

  it('a sandbox room shows everything to everyone', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const b = await colyseus.connectTo(room);
    await until(room, () => ids(a.state).some((k) => get(a.state, k)?.owner?.player === b.sessionId));
    expect(ids(a.state).some((k) => get(a.state, k)?.owner?.player === b.sessionId)).toBe(true);
  });
});
