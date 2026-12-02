import { ColyseusTestServer } from '@colyseus/testing';
import { LOBBY_MSG, MATCH_ROOM, SERVER_MSG, joinOptions } from '@arena/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { MatchStateLike, NetEntityLike } from '../sync/buildNetSchemas';
import type { MatchRoom } from './MatchRoom';

let colyseus: ColyseusTestServer;

// Own port: the other server test files listen on 2568/2598/2599/2600/2610 in parallel.
beforeAll(async () => {
  const server = createApp();
  await server.listen(2620);
  colyseus = new ColyseusTestServer(server);
});
afterEach(async () => {
  await colyseus.cleanup();
});
afterAll(async () => {
  await colyseus.shutdown();
});

const entities = (state: unknown): NetEntityLike[] => [...((state as MatchStateLike).entities as unknown as Map<string, NetEntityLike>).values()];
const heroOf = (state: unknown, sessionId: string) => entities(state).find((e) => e.owner?.player === sessionId);
const matchPhase = (state: unknown) => entities(state).find((e) => e.matchState !== undefined)?.matchState?.phase;

async function ticks(room: MatchRoom, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await room.waitForNextSimulationTick();
}
async function until(room: MatchRoom, done: () => boolean, maxTicks = 40): Promise<void> {
  for (let i = 0; i < maxTicks && !done(); i++) await ticks(room, 1);
}

describe('lobby over the network', () => {
  it('two players pick slots in team 1 and team 2; the host starts; each hero spawns in its own arena', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, {});
    const a = await colyseus.connectTo(room);
    const b = await colyseus.connectTo(room);
    const states: { slots: string[]; host: string; phase: string }[] = [];
    a.onMessage(SERVER_MSG.lobbyState, (m: { slots: string[]; host: string; phase: string }) => states.push(m));
    await ticks(room, 1);
    expect(heroOf(room.state, a.sessionId)).toBeUndefined();
    a.send(LOBBY_MSG.pick, { slot: 0 });
    b.send(LOBBY_MSG.pick, { slot: 3 });
    await until(room, () => states.some((s) => s.slots[0] === a.sessionId && s.slots[3] === b.sessionId));
    expect(states.at(-1)).toMatchObject({ host: a.sessionId, phase: 'waiting' });
    b.send(LOBBY_MSG.start, {}); // not the host: ignored
    await ticks(room, 3);
    expect(heroOf(room.state, a.sessionId)).toBeUndefined();
    a.send(LOBBY_MSG.start, {});
    await until(room, () => heroOf(room.state, a.sessionId) !== undefined && heroOf(room.state, b.sessionId) !== undefined);
    expect(heroOf(room.state, a.sessionId)!.zone!.zone).toBe('arena1');
    expect(heroOf(room.state, b.sessionId)!.zone!.zone).toBe('arena2');
    expect(matchPhase(room.state)).toBe('prep');
    // The lobby broadcast is a message: it can arrive after the state patch that spawned the heroes.
    await until(room, () => states.at(-1)?.phase === 'playing');
    expect(states.at(-1)!.phase).toBe('playing');
  });

  it('malformed lobby picks are dropped without disconnecting the sender', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, {});
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    const before = room.droppedMessages;
    a.send(LOBBY_MSG.pick, {});
    a.send(LOBBY_MSG.pick, { slot: 99 });
    a.send(LOBBY_MSG.pick, { slot: 1.5 });
    await until(room, () => room.droppedMessages - before >= 3);
    expect(room.droppedMessages - before).toBe(3);
    expect(room.clients.length).toBe(1);
  });

  it('a join after the start is refused, and a leaver keeps a hero in the match', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, {});
    const a = await colyseus.connectTo(room);
    const b = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(LOBBY_MSG.pick, { slot: 0 });
    b.send(LOBBY_MSG.pick, { slot: 1 });
    await ticks(room, 2);
    a.send(LOBBY_MSG.start, {});
    await until(room, () => heroOf(room.state, b.sessionId) !== undefined);
    await expect(colyseus.connectTo(room)).rejects.toThrow();
    const bId = b.sessionId;
    await b.leave();
    await ticks(room, 3);
    expect(heroOf(room.state, bId)).toBeDefined();
  });

  it('quick match never lands in a sandbox room, and a sandbox join never lands in a match lobby', async () => {
    const sandbox = await colyseus.sdk.joinOrCreate(MATCH_ROOM, { sandbox: true });
    const matchJoin = await colyseus.sdk.joinOrCreate(MATCH_ROOM, joinOptions(false));
    expect(matchJoin.roomId).not.toBe(sandbox.roomId);
    const sandbox2 = await colyseus.sdk.joinOrCreate(MATCH_ROOM, joinOptions(true));
    expect(sandbox2.roomId).toBe(sandbox.roomId);
    const matchJoin2 = await colyseus.sdk.joinOrCreate(MATCH_ROOM, joinOptions(false));
    expect(matchJoin2.roomId).toBe(matchJoin.roomId);
    for (const r of [sandbox, matchJoin, sandbox2, matchJoin2]) await r.leave();
  });

  it('a sandbox room is free play: a hero spawns on join, no lobby', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await until(room, () => heroOf(room.state, a.sessionId) !== undefined);
    expect(heroOf(room.state, a.sessionId)!.zone!.zone).toBe('arena');
    expect(matchPhase(room.state)).toBe('sandbox');
  });
});

