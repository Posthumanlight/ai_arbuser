import {
  ARENA_MAP,
  DUMMY_UNIT,
  MOVE_INPUT_MAX_BACKLOG,
  NavGrid,
  Position,
  UNIT_DEFS,
  UnitStats,
  Dead,
  Motion,
  CHASER_UNIT,
  CcFlags,
  DashView,
  INNAE_UNIT,
  OrderView,
  STATUS_DEFS,
  type AbilitySlot,
  type StatusDef,
  type UnitDef,
  createEffectContext,
  type EntityId,
  buildRegistry,
  createSimulation,
  readMoveFrame,
  type Intent,
  type MoveInputLike,
  type PlayerId,
  type QueuedIntent,
  type Vec2,
} from '@arena/shared';
import type { InputHandle } from '@colyseus/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClientEnv } from './clientEnv';
import { Prediction } from './Prediction';
import { StateMirror } from './StateMirror';

const ONE_WAY_MS = 75; // 150 ms round trip
const FRAME_MS = 1000 / 60;
const TICK_MS = 50;
const SERVER_PHASE_MS = 13; // server ticks are not aligned with client frames
const ME = 'me' as PlayerId;

/** In-memory stand-in for the SDK's reliable input handle (`room.input()`): numbering, replay ring, acks. */
class FakeInput implements InputHandle<MoveInputLike> {
  readonly data = {} as MoveInputLike; // reflected instance: fields start undefined
  readonly mode = 'reliable' as const;
  readonly tickRate = 20;
  readonly stepSeconds = 0.05;
  readonly stepMs = 50;
  readonly subSteps = 1;
  readonly replayBufferSize = 64;
  epoch = 0;
  lastProcessed = 0;
  sentCount = 0;
  private readonly ring = new Map<number, MoveInputLike>();
  private readonly listeners = new Set<(seq: number) => void>();

  constructor(private readonly transmit: (frame: MoveInputLike) => void) {}

