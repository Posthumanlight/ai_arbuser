import { Decoder, Encoder, Callbacks, schema, t } from '@colyseus/schema';
import { RoomClockImpl } from '@colyseus/sdk/RoomClock';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindMirror } from './bindMirror';
import { isUnitEntity, StateMirror } from './StateMirror';

const NAMES = ['position', 'facing', 'owner', 'unitKind'];

/** Test-local copy of the wire shape (the client never imports server code). */
function makeSchemas() {
  const Pos = schema({ x: t.float32(), y: t.float32() }, 'TPos');
  const Facing = schema({ angle: t.float32() }, 'TFacing');
  const Owner = schema({ player: t.string() }, 'TOwner');
  const Kind = schema({ kind: t.string(), defId: t.string() }, 'TKind');
  const Ent = schema(
    { position: t.ref(Pos).optional(), facing: t.ref(Facing).optional(), owner: t.ref(Owner).optional(), unitKind: t.ref(Kind).optional() },
    'TEnt',
  );
  const State = schema({ tick: t.uint32(), entities: t.map(Ent) }, 'TState');
  return { Pos, Facing, Owner, Kind, Ent, State };
}

/** A zero-latency clock reading `ms` (applied as soon as encoded); 0 = no clock sample yet. */
const at = (ms: number) => ({ serverNow: () => ms, lastServerTime: () => ms, smoothedRtt: () => 0 });

const put = (m: StateMirror, id: string, x: number, y: number, player: string) => {
  m.addEntity(id);
  m.setComponent(id, 'position', { x, y });
  m.setComponent(id, 'owner', { player });
};