describe('hero select over the network', () => {
  const defOf = (state: unknown, sessionId: string) => heroOf(state, sessionId)?.unitKind?.defId;

  it('the picked hero spawns; a player who picks none gets the default; duplicates are allowed', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, {});
    const a = await colyseus.connectTo(room);
    const b = await colyseus.connectTo(room);
    const c = await colyseus.connectTo(room);
    const states: { slots: string[]; heroes: string[]; host: string; phase: string }[] = [];
    a.onMessage(SERVER_MSG.lobbyState, (m: { slots: string[]; heroes: string[]; host: string; phase: string }) => states.push(m));
    await ticks(room, 1);
    a.send(LOBBY_MSG.pick, { slot: 0 });
    b.send(LOBBY_MSG.pick, { slot: 1 });
    c.send(LOBBY_MSG.pick, { slot: 2 });
    a.send(LOBBY_MSG.hero, { heroId: 'unit.innae' });
    c.send(LOBBY_MSG.hero, { heroId: 'unit.innae' });
    await until(room, () => states.at(-1)?.heroes[2] === 'unit.innae' && states.at(-1)?.slots[2] === c.sessionId);
    expect(states.at(-1)!.heroes.slice(0, 3)).toEqual(['unit.innae', 'unit.dummy', 'unit.innae']);
    a.send(LOBBY_MSG.start, {});
    await until(room, () => [a, b, c].every((x) => heroOf(room.state, x.sessionId) !== undefined));
    expect(defOf(room.state, a.sessionId)).toBe('unit.innae');
    expect(defOf(room.state, b.sessionId)).toBe('unit.dummy');
    expect(defOf(room.state, c.sessionId)).toBe('unit.innae');
  });

  it('a malformed or unknown lobby:hero is dropped without a disconnect and changes nothing', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, {});
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(LOBBY_MSG.pick, { slot: 0 });
    const before = room.droppedMessages;
    a.send(LOBBY_MSG.hero, {});
    a.send(LOBBY_MSG.hero, { heroId: 7 });
    a.send(LOBBY_MSG.hero, { heroId: 'unit.nope' });
    a.send(LOBBY_MSG.hero, { heroId: 'unit.chaser' });
    await until(room, () => room.droppedMessages - before >= 4);
    expect(room.droppedMessages - before).toBe(4);
    expect(room.clients.length).toBe(1);
    a.send(LOBBY_MSG.start, {});
    await until(room, () => heroOf(room.state, a.sessionId) !== undefined);
    expect(defOf(room.state, a.sessionId)).toBe('unit.dummy');
  });

  it('a hero change after the match has started is ignored', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, {});
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(LOBBY_MSG.pick, { slot: 0 });
    await ticks(room, 2);
    a.send(LOBBY_MSG.start, {});
    await until(room, () => heroOf(room.state, a.sessionId) !== undefined);
    const before = room.droppedMessages;
    a.send(LOBBY_MSG.hero, { heroId: 'unit.innae' });
    await ticks(room, 4);
    expect(defOf(room.state, a.sessionId)).toBe('unit.dummy');
    expect(room.clients.length).toBe(1);
    expect(room.droppedMessages).toBe(before);
  });

  it('the sandbox hero option spawns that hero; an invalid or missing one falls back to the default', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room, { sandbox: true, hero: 'unit.innae' });
    const b = await colyseus.connectTo(room, { sandbox: true, hero: 'unit.nope' });
    const c = await colyseus.connectTo(room, joinOptions(true));
    const d = await colyseus.connectTo(room, { sandbox: true, hero: 42 });
    await until(room, () => [a, b, c, d].every((x) => heroOf(room.state, x.sessionId) !== undefined));
    expect(defOf(room.state, a.sessionId)).toBe('unit.innae');
    expect(defOf(room.state, b.sessionId)).toBe('unit.dummy');
    expect(defOf(room.state, c.sessionId)).toBe('unit.dummy');
    expect(defOf(room.state, d.sessionId)).toBe('unit.dummy');
  });

  it('joinOptions carries the hero but never splits matchmaking', async () => {
    expect(joinOptions(true)).toEqual({ sandbox: true });
    expect(joinOptions(true, 'unit.innae')).toEqual({ sandbox: true, hero: 'unit.innae' });
    const first = await colyseus.sdk.joinOrCreate(MATCH_ROOM, joinOptions(true, 'unit.innae'));
    const second = await colyseus.sdk.joinOrCreate(MATCH_ROOM, joinOptions(true));
    expect(second.roomId).toBe(first.roomId);
    for (const r of [first, second]) await r.leave();
  });
});