  get pendingCount(): number {
    return this.sentCount - this.lastProcessed;
  }
  send(): number {
    const seq = ++this.sentCount;
    const frame = { ...this.data };
    this.ring.set(seq, frame);
    this.transmit(frame);
    for (const l of this.listeners) l(seq);
    return seq;
  }
  onSend(listener: (seq: number) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  reset(): void {
    this.epoch++;
  }
  at(seq: number): MoveInputLike | undefined {
    return seq > this.lastProcessed && seq <= this.sentCount ? this.ring.get(seq) : undefined;
  }
  reckonTimeAt(): number {
    return 0;
  }
  ack(seq: number): void {
    this.lastProcessed = Math.max(this.lastProcessed, seq);
    for (const k of this.ring.keys()) if (k <= this.lastProcessed) this.ring.delete(k);
  }
}

/** Same steps as the `pos16` wire encoding (±64 in 16 bits). */
const quantize = (v: number): number => (Math.round(((v + 64) / 128) * 65535) / 65535) * 128 - 64;

const toIntent = (frame: MoveInputLike, track: { stickHeld: boolean; lastClickSeq: number }): Intent | null => {
  switch (readMoveFrame(frame, track)) {
    case 'moveDir':
      return { type: 'moveDir', dx: frame.dx, dy: frame.dy };
    case 'moveTo':
      return { type: 'moveTo', x: frame.tx, y: frame.ty };
    // As the server's InputAdapter maps them.
    case 'attackMove':
      return { type: 'attackMove', x: frame.tx, y: frame.ty };
    case 'attackUnit':
      return { type: 'attack', target: frame.target as EntityId };
    case 'stop':
      return { type: 'stop' };
    default:
      return null;
  }
};

/**
 * Client Prediction against the real shared simulation acting as the server, over a simulated link:
 * 75 ms each way, one input frame consumed per 50 ms server tick (backlog collapsed like MatchRoom),
 * every patch carrying the ack. Time advances in 1 ms steps; the client renders at 60 fps.
 */
function harness(o: { stats?: boolean; units?: readonly UnitDef[]; statuses?: readonly StatusDef[]; hero?: UnitDef } = {}) {
  const withStats = o.stats ?? true;
  const sim = createSimulation({
    seed: 1,
    data: buildRegistry({ units: [...UNIT_DEFS, ...(o.units ?? [])], map: ARENA_MAP, ...(o.statuses ? { statuses: [...STATUS_DEFS, ...o.statuses] } : {}) }),
  });
  const spawn = ARENA_MAP.zones.find((z) => z.id === 'arena')!.spawnPoints[0]!; // (4, 0): open ground toward the centre
  const heroDef = o.hero ?? DUMMY_UNIT;
  const unit = sim.spawnUnit(heroDef.id, { at: spawn, zone: 'arena', team: 'team1', owner: ME });
  const pos = () => sim.world.getOrThrow(unit, Position);
  const id = String(unit);

  let now = 0;
  const toServer: { at: number; frame: MoveInputLike }[] = [];
  type DashWire = { toX: number; toY: number; speed: number; startTick: number };
  type CcWire = { targetable: boolean; phasing: boolean };
  const toClient: { dropped: number | null; at: number; ack: number; tick: number; x: number; y: number; moveSpeed: number; dead: number | null; dash: DashWire | null; cc: CcWire | null; others: [string, number, number, CcWire | null][] }[] = [];
  /** Message commands (casts) that reached the server; they join the next tick's inbox after the movement frame, like MatchRoom. */
  const commands: Intent[] = [];
  /** Other units mirrored like the real client does (latest server positions). */
  const others = new Map<string, EntityId>();
  const speed = () => sim.world.getOrThrow(unit, UnitStats).moveSpeed;
  const queue: MoveInputLike[] = [];
  let consumed = 0;
  let collapses = 0;
  const track = { stickHeld: false, lastClickSeq: 0 };
  const input = new FakeInput((frame) => toServer.push({ at: now + ONE_WAY_MS, frame }));

  const mirror = new StateMirror();
  mirror.addEntity(id);
  mirror.setComponent(id, 'position', { x: quantize(pos().x), y: quantize(pos().y) });
  mirror.setComponent(id, 'facing', { angle: 0 });
  mirror.setComponent(id, 'collider', { radius: heroDef.radius });
  mirror.setComponent(id, 'zone', { zone: 'arena' });
  mirror.setComponent(id, 'owner', { player: ME });
  mirror.setComponent(id, 'unitKind', { kind: 'hero', defId: heroDef.id });
  if (withStats) mirror.setComponent(id, 'unitStats', { maxHp: 600, moveSpeed: speed(), attackRange: 1.5 });
  mirror.commit(sim.tick, null);

  const room = { sessionId: ME as string, clock: { serverNow: () => now }, input: () => input };
  const prediction = new Prediction(room, mirror, createClientEnv(mirror, ARENA_MAP), new NavGrid(ARENA_MAP));

  const serverTick = () => {
    if (queue.length > MOVE_INPUT_MAX_BACKLOG) {
      collapses++;
      consumed += queue.splice(0, queue.length - 1).length;
    }
    const frame = queue.shift();
    const inbox: QueuedIntent[] = [];
    if (frame) {
      consumed++;
      const intent = toIntent(frame, track);
      if (intent) inbox.push({ player: ME, seq: consumed, intent });
    }
    for (const c of commands.splice(0)) inbox.push({ player: ME, seq: consumed, intent: c });
    sim.step(inbox);
    const snap: [string, number, number, { targetable: boolean; phasing: boolean } | null][] = [];
    for (const [oid, oe] of others) {
      const op = sim.world.get(oe, Position);
      const cc = sim.world.get(oe, CcFlags);
      if (op) snap.push([oid, op.x, op.y, cc ? { targetable: cc.targetable, phasing: cc.phasing } : null]);
    }
    const dv = sim.world.get(unit, DashView);
    const dash = dv ? { toX: Math.fround(dv.toX), toY: Math.fround(dv.toY), speed: Math.fround(dv.speed), startTick: dv.startTick } : null;
    const ownCc = sim.world.get(unit, CcFlags);
    const cc = ownCc ? { targetable: ownCc.targetable, phasing: ownCc.phasing } : null;
    toClient.push({ dropped: sim.world.get(unit, OrderView)?.droppedAt ?? null, at: now + ONE_WAY_MS, ack: consumed, tick: sim.tick, x: pos().x, y: pos().y, moveSpeed: speed(), dead: sim.world.get(unit, Dead)?.respawnAt ?? null, dash, cc, others: snap });
  };

  let withheld = false; // patches queue up while true and arrive as one burst after
  let nextFrame = FRAME_MS;
  let framesRun = 0;
  const pendingCasts: (() => void)[] = [];
  const advance = (): void => {
    now += 1;
    for (const d of pendingCasts.splice(0)) d();
    while (toServer.length > 0 && toServer[0]!.at <= now) queue.push(toServer.shift()!.frame);
    while (!withheld && toClient.length > 0 && toClient[0]!.at <= now) {
      const p = toClient.shift()!;
      mirror.setComponent(id, 'position', { x: quantize(p.x), y: quantize(p.y) });
      if (withStats) mirror.setComponent(id, 'unitStats', { moveSpeed: Math.fround(p.moveSpeed) });
      if (p.dead !== null) mirror.setComponent(id, 'dead', { respawnAt: p.dead });
      else mirror.clearComponent(id, 'dead');
      if (p.dropped !== null) mirror.setComponent(id, 'orderView', { droppedAt: p.dropped });
      if (p.dash) mirror.setComponent(id, 'dashView', p.dash);
      else mirror.clearComponent(id, 'dashView');
      if (p.cc) mirror.setComponent(id, 'ccFlags', p.cc); // the own hero's flags too (a dashing hero phases), as the real sync
      for (const [oid, ox, oy, cc] of p.others) {
        mirror.setComponent(oid, 'position', { x: quantize(ox), y: quantize(oy) });
        if (cc) mirror.setComponent(oid, 'ccFlags', cc);
      }
      mirror.commit(p.tick, { serverNow: () => now, lastServerTime: () => now - ONE_WAY_MS, smoothedRtt: () => 2 * ONE_WAY_MS });
      input.ack(p.ack);
    }
    if (now % TICK_MS === SERVER_PHASE_MS) serverTick();
    if (now >= nextFrame) {
      nextFrame += FRAME_MS;
      framesRun++;
      prediction.frame(now);
    }
  };
  /** Runs for `ms`, calling `onFrame` after every rendered frame. */
  const run = (ms: number, onFrame?: () => void): void => {
    const end = now + ms;
    while (now < end) {
      const before = framesRun;
      advance();
      if (framesRun !== before) onFrame?.();
    }
  };
  /** Runs until exactly `n` more frames have been rendered. */
  const frames = (n: number): void => {
    const target = framesRun + n;
    while (framesRun < target) advance();
  };
  const pose = (): Vec2 => {
    const p = prediction.ownPose();
    if (!p) throw new Error('no predicted pose');
    return { x: p.x, y: p.y };
  };
  const server = (): Vec2 => ({ x: pos().x, y: pos().y });
  /** A chaser (or `defId`) in the sim, mirrored as an enemy unit. */
  const spawnEnemy = (x: number, y: number, defId: string = CHASER_UNIT.id): EntityId => {
    const e = sim.spawnUnit(defId, { at: { x, y }, zone: 'arena', team: 'enemies' });
    const oid = String(e);
    others.set(oid, e);
    mirror.addEntity(oid);
    const op = sim.world.getOrThrow(e, Position);
    mirror.setComponent(oid, 'position', { x: quantize(op.x), y: quantize(op.y) });
    mirror.setComponent(oid, 'collider', { radius: CHASER_UNIT.radius });
    mirror.setComponent(oid, 'zone', { zone: 'arena' });
    mirror.setComponent(oid, 'team', { team: 'enemies' });
    mirror.setComponent(oid, 'unitKind', { kind: 'creep', defId });
    return e;
  };
  /** Kills the own hero on the server (lethal true damage from `killer`). */
  const kill = (killer: EntityId): void =>
    sim.services.effects.enqueue(
      { type: 'damage', damageType: 'true', amount: { base: 1e6 } },
      createEffectContext(sim.world, sim.stats, killer, { kind: 'attack', id: 'test' }, 1, { target: unit }),
    );
  /** A cast message from this client, arriving at the server ONE_WAY_MS from now (CastSender is a plain message). */
  const castOnServer = (slot: AbilitySlot, x: number, y: number): void => {
    const at = now + ONE_WAY_MS;
    const deliver = (): void => {
      if (now < at) return void pendingCasts.push(deliver);
      commands.push({ type: 'cast', slot, x, y });
    };
    pendingCasts.push(deliver);
  };
  return { sim, unit, withhold: (v: boolean) => (withheld = v), spawnEnemy, kill, prediction, input, run, frames, pose, server, castOnServer, now: () => now, collapses: () => collapses, nudgeServer: (dx: number, dy: number) => ((pos().x += dx), (pos().y += dy)) };
}

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

describe('Prediction (own hero, SimReconciler)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('predicted own unit moves on the first frame after input with 150 ms simulated latency', () => {
    const h = harness();
    h.run(500); // joined, idle frames flowing and acked
    const before = h.pose();
    const serverBefore = h.server();
    expect(dist(before, serverBefore)).toBeLessThan(0.01);

    h.prediction.sender.setStick(-1, 0);
    h.frames(1);

    expect(h.pose().x).toBeLessThan(before.x - 0.02); // visibly moving toward −x already
    expect(h.server()).toEqual(serverBefore); // the server has not even received the input yet
    expect(h.input.lastProcessed).toBeLessThan(h.input.sentCount);
  });

  it('converges with server within 0.1 after stop', () => {
    const h = harness();
    h.run(500);
    const start = h.pose();
    h.prediction.sender.setStick(-1, 0);
    let maxLead = 0;
    h.run(1000, () => (maxLead = Math.max(maxLead, h.server().x - h.pose().x)));
    expect(start.x - h.pose().x).toBeGreaterThan(4); // ~5 units/s
    expect(maxLead).toBeGreaterThan(0.4); // the prediction runs ahead of the server by about the round trip

    h.prediction.sender.setStick(0, 0);
    h.run(1000);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.1);
  });

  it('correction blends without pop', () => {
    const h = harness();
    h.run(500);
    h.prediction.sender.setStick(-1, 0);
    h.run(500);
    // Review Focus 4: the server sees something the client did not (e.g. a blocking unit) and ends up 0.8 away.
    h.nudgeServer(0, 0.8);
    let prev = h.pose();
    let maxStep = 0;
    let maxY = 0;
    h.run(1000, () => {
      const p = h.pose();
      maxStep = Math.max(maxStep, dist(p, prev));
      maxY = Math.max(maxY, p.y);
      prev = p;
    });
    expect(maxY).toBeGreaterThan(0.75); // the correction was applied...
    expect(maxStep).toBeLessThanOrEqual(0.5); // ...but blended in, no pop
    h.prediction.sender.setStick(0, 0);
    h.run(1000);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.1);
  });

  it('a right-click move is predicted (no round-trip wait) and converges with the server', () => {
    const h = harness();
    h.run(500);
    const before = h.pose();
    h.prediction.sender.click(-3, 2);
    h.frames(1);
    expect(dist(h.pose(), before)).toBeGreaterThan(0.02);
    h.run(2500);
    expect(dist(h.pose(), { x: -3, y: 2 })).toBeLessThan(0.1);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.1);
  });

  it('releasing the stick stops the predicted unit at once, and it stays with the server', () => {
    const h = harness();
    h.run(500);
    h.prediction.sender.setStick(-1, 0);
    h.run(600);
    h.prediction.sender.setStick(0, 0);
    h.frames(4); // the release is sent and stepped; rendering catches up with the last step
    const stopped = h.pose();
    h.run(1000);
    expect(dist(h.pose(), stopped)).toBeLessThan(0.1);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.1);
  });

  it('click spam (~8/s while moving) still sends one frame per step: 20/s, no server-side collapse', () => {
    const warn = vi.spyOn(console, 'warn');
    const h = harness();
    h.run(500);
    const sent0 = h.input.sentCount;
    const collapses0 = h.collapses();
    for (let k = 0; k < 24; k++) {
      h.prediction.sender.click(k % 2 === 0 ? -3 : 3, 1); // ping-pong targets: always moving
      h.run(125);
    }
    const sends = h.input.sentCount - sent0; // over 3 simulated seconds
    expect(sends).toBeGreaterThanOrEqual(59);
    expect(sends).toBeLessThanOrEqual(61);
    expect(h.collapses() - collapses0).toBe(0);
    h.run(3000);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.1);
    expect(warn).not.toHaveBeenCalled(); // e.g. the SDK's read-before-pump frame-order check
  });
});