describe('StateMirror', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('adds, updates and removes entities and copies component fields generically', () => {
    const m = new StateMirror();
    const added: string[] = [];
    const removed: string[] = [];
    m.onAdd = (id) => added.push(id);
    m.onRemove = (id) => removed.push(id);
    put(m, '1', 1, 2, 'a');
    put(m, '2', 3, 4, 'b');
    m.setComponent('1', 'unitKind', { kind: 'hero', defId: 'unit.dummy' });
    m.commit(1, at(1000));
    expect(added).toEqual(['1', '2']);
    expect(m.entities.get('1')!.components.unitKind).toEqual({ kind: 'hero', defId: 'unit.dummy' });

    m.removeEntity('1');
    m.setComponent('2', 'position', { x: 3.5, y: 4 });
    m.commit(2, at(1050));
    expect(removed).toEqual(['1']);
    expect(m.entities.has('1')).toBe(false);
    expect(m.entities.get('2')!.components.position).toEqual({ x: 3.5, y: 4 });
    expect(m.tick).toBe(2);
  });

  it('feeds positions into each entity interpolation buffer, keyed by server tick time', () => {
    const m = new StateMirror();
    put(m, '1', 0, 0, 'a');
    m.commit(1, at(1000));
    m.setComponent('1', 'position', { x: 2, y: 0 });
    m.commit(2, at(1050));
    const out = { x: 0, y: 0 };
    m.entities.get('1')!.interp.sample(75, out); // ticks 1 and 2 = 50 ms and 100 ms server time
    expect(out).toEqual({ x: 1, y: 0 });
  });

  it('patch timing does not distort motion: late and bunched patches interpolate by tick', () => {
    const m = new StateMirror();
    put(m, '1', 0, 0, 'a');
    m.commit(10, at(1000));
    m.setComponent('1', 'position', { x: 1, y: 0 });
    m.commit(11, at(1100)); // encoded 50 ms late
    m.setComponent('1', 'position', { x: 2, y: 0 });
    m.commit(12, at(1110)); // bunched
    const out = { x: 0, y: 0 };
    m.entities.get('1')!.interp.sample(11 * 50 + 25, out);
    expect(out.x).toBeCloseTo(1.5, 9);
  });

  it('renderTime maps the server clock (RoomClock) into tick time minus the delay', () => {
    const m = new StateMirror();
    m.commit(20, at(5000)); // server clock 5000 ms ↔ tick time 1000 ms
    expect(m.renderTime(5100, 100)).toBe(1000);
  });

  it('tick time follows the most punctual patches, not late ones', () => {
    const m = new StateMirror();
    m.commit(20, at(5000));
    m.commit(21, at(5200)); // 150 ms late — must not jump the clock
    expect(m.renderTime(5100, 100)).toBeCloseTo(1000, 0);
    m.commit(22, at(5080)); // more punctual than any so far — adopt immediately
    expect(m.renderTime(5100, 100)).toBe(1020);
  });

  it('back-to-back catch-up patches (same server time) interpolate by tick and do not jump the render clock', () => {
    const m = new StateMirror();
    put(m, '1', 0, 0, 'a');
    m.commit(10, at(1000));
    m.setComponent('1', 'position', { x: 1, y: 0 });
    m.commit(11, at(1050));
    // A server stall: three fixed steps run in one timer fire, all encoded at the same server time.
    for (const [tick, x] of [
      [12, 2],
      [13, 3],
      [14, 4],
    ] as const) {
      m.setComponent('1', 'position', { x, y: 0 });
      m.commit(tick, at(1200));
    }
    const renderAt = m.renderTime(1250, 100);
    expect(renderAt).toBeCloseTo(650, 0); // tick 13: the stall did not pull the render clock forward
    const out = { x: 0, y: 0 };
    m.entities.get('1')!.interp.sample(625, out);
    expect(out.x).toBeCloseTo(2.5, 9);
  });

  it('a patch without a server time (before the first clock sample) does not calibrate', () => {
    const m = new StateMirror();
    m.commit(5, at(0));
    expect(m.calibrated).toBe(false);
    m.commit(20, at(5000));
    expect(m.calibrated).toBe(true);
    expect(m.renderTime(5100, 100)).toBe(1000);
  });

  it('with network latency, render time stays at least one patch behind the newest snapshot', () => {
    // RTT 200 ms: a patch encoded at server time S is applied when the RoomClock reads S + 100 (serverNow
    // is RTT-corrected to the server's present). Rendering on renderNow() must keep the full buffer.
    const ONE_WAY = 100;
    const m = new StateMirror();
    put(m, '1', 0, 0, 'a');
    let worst = Infinity;
    let best = -Infinity;
    for (let tick = 1; tick <= 40; tick++) {
      const encoded = tick * 50 + 7; // server timer slack
      const applied = encoded + ONE_WAY;
      m.setComponent('1', 'position', { x: tick, y: 0 });
      m.commit(tick, { lastServerTime: () => encoded, serverNow: () => applied, smoothedRtt: () => 2 * ONE_WAY });
      const newest = tick * 50;
      if (tick < 10) continue; // calibrated
      for (const frame of [0, 16, 33]) {
        const behind = newest - m.renderTime(applied + frame, 100);
        worst = Math.min(worst, behind);
        best = Math.max(best, behind);
      }
    }
    expect(worst).toBeGreaterThanOrEqual(50); // never past the newest snapshot minus one patch
    expect(best).toBeLessThanOrEqual(110); // and no more than the configured delay (+ timer slack)
  });

  it('keeps the buffer from the first seconds of a session: the real RoomClock warming up at 200 ms RTT', () => {
    // The SDK clock's first sample has no RTT (no input acked yet), so serverNow() starts at the encode
    // time and only converges (EMA) once input acks bring RTT samples.
    let t = 1000; // local clock
    vi.stubGlobal('performance', { now: () => t });
    const clock = new RoomClockImpl();
    const m = new StateMirror();
    put(m, '1', 0, 0, 'a');
    const SKEW = 2000; // local − server clock
    let worst = Infinity;
    let best = -Infinity;
    for (let tick = 1; tick <= 200; tick++) {
      const encoded = tick * 50 + 7;
      const oneWay = 100 + (tick % 3) * 5; // a little jitter
      t = encoded + SKEW + oneWay;
      // Inputs start with the join; the first ack (RTT sample) rides the 3rd patch.
      clock.sample(encoded, tick < 3 ? -1 : 2 * oneWay);
      m.setComponent('1', 'position', { x: tick, y: 0 });
      m.commit(tick, clock);
      for (const frame of [0, 16, 33]) {
        t = encoded + SKEW + oneWay + frame;
        const behind = tick * 50 - m.renderTime(clock.renderNow(), 100);
        if (encoded < 2000) continue; // from the 2nd second on
        worst = Math.min(worst, behind);
        best = Math.max(best, behind);
      }
    }
    expect(worst).toBeGreaterThanOrEqual(50); // at least one patch behind the newest snapshot
    expect(best).toBeLessThanOrEqual(110); // and about the configured buffer, not more
  });

  it('ownEntity finds the entity owned by the session', () => {
    const m = new StateMirror();
    put(m, '1', 0, 0, 'a');
    put(m, '2', 0, 0, 'me');
    expect(m.ownEntity('me')?.id).toBe('2');
    expect(m.ownEntity('nobody')).toBeUndefined();
  });

  it('mirror reports add/update/remove via callbacks', () => {
    const s = makeSchemas();
    const server = new s.State();
    const client = new s.State();
    const encoder = new Encoder(server);
    const decoder = new Decoder(client);
    const mirror = new StateMirror();
    const added: string[] = [];
    const removed: string[] = [];
    mirror.onAdd = (id) => added.push(id);
    mirror.onRemove = (id) => removed.push(id);
    bindMirror(Callbacks.get(decoder), mirror, NAMES);
    const sync = (bytes: Uint8Array) => {
      decoder.decode(bytes);
      mirror.commit((client as unknown as { tick: number }).tick, null);
    };

    const ent = new s.Ent();
    ent.position = new s.Pos({ x: 1, y: 2 });
    ent.owner = new s.Owner({ player: 'me' });
    server.tick = 1;
    server.entities.set('7', ent);
    sync(encoder.encodeAll());
    encoder.discardChanges();
    expect(added).toEqual(['7']);
    expect(mirror.entities.get('7')!.components.position).toEqual({ x: 1, y: 2 });
    expect(mirror.ownEntity('me')?.id).toBe('7');

    ent.position!.x = 5;
    server.tick = 2;
    sync(encoder.encode());
    encoder.discardChanges();
    expect(mirror.entities.get('7')!.components.position).toEqual({ x: 5, y: 2 });
    expect(mirror.tick).toBe(2);

    server.entities.delete('7');
    server.tick = 3;
    sync(encoder.encode());
    expect(removed).toEqual(['7']);
    expect(mirror.entities.size).toBe(0);
  });
});

describe('StateMirror unit filter', () => {
  it('unitCount ignores projectiles and the match singleton (a unit has a unitKind)', () => {
    const m = new StateMirror();
    m.addEntity('0');
    m.setComponent('0', 'teamProgress', { xp: 0, level: 1, xpToNext: 160 });
    expect(m.unitCount()).toBe(0);
    expect(isUnitEntity(m.entities.get('0')!)).toBe(false);
    put(m, '1', 0, 0, 'p1');
    m.setComponent('1', 'unitKind', { kind: 'hero', defId: 'unit.dummy' });
    m.addEntity('2');
    m.setComponent('2', 'position', { x: 3, y: 0 });
    m.setComponent('2', 'projectileView', { radius: 0.3 });
    expect(m.unitCount()).toBe(1);
    expect(isUnitEntity(m.entities.get('1')!)).toBe(true);
    expect(isUnitEntity(m.entities.get('2')!)).toBe(false);
  });
});
