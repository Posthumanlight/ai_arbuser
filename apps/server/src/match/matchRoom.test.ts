import type { InputHandle, Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { MATCH_ROOM, MOVE_INPUT_MAX_BACKLOG, TICK_RATE, zeroMoveInput, type MoveInputLike, type QueuedIntent, type Simulation } from '@arena/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { MatchStateLike, NetEntityLike } from '../sync/buildNetSchemas';
import type { MatchRoom } from './MatchRoom';


let colyseus: ColyseusTestServer;

beforeAll(async () => {
  colyseus = await boot(createApp(), 2599);
});
afterEach(async () => {
  await colyseus.cleanup();
});
afterAll(async () => {
  await colyseus.shutdown();
});

const entitiesOf = (state: unknown): Map<string, NetEntityLike> => (state as MatchStateLike).entities as unknown as Map<string, NetEntityLike>;
/** Units only: the match singleton (team progress) has no position. */
const unitsOf = (state: unknown): number => [...entitiesOf(state).values()].filter((ne) => ne.position !== undefined).length;

function ownedBy(state: unknown, sessionId: string): NetEntityLike | undefined {
  for (const ne of entitiesOf(state).values()) if (ne.owner?.player === sessionId) return ne;
  return undefined;
}

/** Schema fields are prototype accessors: copy explicitly (object spread copies nothing). */
function posOf(ne: NetEntityLike | undefined): { x: number; y: number } {
  const p = ne!.position!;
  return { x: p.x, y: p.y };
}

async function ticks(room: MatchRoom, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await room.waitForNextSimulationTick();
}

/** The client's input handle, zeroed (the reflected input class has no defaults). */
function moveInput(c: ClientRoom): InputHandle<MoveInputLike> {
  const input = c.input<MoveInputLike>();
  zeroMoveInput(input.data);
  return input;
}

/** Right-click equivalent: new target + bumped clickSeq, one input. */
function click(input: InputHandle<MoveInputLike>, x: number, y: number): void {
  input.data.tx = x;
  input.data.ty = y;
  input.data.clickSeq = (input.data.clickSeq + 1) & 0xffff;
  input.send();
}

/** Records the intents fed to every sim step (one array per tick). */
function spyIntents(room: MatchRoom): QueuedIntent[][] {
  const sim = (room as unknown as { sim: Simulation }).sim;
  const log: QueuedIntent[][] = [];
  const step = sim.step.bind(sim);
  sim.step = (inbox) => {
    log.push([...inbox]);
    return step(inbox);
  };
  return log;
}

/** Joystick held for `n` ticks: one input per server tick, like the real client. */
async function holdStick(room: MatchRoom, input: InputHandle<MoveInputLike>, dx: number, dy: number, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    input.data.dx = dx;
    input.data.dy = dy;
    input.send();
    await ticks(room, 1);
  }
}