describe('Prediction reads the synced moveSpeed', () => {
  it('prediction moves at the synced speed', () => {
    const h = harness();
    h.sim.stats.addModifier(h.unit, { stat: 'moveSpeed', op: 'pctMul', value: 0.44, source: 'test' });
    h.run(500); // the server recomputes (7.2) and the patches carry it
    const start = h.pose();
    h.prediction.sender.setStick(-1, 0);
    h.frames(3); // one predicted step, long before any server correction (150 ms round trip)
    expect(start.x - h.pose().x).toBeCloseTo(7.2 * 0.05, 3); // 0.36, not 5 × 0.05
    h.run(1000);
    h.prediction.sender.setStick(0, 0);
    h.run(1000);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.1);
  });

  it('speed change mid-move converges without snap', () => {
    const h = harness();
    h.run(500);
    h.prediction.sender.setStick(-1, 0);
    h.run(300);
    h.sim.stats.addModifier(h.unit, { stat: 'moveSpeed', op: 'pctMul', value: 0.44, source: 'test' });
    let prev = h.pose();
    let maxStep = 0;
    h.run(1000, () => {
      const p = h.pose();
      maxStep = Math.max(maxStep, dist(p, prev));
      prev = p;
    });
    expect(maxStep).toBeLessThan(0.5); // 7.2 u/s is 0.12 per frame; a correction blends in
    h.prediction.sender.setStick(0, 0);
    h.run(1000);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
  });

  it('no unitStats → no local movement', () => {
    const h = harness({ stats: false });
    h.run(500);
    const start = h.pose();
    h.prediction.sender.setStick(-1, 0);
    h.frames(3);
    expect(dist(h.pose(), start)).toBeLessThan(1e-9);
  });
});

