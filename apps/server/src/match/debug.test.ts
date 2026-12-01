import { ColyseusTestServer } from '@colyseus/testing';
import { DEBUG_MSG, MATCH_ROOM, type MoveInputLike, type Vec2 } from '@arena/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { MatchStateLike, NetEntityLike } from '../sync/buildNetSchemas';
import type { VizData } from './debug';
import type { MatchRoom } from './MatchRoom';

let colyseus: ColyseusTestServer;

// `boot(server, port)` ignores the port for a defineServer() instance (always 2568, which matchRoom.test.ts uses
// in parallel), so listen on our own port and wrap it.
beforeAll(async () => {
  const server = createApp();
  await server.listen(2598);
  colyseus = new ColyseusTestServer(server);
});
beforeEach(() => {
  process.env.ARENA_DEBUG = '1';
});
afterEach(async () => {
  delete process.env.ARENA_DEBUG;
  await colyseus.cleanup();
});
afterAll(async () => {
  await colyseus.shutdown();
});

const entities = (state: unknown): NetEntityLike[] => [...((state as MatchStateLike).entities as unknown as Map<string, NetEntityLike>).values()];
const chasers = (state: unknown): NetEntityLike[] => entities(state).filter((e) => e.unitKind?.defId === 'unit.chaser');
const heroes = (state: unknown): NetEntityLike[] => entities(state).filter((e) => e.owner !== undefined);

async function ticks(room: MatchRoom, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await room.waitForNextSimulationTick();
}

describe('debug tooling', () => {
  it('debug ignored without ARENA_DEBUG', async () => {
    delete process.env.ARENA_DEBUG;
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    a.send(DEBUG_MSG.spawnChasers, { n: 5 });
    a.send(DEBUG_MSG.viz, { on: true });
    await ticks(room, 15);
    expect(chasers(room.state)).toHaveLength(0);
    expect(room.vizSubscribers).toBe(0);
  });

  // Wall-clock budget: retried so a load spike from the parallel suite doesn't fail it; consistently slow spawning still does.
  it('spawn 100 chasers: no overlap, < 50 ms', { retry: 2 }, async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(DEBUG_MSG.spawnChasers, { n: 100 });
    await ticks(room, 3);
    const cs = chasers(room.state);
    expect(cs).toHaveLength(100);
    expect(room.lastDebugSpawnMs).toBeLessThan(50);
    const pts = cs.map((c) => ({ x: c.position!.x, y: c.position!.y, r: c.collider!.radius }));
    const hs = heroes(room.state).map((c) => ({ x: c.position!.x, y: c.position!.y, r: c.collider!.radius }));
    const all = [...pts, ...hs];
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const d = Math.hypot(all[i]!.x - all[j]!.x, all[i]!.y - all[j]!.y);
        expect(d).toBeGreaterThan(all[i]!.r + all[j]!.r - 0.05);
      }
  });

  it('bad spawn payloads are dropped without disconnecting', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    for (const bad of [{ n: 0 }, { n: 201 }, { n: 1.5 }, { n: 'x' }, null, 7]) a.send(DEBUG_MSG.spawnChasers, bad);
    await ticks(room, 3);
    expect(chasers(room.state)).toHaveLength(0);
    a.send(DEBUG_MSG.spawnChasers, { n: 3 });
    await ticks(room, 3);
    expect(chasers(room.state)).toHaveLength(3);
  });

  it('clear removes all chasers only', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    a.send(DEBUG_MSG.spawnChasers, { n: 10 });
    await ticks(room, 3);
    expect(chasers(room.state)).toHaveLength(10);
    a.send(DEBUG_MSG.clearChasers, {});
    await ticks(room, 3);
    expect(chasers(room.state)).toHaveLength(0);
    expect(heroes(room.state)).toHaveLength(1);
  });

  it('viz data contains own path after a click', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const got: VizData[] = [];
    a.onMessage(DEBUG_MSG.vizData, (m: VizData) => got.push(m));
    a.send(DEBUG_MSG.viz, { on: true });
    await ticks(room, 1);
    const p = heroes(room.state)[0]!.position!;
    const start: Vec2 = { x: p.x, y: p.y };
    const input = a.input<MoveInputLike>();
    input.data.tx = start.x + 8;
    input.data.ty = start.y;
    input.data.clickSeq = 1;
    input.send();
    a.send(DEBUG_MSG.spawnChasers, { n: 3 });
    const t0 = Date.now();
    while (!got.some((m) => m.path.length > 0) && Date.now() - t0 < 4000) await ticks(room, 5);
    const withPath = got.find((m) => m.path.length > 0)!;
    expect(withPath).toBeDefined();
    expect(withPath.path.length).toBeGreaterThan(0);
    expect(withPath.flow.length).toBeLessThanOrEqual(400);
    expect(withPath.slots.length).toBeLessThanOrEqual(200);
    expect(withPath.movementMs).toBeGreaterThanOrEqual(0);
  });

  it('debug:stats reaches every client without viz when ARENA_DEBUG is set', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const got: { movementMs: number; stepMs: number }[] = [];
    a.onMessage(DEBUG_MSG.stats, (m: { movementMs: number; stepMs: number }) => got.push(m));
    const t0 = Date.now();
    while (got.length === 0 && Date.now() - t0 < 1500) await ticks(room, 2);
    expect(got.length).toBeGreaterThan(0);
    expect(Number.isFinite(got[0]!.movementMs) && got[0]!.movementMs >= 0).toBe(true);
    expect(Number.isFinite(got[0]!.stepMs) && got[0]!.stepMs >= got[0]!.movementMs).toBe(true);
  });

  it('no debug:stats without ARENA_DEBUG', async () => {
    delete process.env.ARENA_DEBUG;
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    let n = 0;
    a.onMessage(DEBUG_MSG.stats, () => n++);
    await ticks(room, 25);
    expect(n).toBe(0);
  });
});
