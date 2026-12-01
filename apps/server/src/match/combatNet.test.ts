import { ColyseusTestServer } from '@colyseus/testing';
import {
  AttackState,
  CHASER_UNIT,
  GAME_MSG,
  MATCH_ROOM,
  createEffectContext,
  zeroMoveInput,
  type EntityId,
  type MoveInputLike,
  type Simulation,
} from '@arena/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { MatchStateLike, NetEntityLike } from '../sync/buildNetSchemas';
import type { MatchRoom } from './MatchRoom';

let colyseus: ColyseusTestServer;

// Own port: the other server test files listen on 2568/2598/2599 in parallel.
beforeAll(async () => {
  const server = createApp();
  await server.listen(2600);
  colyseus = new ColyseusTestServer(server);
});
afterEach(async () => {
  await colyseus.cleanup();
});
afterAll(async () => {
  await colyseus.shutdown();
});

const entities = (state: unknown): Map<string, NetEntityLike> => (state as MatchStateLike).entities as unknown as Map<string, NetEntityLike>;
const heroOf = (state: unknown, sessionId: string): [string, NetEntityLike] => [...entities(state)].find(([, e]) => e.owner?.player === sessionId)!;
const simOf = (room: MatchRoom): Simulation => (room as unknown as { sim: Simulation }).sim;

async function ticks(room: MatchRoom, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await room.waitForNextSimulationTick();
}

describe('combat over the network', () => {
  it('an attack command over the input channel focuses the target', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    const sim = simOf(room);
    const [heroId] = heroOf(room.state, a.sessionId);
    const hero = Number(heroId) as EntityId;
    const chaser = sim.spawnUnit(CHASER_UNIT.id, { at: { x: 0, y: 0 }, zone: 'arena', team: 'enemies' });
    const input = a.input<MoveInputLike>();
    zeroMoveInput(input.data);
    input.data.cmd = 2;
    input.data.target = chaser;
    input.data.clickSeq = 1;
    input.send();
    let focused = false;
    for (let i = 0; i < 20 && !focused; i++) {
      await ticks(room, 1);
      focused = sim.world.get(hero, AttackState)?.target === chaser;
    }
    expect(focused).toBe(true);
  });

  it('a cast message fires Arc Bolt (cooldown synced, no resource)', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    const [, before] = heroOf(room.state, a.sessionId);
    const pos = before.position!;
    a.send(GAME_MSG.cast, { slot: 'Q', x: pos.x + 5, y: pos.y });
    await ticks(room, 3);
    const [, hero] = heroOf(room.state, a.sessionId);
    expect(hero.abilityCooldowns!.qReadyAt).toBeGreaterThan(0);
    expect(hero.heroResource).toBeUndefined();
  });

  it('a malformed cast is dropped without disconnecting the sender', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    const dropped = room.droppedMessages;
    for (const bad of [{ slot: 'Z', x: 0, y: 0 }, { slot: 'Q', x: 'a', y: 0 }, { slot: 'Q', x: 1e9, y: 0 }, null]) a.send(GAME_MSG.cast, bad);
    await ticks(room, 3);
    expect(room.droppedMessages).toBe(dropped + 4);
    const [, hero] = heroOf(room.state, a.sessionId);
    expect(hero.abilityCooldowns!.qReadyAt).toBe(0);
    a.send(GAME_MSG.cast, { slot: 'Q', x: 0, y: 0 });
    await ticks(room, 3);
    expect(heroOf(room.state, a.sessionId)[1].abilityCooldowns!.qReadyAt).toBeGreaterThan(0);
  });

  it('dead.respawnAt is synced when the hero dies', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await ticks(room, 1);
    const sim = simOf(room);
    const hero = Number(heroOf(room.state, a.sessionId)[0]) as EntityId;
    const killer = sim.spawnUnit(CHASER_UNIT.id, { at: { x: 0, y: 0 }, zone: 'arena', team: 'enemies' });
    sim.services.effects.enqueue(
      { type: 'damage', damageType: 'true', amount: { base: 1e6 } },
      createEffectContext(sim.world, sim.stats, killer, { kind: 'attack', id: 'test' }, 1, { target: hero }),
    );
    await ticks(room, 2);
    expect(heroOf(room.state, a.sessionId)[1].dead?.respawnAt ?? 0).toBeGreaterThan(sim.tick);
  });
});