describe('Prediction with combat (M4)', () => {
  it('attackUnit converges with the server', () => {
    const h = harness();
    const enemy = h.spawnEnemy(9, 0);
    h.run(300);
    h.prediction.sender.attackUnit(enemy);
    h.run(2500);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.15);
  });

  it('respawn snaps without a long blend', () => {
    const h = harness();
    const killer = h.spawnEnemy(-15, 0);
    h.run(300);
    h.prediction.sender.click(0, 3); // off the spawn points, so the respawn visibly moves it
    h.run(1500);
    h.kill(killer);
    const deathPos = h.server();
    h.run(5600); // 5 s respawn + the round trip
    expect(dist(h.server(), deathPos)).toBeGreaterThan(0); // moved to a spawn spot
    h.frames(3);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
  });
});

describe('Prediction review fixes (M4 final)', () => {
  it('a hero killed mid-walk does not resume the old walk after respawn', () => {
    const h = harness();
    const killer = h.spawnEnemy(-15, 0);
    h.run(300);
    h.prediction.sender.click(-14, 0); // a long walk
    h.run(400);
    h.kill(killer);
    h.run(5800); // dead 5 s, respawned, round trip settled
    const settled = h.server();
    h.run(600);
    expect(dist(h.server(), settled)).toBeLessThan(1e-9); // the server hero is idle after respawn
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
  });

  it('attack-move engagement is predicted (holds while the server fights)', () => {
    const h = harness();
    h.spawnEnemy(9, 0);
    h.run(300);
    h.prediction.sender.attackMove(16, 0);
    h.run(2500);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.15);
  });
});

