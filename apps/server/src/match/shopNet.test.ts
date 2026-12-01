import { ColyseusTestServer } from '@colyseus/testing';
import { DEBUG_MSG, GAME_MSG, MATCH_ROOM, MAX_COMMANDS_PER_TICK, SERVER_MSG, type HeroStatsData } from '@arena/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { MatchStateLike, NetEntityLike } from '../sync/buildNetSchemas';
import type { MatchRoom } from './MatchRoom';

let colyseus: ColyseusTestServer;

// Own port: the other server test files listen on 2568/2598/2599/2600 in parallel.
beforeAll(async () => {
  const server = createApp();
  await server.listen(2610);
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
const heroOf = (state: unknown, sessionId: string): NetEntityLike => entities(state).find((e) => e.owner?.player === sessionId)!;

async function ticks(room: MatchRoom, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await room.waitForNextSimulationTick();
}
async function until(room: MatchRoom, done: () => boolean, maxTicks = 40): Promise<void> {
  for (let i = 0; i < maxTicks && !done(); i++) await ticks(room, 1);
}

describe('shop over the network', () => {
  it('a buy message updates the synced gold and inventory; a sell refunds 60%', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(DEBUG_MSG.gold, {});
    await until(room, () => heroOf(room.state, a.sessionId).wallet?.gold === 500);
    a.send(GAME_MSG.buy, { itemId: 'item.runed-warhammer' });
    await until(room, () => heroOf(room.state, a.sessionId).inventory?.s0 === 'item.runed-warhammer');
    expect(heroOf(room.state, a.sessionId).wallet!.gold).toBe(150);
    a.send(GAME_MSG.sell, { slot: 0 });
    await until(room, () => heroOf(room.state, a.sessionId).inventory?.s0 === '');
    expect(heroOf(room.state, a.sessionId).wallet!.gold).toBe(150 + Math.floor(350 * 0.6));
  });

  it('malformed or unknown buy/sell messages are dropped without disconnecting the sender', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    const before = room.droppedMessages;
    a.send(GAME_MSG.buy, {});
    a.send(GAME_MSG.buy, { itemId: 5 });
    a.send(GAME_MSG.buy, { itemId: 'x'.repeat(1024) });
    a.send(GAME_MSG.buy, { itemId: 'item.nope' });
    a.send(GAME_MSG.sell, { slot: 9 });
    a.send(GAME_MSG.sell, { slot: 1.5 });
    a.send(GAME_MSG.sell, 'zero');
    await until(room, () => room.droppedMessages - before >= 7);
    expect(room.droppedMessages - before).toBe(7);
    expect(room.clients.length).toBe(1);
    a.send(DEBUG_MSG.gold, {});
    await until(room, () => heroOf(room.state, a.sessionId).wallet?.gold === 500);
    expect(heroOf(room.state, a.sessionId).wallet!.gold).toBe(500);
  });

  it('a refused buy is reported to the buyer only (shop:rejected { reason })', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const b = await colyseus.connectTo(room);
    const gotA: unknown[] = [];
    const gotB: unknown[] = [];
    a.onMessage(SERVER_MSG.shopRejected, (m: unknown) => gotA.push(m));
    b.onMessage(SERVER_MSG.shopRejected, (m: unknown) => gotB.push(m));
    await ticks(room, 1);
    a.send(GAME_MSG.buy, { itemId: 'item.cinder-codex' });
    await until(room, () => gotA.length > 0);
    await ticks(room, 2);
    expect(gotA).toEqual([{ reason: 'gold' }]);
    expect(gotB).toEqual([]);
  });

  it('a burst of commands is capped per client per tick, with at most one rejection reply per tick', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const got: unknown[] = [];
    a.onMessage(SERVER_MSG.shopRejected, (m: unknown) => got.push(m));
    await ticks(room, 1);
    const before = room.droppedMessages;
    for (let i = 0; i < 20; i++) a.send(GAME_MSG.buy, { itemId: 'item.cinder-codex' });
    await until(room, () => got.length > 0);
    await ticks(room, 3);
    expect(room.droppedMessages - before).toBeGreaterThanOrEqual(20 - MAX_COMMANDS_PER_TICK * got.length);
    expect(room.droppedMessages - before).toBeGreaterThan(0);
    expect(got.length).toBeLessThanOrEqual(4);
    expect(room.clients.length).toBe(1);
  });

  it('debug gold is ignored without ARENA_DEBUG', async () => {
    delete process.env.ARENA_DEBUG;
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(DEBUG_MSG.gold, {});
    await ticks(room, 5);
    expect(heroOf(room.state, a.sessionId).wallet!.gold).toBe(0);
  });

  it('debug heroStats lists statuses and the last traced hits', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const got: HeroStatsData[] = [];
    a.onMessage(DEBUG_MSG.heroStats, (m: HeroStatsData) => got.push(m));
    await ticks(room, 1);
    for (let i = 0; i < 3; i++) a.send(DEBUG_MSG.gold, {});
    await until(room, () => heroOf(room.state, a.sessionId).wallet?.gold === 1500);
    a.send(GAME_MSG.buy, { itemId: 'item.cinder-codex' });
    a.send(DEBUG_MSG.spawnPosts, {});
    await until(room, () => heroOf(room.state, a.sessionId).inventory?.s0 === 'item.cinder-codex');
    const pos = heroOf(room.state, a.sessionId).position!;
    a.send(GAME_MSG.cast, { slot: 'Q', x: pos.x + 8, y: pos.y });
    await until(room, () => got.some((m) => m.traces.some((t) => t.includes('status:status.cinder-burn'))), 80);
    const last = got[got.length - 1]!;
    expect(last.statuses.map((s) => s.statusId)).toContain('item.cinder-codex');
    expect(last.traces.some((t) => t.startsWith('ability:ability.arc-bolt'))).toBe(true);
    expect(last.traces.length).toBeLessThanOrEqual(5);
  });
});
