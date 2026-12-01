import { ColyseusTestServer } from '@colyseus/testing';
import { DEBUG_MSG, MATCH_ROOM, type HeroStatsData } from '@arena/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { MatchStateLike, NetEntityLike } from '../sync/buildNetSchemas';
import type { MatchRoom } from './MatchRoom';

let colyseus: ColyseusTestServer;

// Own port: debug.test.ts (2598) and matchRoom.test.ts (2568) run in parallel.
beforeAll(async () => {
  const server = createApp();
  await server.listen(2599);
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
const progress = (state: unknown) => entities(state).find((e) => e.teamProgress !== undefined)!.teamProgress!;

async function ticks(room: MatchRoom, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await room.waitForNextSimulationTick();
}

/** Collects `debug:heroStats` for one client. */
function heroStatsOf(client: { onMessage(type: string, cb: (m: HeroStatsData) => void): void }): HeroStatsData[] {
  const got: HeroStatsData[] = [];
  client.onMessage(DEBUG_MSG.heroStats, (m) => got.push(m));
  return got;
}

async function until(room: MatchRoom, done: () => boolean, maxTicks = 40): Promise<void> {
  for (let i = 0; i < maxTicks && !done(); i++) await ticks(room, 1);
}

describe('debug stat play', () => {
  it('stat debug messages ignored without ARENA_DEBUG', async () => {
    delete process.env.ARENA_DEBUG;
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(DEBUG_MSG.grantLevel, {});
    a.send(DEBUG_MSG.modifier, { preset: 'haste' });
    a.send(DEBUG_MSG.hurt, {});
    a.send(DEBUG_MSG.clearModifiers, {});
    await ticks(room, 5);
    const hero = heroOf(room.state, a.sessionId);
    expect(progress(room.state).level).toBe(1);
    expect(hero.unitStats!.moveSpeed).toBe(5);
    expect(hero.health!.hp).toBe(600);
  });

  it('modifier preset stacks and caps', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const got = heroStatsOf(a);
    await ticks(room, 1);
    for (let i = 0; i < 6; i++) a.send(DEBUG_MSG.modifier, { preset: 'haste' });
    await until(room, () => got.some((m) => m.modifiers.length > 0));
    await ticks(room, 12);
    expect(heroOf(room.state, a.sessionId).unitStats!.moveSpeed).toBe(9); // 5 × (1 + 5 × 0.2) = 10, clamped
    expect(got.at(-1)!.modifiers).toHaveLength(5);
  });

  it('unknown preset is ignored and the sender stays connected', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    const dropped = room.droppedMessages;
    a.send(DEBUG_MSG.modifier, { preset: 'warp' });
    a.send(DEBUG_MSG.modifier, {});
    await ticks(room, 3);
    expect(room.droppedMessages).toBe(dropped + 2);
    expect(heroOf(room.state, a.sessionId).unitStats!.moveSpeed).toBe(5);
    a.send(DEBUG_MSG.modifier, { preset: 'haste' });
    await ticks(room, 3);
    expect(heroOf(room.state, a.sessionId).unitStats!.moveSpeed).toBeCloseTo(6, 5);
  });

  it('clearModifiers twice is safe', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(DEBUG_MSG.modifier, { preset: 'slow' });
    await ticks(room, 3);
    expect(heroOf(room.state, a.sessionId).unitStats!.moveSpeed).toBeCloseTo(3.5, 5);
    a.send(DEBUG_MSG.clearModifiers, {});
    a.send(DEBUG_MSG.clearModifiers, {});
    await ticks(room, 3);
    expect(heroOf(room.state, a.sessionId).unitStats!.moveSpeed).toBe(5);
  });

  it('grantLevel raises team level by exactly one', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(DEBUG_MSG.grantLevel, {});
    await ticks(room, 3);
    expect(progress(room.state).level).toBe(2);
    expect(progress(room.state).xp).toBe(0);
    expect(heroOf(room.state, a.sessionId).unitStats!.maxHp).toBe(685);
  });

  it('hurt sets 30% and regen raises it', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    a.send(DEBUG_MSG.hurt, {});
    await ticks(room, 1);
    const hero = heroOf(room.state, a.sessionId);
    expect(hero.health!.hp).toBe(180);
    expect(hero.mana!.mp).toBe(90);
    await ticks(room, 10);
    expect(heroOf(room.state, a.sessionId).health!.hp).toBeGreaterThan(180);
  });

  it('heroStats goes only to the sender, and its breakdown matches computeStat', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const b = await colyseus.connectTo(room);
    const gotA = heroStatsOf(a);
    const gotB = heroStatsOf(b);
    await ticks(room, 1);
    a.send(DEBUG_MSG.modifier, { preset: 'haste' });
    a.send(DEBUG_MSG.modifier, { preset: 'haste' });
    a.send(DEBUG_MSG.modifier, { preset: 'surge' });
    await until(room, () => gotA.some((m) => m.modifiers.length === 3) && gotB.length > 0);
    const last = gotA.at(-1)!;
    expect(last.moveSpeed.base).toBeCloseTo(5);
    expect(last.moveSpeed.addSum).toBeCloseTo(0.4);
    expect(last.moveSpeed.mulProd).toBeCloseTo(1.2);
    expect(last.moveSpeed.final).toBeCloseTo(8.4, 4);
    expect(last.finals.moveSpeed).toBeCloseTo(8.4, 4);
    expect(last.level).toBe(1);
    expect(gotB.every((m) => m.modifiers.length === 0)).toBe(true);
  });
});