describe('Prediction with status flags (M7)', () => {
  /** A creep-sized enemy that neither moves nor attacks. */
  const POST: UnitDef = { ...CHASER_UNIT, id: 'unit.test-post', brain: undefined, attack: undefined };
  const HIDDEN: StatusDef = { id: 'status.test-untargetable', name: 'Hidden', duration: 10, stacking: 'refresh', tags: ['untargetable'] };

  it('a chase on a target that turns untargetable ends on the server and in the prediction alike', () => {
    const h = harness({ units: [POST], statuses: [HIDDEN] });
    const enemy = h.spawnEnemy(14, 0, POST.id);
    const enemyAt = { x: 14, y: 0 };
    h.run(300);
    h.prediction.sender.attackUnit(enemy);
    h.run(400); // chasing
    h.sim.services.statuses.apply(enemy, HIDDEN.id, createEffectContext(h.sim.world, h.sim.stats, enemy, { kind: 'ability', id: 'test' }, 1, { target: enemy }), h.sim.tick);
    h.run(1500);
    const stopped = h.server();
    expect(dist(stopped, enemyAt)).toBeGreaterThan(4); // the chase ended well short of the target
    h.run(500);
    expect(dist(h.server(), stopped)).toBeLessThan(1e-9);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
  });
});

describe('Prediction follows a synced dash (M7 DashView)', () => {
  /** Runs `ms`, recording the rendered pose and the server's true position each frame. */
  const trace = (h: ReturnType<typeof harness>, ms: number) => {
    const out: { t: number; pose: Vec2; server: Vec2 }[] = [];
    h.run(ms, () => out.push({ t: h.now(), pose: h.pose(), server: h.server() }));
    return out;
  };

  it('the predicted dash runs ahead of the server (no wait for the patches), then converges (≤ 0.05)', () => {
    const h = harness({ hero: INNAE_UNIT });
    h.run(500);
    const start = h.server();
    h.castOnServer('Q', start.x - 6, start.y);
    const tr = trace(h, 1500);
    const end = h.server();
    expect(dist(end, start)).toBeGreaterThan(3); // it dashed
    const serverAt = tr.find((f) => dist(f.server, end) <= 0.05)!.t;
    const poseAt = tr.find((f) => dist(f.pose, end) <= 0.05)!.t;
    // Followed from DashView.startTick with stepDash, the own hero lands before the server does
    // (it runs ahead by the input lead); without it, the pose would trail the server by the latency.
    expect(poseAt).toBeLessThan(serverAt);
    let maxStep = 0;
    for (let i = 1; i < tr.length; i++) maxStep = Math.max(maxStep, dist(tr[i]!.pose, tr[i - 1]!.pose));
    expect(maxStep).toBeLessThan(1.5); // ~0.37 per frame at 22 u/s, plus the blended catch-up: no snap
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
  });

  it('walking with the stick held: no walking during the dash (no snap back), walking resumes after, converges (≤ 0.05)', () => {
    const h = harness({ hero: INNAE_UNIT });
    h.run(500);
    h.prediction.sender.setStick(0, 1); // +y
    h.run(300);
    const start = h.server();
    h.castOnServer('Q', start.x - 6, start.y);
    const tr = trace(h, 900);
    // While both the prediction and the server are mid-dash, the rendered hero does not walk on with the held
    // stick (+y) only to be pulled back at the next patch: the dash suspends steering in the prediction too.
    const endX = tr[tr.length - 1]!.server.x;
    const dashing = tr.filter((f) => f.pose.x < start.x - 1 && f.pose.x > endX + 0.5 && f.server.x > endX + 0.05);
    expect(dashing.length).toBeGreaterThan(2);
    for (let i = 1; i < dashing.length; i++) expect(dashing[i]!.pose.y).toBeLessThanOrEqual(dashing[i - 1]!.pose.y + 0.02);
    const lastY = h.server().y;
    h.run(300);
    expect(h.server().y).toBeGreaterThan(lastY + 1); // the held stick resumes after the dash (server)
    h.prediction.sender.setStick(0, 0);
    h.run(1000);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
  });

  it('a Q onto an enemy centre (the assisted tap) ends beyond the body, and the predicted hero never steps back (final review I1)', () => {
    const POST: UnitDef = { ...CHASER_UNIT, id: 'unit.test-post', brain: undefined, attack: undefined };
    const h = harness({ hero: INNAE_UNIT, units: [POST] });
    h.run(500);
    const start = h.server();
    const enemy = h.spawnEnemy(start.x - 4, start.y, POST.id); // open ground toward the arena centre, westward
    h.run(300);
    const at = { x: h.sim.world.getOrThrow(enemy, Position).x, y: h.sim.world.getOrThrow(enemy, Position).y };
    const dirX = Math.sign(at.x - start.x);
    h.castOnServer('Q', at.x, at.y);
    const tr = trace(h, 1500);
    let worstBack = 0; // largest frame-to-frame move against the dash direction
    for (let i = 1; i < tr.length; i++) worstBack = Math.max(worstBack, -(tr[i]!.pose.x - tr[i - 1]!.pose.x) * dirX);
    // The server places her on the enemy's far side (touching it), on the dash line...
    expect(h.server().x).toBeCloseTo(at.x + dirX * (INNAE_UNIT.radius + CHASER_UNIT.radius), 3);
    expect(h.server().y).toBeCloseTo(at.y, 3);
    // ...and the prediction gets there without a backward hop, then agrees with the server.
    expect(worstBack).toBeLessThanOrEqual(0.05);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
    // The predictor places her itself (same freeSpot over the mirrored units): the rendered hero is on the far
    // side before any patch carrying the server's placed position can have reached the client, so no correction
    // pulled her there. (Without the client placement she arrived ~160 ms after that patch.)
    const end = h.server();
    const serverAt = tr.find((f) => dist(f.server, end) <= 0.05)!.t;
    const poseAt = tr.find((f) => dist(f.pose, end) <= 0.05)!.t;
    expect(poseAt).toBeLessThan(serverAt + ONE_WAY_MS);
  });

  it('Q cancels a prior far move order: the predicted hero stops at the dash end and never walks toward the old destination', () => {
    const h = harness({ hero: INNAE_UNIT });
    h.run(500);
    h.prediction.sender.click(4, 14); // a far walk (+y)
    h.run(400);
    const start = h.server();
    h.castOnServer('Q', start.x - 6, start.y);
    const tr = trace(h, 1500);
    const end = h.server();
    expect(dist(end, start)).toBeGreaterThan(3); // it dashed
    expect(h.sim.world.getOrThrow(h.unit, Motion).goal).toBeNull(); // and stands
    const poseAt = tr.findIndex((f) => dist(f.pose, end) <= 0.05);
    expect(poseAt).toBeGreaterThanOrEqual(0);
    // From the frame the predicted hero lands, no frame moves toward the old destination (+y), no correction > 0.05.
    for (const f of tr.slice(poseAt)) expect(dist(f.pose, end)).toBeLessThanOrEqual(0.05);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
  });

  it('patches withheld for the whole dash, then a burst: the predicted hero stands at the dash end with no lasting offset or drift', () => {
    const h = harness({ hero: INNAE_UNIT });
    h.run(500);
    h.prediction.sender.click(4, 14); // a far walk (+y)
    h.run(400);
    const start = h.server();
    h.castOnServer('Q', start.x - 6, start.y);
    h.withhold(true);
    h.run(1200); // cast, dash and its end all happen on the server; the client hears nothing
    h.withhold(false);
    h.run(600); // the burst arrives and is reconciled
    const end = h.server();
    expect(dist(end, start)).toBeGreaterThan(3);
    expect(dist(h.pose(), end)).toBeLessThanOrEqual(0.05);
    const tr = trace(h, 1000); // no further drift toward the old destination
    for (const f of tr) expect(dist(f.pose, end)).toBeLessThanOrEqual(0.05);
  });

  it('a move order given during the Q dash survives in the prediction, runs after the dash and converges (<= 0.05)', () => {
    const h = harness({ hero: INNAE_UNIT });
    h.run(500);
    h.prediction.sender.click(4, 14);
    h.run(400);
    const start = h.server();
    h.castOnServer('Q', start.x - 6, start.y);
    h.run(180); // the cast has reached the server and the dash is under way
    h.prediction.sender.click(start.x - 6, start.y - 6); // during the dash
    const walked = trace(h, 3000);
    // The predicted hero really walks the order (mid-path), alongside the server.
    const dashEnd = { x: start.x - 6, y: start.y };
    expect(walked.some((f) => f.pose.y < dashEnd.y - 2 && f.pose.y > dashEnd.y - 4 && dist(f.pose, f.server) < 1.5)).toBe(true);
    expect(dist(h.server(), { x: start.x - 6, y: start.y - 6 })).toBeLessThan(0.2);
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
  });

  it('a dash stopped short by static geometry (the zone edge) is predicted to the same stop', () => {
    const h = harness({ hero: INNAE_UNIT });
    h.run(300);
    h.prediction.sender.click(13, 0); // near the arena edge
    h.run(3000);
    const start = h.server();
    h.castOnServer('Q', start.x + 6, start.y);
    h.run(1500);
    expect(h.server().x - start.x).toBeLessThan(5.9); // the edge cut it short
    expect(dist(h.pose(), h.server())).toBeLessThanOrEqual(0.05);
  });
});