describe('MatchRoom', () => {
  it('each join spawns a unit owned by that session', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const b = await colyseus.connectTo(room);
    await ticks(room, 1);
    expect(ownedBy(room.state, a.sessionId)).toBeDefined();
    expect(ownedBy(room.state, b.sessionId)).toBeDefined();
    expect(unitsOf(room.state)).toBe(2);
  });

  it('click moves the unit', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const b = await colyseus.connectTo(room);
    await b.waitForInitialState();
    const before = posOf(ownedBy(room.state, a.sessionId));
    click(moveInput(a), before.x + 6, before.y);
    await ticks(room, 15);
    await b.waitForNextPatch();
    const seen = ownedBy(b.state, a.sessionId)!.position!;
    expect(seen.x).toBeGreaterThan(before.x + 2);
  });

  it('joystick input moves the unit', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    const before = posOf(ownedBy(room.state, a.sessionId));
    await holdStick(room, moveInput(a), 0, -1, 10);
    const after = posOf(ownedBy(room.state, a.sessionId));
    expect(after.y).toBeLessThan(before.y - 1);
    expect(Math.abs(after.x - before.x)).toBeLessThan(0.5);
  });

  it('releasing the stick stops the unit', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    const input = moveInput(a);
    await holdStick(room, input, -1, 0, 6);
    await holdStick(room, input, 0, 0, 3);
    const stopped = posOf(ownedBy(room.state, a.sessionId));
    await ticks(room, 5);
    const later = posOf(ownedBy(room.state, a.sessionId));
    expect(Math.hypot(later.x - stopped.x, later.y - stopped.y)).toBeLessThan(0.05);
  });

  it('a held stick stops on its own when packets stop (auto-release)', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    await holdStick(room, moveInput(a), 1, 0, 6);
    // No more packets (backgrounded tab / lost link): the unit must not run forever on the last vector.
    await ticks(room, 8);
    const p1 = posOf(ownedBy(room.state, a.sessionId));
    await ticks(room, 6);
    const p2 = posOf(ownedBy(room.state, a.sessionId));
    expect(Math.hypot(p2.x - p1.x, p2.y - p1.y)).toBeLessThan(0.05);
  });

  it('an input burst is collapsed: backlog stays bounded and the latest stick vector applies within 2 ticks', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    const input = moveInput(a);
    const channel = room.inputs.get(a.sessionId);
    await holdStick(room, input, 1, 0, 3);
    const log = spyIntents(room);
    // A jitter burst: 9 stale frames then the newest vector, all arriving before the next tick.
    for (let i = 0; i < 9; i++) {
      input.data.dx = 1;
      input.data.dy = 0;
      input.send();
    }
    input.data.dx = 0;
    input.data.dy = 1;
    input.send();
    const sizes: number[] = [];
    for (let i = 0; i < 2; i++) {
      await ticks(room, 1);
      sizes.push(channel.size);
    }
    const dirs = log.flat().map((q) => q.intent);
    expect(dirs).toContainEqual({ type: 'moveDir', dx: 0, dy: 1 });
    expect(Math.max(...sizes)).toBeLessThanOrEqual(MOVE_INPUT_MAX_BACKLOG);
    // Collapsed frames are still acked, so the client's reconciler sees every input as processed.
    await ticks(room, 2);
    await a.waitForNextPatch();
    expect(input.lastProcessed).toBe(input.sentCount);
  });

  it('a server stall (catch-up steps) does not falsely auto-release a held stick', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    const input = moveInput(a);
    await holdStick(room, input, 1, 0, 4);
    const log = spyIntents(room);
    // Block the event loop (server and client share this process) from the check phase, so the
    // next loop iteration runs the timer fire's catch-up steps before polling the socket: the
    // frame sent during the stall is decoded only after those steps.
    await new Promise<void>((resolve) =>
      setImmediate(() => {
        input.send();
        const end = performance.now() + 400;
        while (performance.now() < end) {
          // stall
        }
        resolve();
      }),
    );
    await holdStick(room, input, 1, 0, 4);
    expect(log.length).toBeGreaterThanOrEqual(5);
    expect(log.flat().map((q) => q.intent.type)).not.toContain('stop');
  });

  it('sanitize clamps dx = 5 to 1', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    const input = moveInput(a);
    input.data.dx = 5;
    input.data.tx = 1e6;
    input.send();
    await ticks(room, 2);
    const seen = room.inputs.get(a.sessionId).latest!;
    expect(seen.dx).toBe(1);
    expect(seen.tx).toBe(1000);
  });

  it('the server acks every consumed input (lastProcessed catches up with sentCount)', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    const input = moveInput(a);
    for (let i = 0; i < 4; i++) {
      input.data.dx = i % 2;
      input.send();
    }
    expect(input.sentCount).toBe(4);
    await ticks(room, 6);
    await a.waitForNextPatch();
    expect(input.lastProcessed).toBe(4);
    expect(input.pendingCount).toBe(0);
  });

  it('client leave removes its entity from both server state and the other client', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    const b = await colyseus.connectTo(room);
    await b.waitForInitialState();
    const aId = a.sessionId;
    await a.leave();
    await ticks(room, 2);
    await b.waitForNextPatch();
    expect(ownedBy(room.state, aId)).toBeUndefined();
    expect(ownedBy(b.state, aId)).toBeUndefined();
    expect(unitsOf(b.state)).toBe(1);
  });

  it('patches are driven by the sim tick: every patch advances the tick by exactly 1', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    // Recorded inside onStateChange: catch-up steps can deliver two patches back to back, which a
    // waitForNextPatch() loop would read as one.
    const ticks: number[] = [];
    a.onStateChange((s) => void ticks.push((s as unknown as MatchStateLike).tick));
    while (ticks.length < 40) await a.waitForNextPatch();
    const steps = ticks.slice(1).map((t, i) => t - ticks[i]!);
    expect(steps.every((d) => d === 1)).toBe(true);
  });

  it('the sim steps at TICK_RATE (the fixed timestep is not starved by an idle clock interval)', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    const t0 = performance.now();
    const tick0 = room.state.tick;
    await new Promise((r) => setTimeout(r, 1000));
    const rate = ((room.state.tick - tick0) * 1000) / (performance.now() - t0);
    expect(rate).toBeGreaterThan(TICK_RATE * 0.8);
    expect(rate).toBeLessThan(TICK_RATE * 1.2);
  });

  it('13th client join is rejected (4 teams × 3)', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, {});
    for (let i = 0; i < 12; i++) await colyseus.connectTo(room);
    await expect(colyseus.connectTo(room)).rejects.toThrow();
  });

  it('malformed input never kicks the client', async () => {
    const room = await colyseus.createRoom<MatchRoom>(MATCH_ROOM, { sandbox: true });
    const a = await colyseus.connectTo(room);
    await a.waitForInitialState();
    const input = moveInput(a);
    // Garbage on the input channel: a truncated/undecodable frame and a bare (no-change) frame.
    const conn = (a as unknown as { connection: { send(d: Uint8Array): void } }).connection;
    conn.send(new Uint8Array([19, 0xff, 0xff, 0xff, 0x02, 0x99]));
    conn.send(new Uint8Array([19]));
    // Non-finite values and a click to a non-finite target.
    input.data.dx = Number.NaN;
    input.data.dy = Number.POSITIVE_INFINITY;
    input.data.tx = Number.NaN;
    input.data.ty = Number.NEGATIVE_INFINITY;
    input.data.clickSeq = 1;
    input.send();
    await ticks(room, 3);
    expect(room.clients.length).toBe(1);
    const mid = posOf(ownedBy(room.state, a.sessionId));
    expect(Number.isFinite(mid.x) && Number.isFinite(mid.y)).toBe(true);
    // Still connected and still controllable.
    input.data.dx = 0;
    input.data.dy = 0;
    input.send();
    await ticks(room, 2);
    const before = posOf(ownedBy(room.state, a.sessionId));
    click(input, before.x, before.y + 5);
    await ticks(room, 15);
    const after = posOf(ownedBy(room.state, a.sessionId));
    expect(room.clients.length).toBe(1);
    expect(Number.isFinite(after.x) && Number.isFinite(after.y)).toBe(true);
    expect(after.y).toBeGreaterThan(before.y + 2);
  });
});
