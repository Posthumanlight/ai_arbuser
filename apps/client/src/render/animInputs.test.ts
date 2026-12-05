import { describe, expect, it } from 'vitest';
import { ACTION_ATTACK, ACTION_CAST, ACTION_NONE, CASTABLE_SLOTS, TICK_RATE, type Vec2 } from '@arena/shared';
import { STANDING_SPEED } from '@arena/visuals';
import { AnimInputs, animTicks, LATE_DEATH_TICKS, STAND_FRAMES, type AnimUnit } from './animInputs';
import { PoseEventTracker } from './poseEvents';

type Components = Record<string, Record<string, unknown> | undefined>;

/** A mirror-like unit whose interpolation buffer reports a fixed velocity. */
const unit = (components: Components, velocity: Vec2 = { x: 0, y: 0 }, id = 'u'): AnimUnit => ({
  id,
  components,
  interp: {
    velocity(out: Vec2) {
      out.x = velocity.x;
      out.y = velocity.y;
    },
  },
});
/** `AnimInputs.build` with the unit's pose events observed the way bootstrap does (one tracker per AnimInputs). */
const trackers = new WeakMap<AnimInputs, PoseEventTracker>();
const build = (a: AnimInputs, u: AnimUnit, nowTick: number, x: number, y: number, own: boolean, dt: number) => {
  let t = trackers.get(a);
  if (!t) trackers.set(a, (t = new PoseEventTracker()));
  return a.build(u, nowTick, x, y, own, dt, t.observe(u));
};
const alive = (hp = 100, extra: Components = {}): Components => ({ health: { hp }, unitStats: { moveSpeed: 4 }, ...extra });

describe('animTicks (the animation clock on the synced tick timeline)', () => {
  it('remote units animate at the interpolation render time, the own hero at the latest-server-tick estimate', () => {
    const out = { own: 0, remote: 0 };
    // renderAt is tick-time ms (tick × 50 ms) already `delay` behind; the own hero is that delay later.
    animTicks(1000, 100, true, 25, out);
    expect(out.remote).toBeCloseTo(1000 / (1000 / TICK_RATE), 9);
    expect(out.own).toBeCloseTo(1100 / (1000 / TICK_RATE), 9);
    expect(out.own - out.remote).toBeCloseTo((100 / 1000) * TICK_RATE, 9);
  });

  it('before the mirror is calibrated: the latest patch tick (own) and the same delay behind it (remote)', () => {
    const out = { own: 0, remote: 0 };
    animTicks(-100, 100, false, 25, out);
    expect(out.own).toBe(25);
    expect(out.remote).toBeCloseTo(25 - (100 / 1000) * TICK_RATE, 9);
  });
});

describe('AnimInputs', () => {
  it("the own hero's speed falls to the standing speed after STAND_FRAMES frames without movement (M8.3: the dead blend, not a smoothed tail, eases the stop); a slowdown is still smoothed", () => {
    const a = new AnimInputs();
    const own = unit(alive(), { x: 0, y: 0 }, 'own');
    build(a, own, 10, 0, 0, true, 0.05);
    let x = 0;
    let s = 0;
    for (let i = 0; i < 30; i++) {
      x += 0.25;
      s = build(a, own, 11 + i, x, 0, true, 0.05).speed;
    }
    expect(s).toBeCloseTo(5, 2);
    // A slowdown to 2 u/s is smoothed (not instant)...
    x += 0.1;
    const slower = build(a, own, 50, x, 0, true, 0.05).speed;
    expect(slower).toBeGreaterThan(2);
    expect(slower).toBeLessThan(5);
    // ...a stall of STAND_FRAMES - 1 frames keeps the smoothed speed (still running)...
    expect(STAND_FRAMES).toBe(2);
    expect(build(a, own, 51, x, 0, true, 0.05).speed).toBeGreaterThan(STANDING_SPEED);
    // ...and the STAND_FRAMES-th frame in a row stands at once.
    expect(build(a, own, 52, x, 0, true, 0.05).speed).toBeLessThanOrEqual(STANDING_SPEED);
    expect(build(a, own, 53, x, 0, true, 0.05).speed).toBeLessThanOrEqual(STANDING_SPEED);
  });

  it('one stalled frame while walking (prediction jitter at the start of a walk) never reaches the standing speed', () => {
    const a = new AnimInputs();
    const own = unit(alive(), { x: 0, y: 0 }, 'own');
    build(a, own, 10, 0, 0, true, 0.033);
    let x = 0;
    for (let i = 0; i < 12; i++) {
      x += i % 4 === 3 ? 0 : 0.13; // every 4th frame the pose did not move
      expect(build(a, own, 11 + i, x, 0, true, 0.033).speed, `frame ${i}`).toBeGreaterThan(i === 0 ? 0 : STANDING_SPEED);
    }
  });

  it("the own hero's speed comes from the predicted pose delta (smoothed), others' from InterpolationBuffer.velocity()", () => {
    const a = new AnimInputs();
    // The own hero ignores its interpolation buffer (velocity 100) and reads the per-frame predicted delta.
    const own = unit(alive(), { x: 100, y: 0 }, 'own');
    expect(build(a, own, 10, 0, 0, true, 0.05).speed).toBe(0);
    const first = build(a, own, 11, 0.25, 0, true, 0.05).speed; // 5 u/s raw
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(5); // lightly smoothed
    let x = 0.25;
    let s = first;
    for (let i = 0; i < 30; i++) {
      x += 0.25;
      s = build(a, own, 12 + i, x, 0, true, 0.05).speed;
    }
    expect(s).toBeCloseTo(5, 2);
    // A teleport (respawn, snap correction) is not a speed.
    expect(build(a, own, 50, x + 40, 0, true, 0.05).speed).toBeCloseTo(5, 2);

    // A remote unit: the buffer's velocity, whatever the pose does.
    const other = unit(alive(), { x: 3, y: 4 }, 'other');
    expect(build(a, other, 10, 0, 0, false, 0.05).speed).toBe(5);
    expect(build(a, other, 11, 9, 9, false, 0.05).speed).toBe(5);
    expect(build(a, other, 11, 9, 9, false, 0.05).moveSpeed).toBe(4);
  });

  it('maps the synced ActionView: none → null, attack, cast slot index → CASTABLE_SLOTS', () => {
    const a = new AnimInputs();
    const c = alive(100, { actionView: { action: ACTION_NONE, slot: 0, seq: 3, startTick: 10, hitTick: 10 } });
    const u = unit(c);
    expect(build(a, u, 10, 0, 0, false, 0.05).action).toBeNull();
    c.actionView = { action: ACTION_ATTACK, slot: 0, seq: 4, startTick: 10.5, hitTick: 17.5 };
    expect(build(a, u, 11, 0, 0, false, 0.05).action).toEqual({ kind: 'attack', style: 'default', seq: 4, startTick: 10.5, hitTick: 17.5 });
    c.actionView = { action: ACTION_CAST, slot: 2, seq: 5, startTick: 20, hitTick: 20 };
    expect(build(a, u, 21, 0, 0, false, 0.05).action).toEqual({ kind: 'cast', slot: CASTABLE_SLOTS[2], seq: 5, startTick: 20, hitTick: 20 });
    c.actionView = undefined;
    expect(build(a, u, 22, 0, 0, false, 0.05).action).toBeNull();
  });

  it('maps ActionView.style through ATTACK_STYLES for attacks only (an unknown index is the plain attack)', () => {
    const a = new AnimInputs();
    const c = alive(100, { actionView: { action: ACTION_ATTACK, slot: 0, seq: 1, startTick: 1, hitTick: 5, style: 1 } });
    const u = unit(c);
    expect(build(a, u, 2, 0, 0, false, 0.05).action?.style).toBe('empowered');
    c.actionView = { action: ACTION_ATTACK, slot: 0, seq: 2, startTick: 1, hitTick: 5, style: 0 };
    expect(build(a, u, 2, 0, 0, false, 0.05).action?.style).toBe('default');
    c.actionView = { action: ACTION_ATTACK, slot: 0, seq: 3, startTick: 1, hitTick: 5, style: 9 };
    expect(build(a, u, 2, 0, 0, false, 0.05).action?.style).toBeUndefined();
    c.actionView = { action: ACTION_CAST, slot: 2, seq: 4, startTick: 1, hitTick: 1, style: 1 };
    expect(build(a, u, 2, 0, 0, false, 0.05).action?.style).toBeUndefined();
  });

  it('deadSinceTick: the frame the death is seen; already dead when first seen → far in the past; a revive resets it', () => {
    const a = new AnimInputs();
    const c = alive();
    const u = unit(c);
    expect(build(a, u, 10, 0, 0, false, 0.05)).toMatchObject({ dead: false, deadSinceTick: undefined });
    c.dead = { respawnAt: 200 };
    expect(build(a, u, 12.5, 0, 0, false, 0.05)).toMatchObject({ dead: true, deadSinceTick: 12.5 });
    expect(build(a, u, 30, 0, 0, false, 0.05)).toMatchObject({ dead: true, deadSinceTick: 12.5 });
    c.dead = undefined;
    expect(build(a, u, 200, 0, 0, false, 0.05)).toMatchObject({ dead: false, deadSinceTick: undefined });
    c.dead = { respawnAt: 400 };
    expect(build(a, u, 250, 0, 0, false, 0.05).deadSinceTick).toBe(250);

    // A late join / reconnect: the unit is dead on its first frame, so the fall is not replayed.
    const late = unit(alive(0, { dead: { respawnAt: 99 } }), { x: 0, y: 0 }, 'late');
    expect(build(a, late, 40, 0, 0, false, 0.05)).toMatchObject({ dead: true, deadSinceTick: 40 - LATE_DEATH_TICKS });
    expect(LATE_DEATH_TICKS / TICK_RATE).toBeGreaterThanOrEqual(30); // longer than any death clip
  });

  it('hurt is one frame of hp loss (not on the first frame, not on a heal)', () => {
    const a = new AnimInputs();
    const c = alive(100);
    const u = unit(c);
    expect(build(a, u, 1, 0, 0, false, 0.05).hurt).toBe(false);
    c.health = { hp: 90 };
    expect(build(a, u, 2, 0, 0, false, 0.05).hurt).toBe(true);
    expect(build(a, u, 3, 0, 0, false, 0.05).hurt).toBe(false);
    c.health = { hp: 120 };
    expect(build(a, u, 4, 0, 0, false, 0.05).hurt).toBe(false);
  });

  it('dash: duration = distance from the pose when the DashView appears / speed × TICK_RATE, kept for that dash', () => {
    const a = new AnimInputs();
    const c = alive();
    const u = unit(c);
    expect(build(a, u, 9, 2, 0, false, 0.05).dash).toBeNull();
    c.dashView = { toX: 8, toY: 0, speed: 12, startTick: 12 };
    const d = build(a, u, 10, 2, 0, false, 0.05).dash!;
    expect(d.startTick).toBe(12);
    expect(d.durationTicks).toBeCloseTo((6 / 12) * TICK_RATE, 9);
    // The unit moves along its dash: the duration of this dash does not shrink.
    expect(build(a, u, 14, 5, 0, false, 0.05).dash!.durationTicks).toBeCloseTo(10, 9);
    // A new dash (another startTick) measures from where the unit is then.
    c.dashView = { toX: 5, toY: 6, speed: 4, startTick: 40 };
    expect(build(a, u, 38, 5, 2, false, 0.05).dash!.durationTicks).toBeCloseTo((4 / 4) * TICK_RATE, 9);
    c.dashView = undefined;
    expect(build(a, u, 60, 5, 6, false, 0.05).dash).toBeNull();
    // A zero speed never divides by zero.
    c.dashView = { toX: 9, toY: 9, speed: 0, startTick: 70 };
    expect(build(a, u, 70, 5, 6, false, 0.05).dash!.durationTicks).toBe(0);
  });

  it('dash first seen mid-way keeps the whole-dash duration (elapsed ticks + remaining distance / speed); seen at the start is unchanged', () => {
    const trueTicks = (12 / 12) * TICK_RATE; // (0,0) → (12,0) at 12 u/s
    // Seen at its start tick, at the start pose.
    const a1 = new AnimInputs();
    const c1 = alive();
    c1.dashView = { toX: 12, toY: 0, speed: 12, startTick: 100 };
    expect(build(a1, unit(c1), 100, 0, 0, true, 0.05).dash!.durationTicks).toBeCloseTo(trueTicks, 9);
    // Seen 10 ticks in (the DashView arrives about one RTT late), the pose already half-way along.
    const a2 = new AnimInputs();
    const c2 = alive();
    c2.dashView = { toX: 12, toY: 0, speed: 12, startTick: 100 };
    const d = build(a2, unit(c2), 110, 6, 0, true, 0.05).dash!;
    expect(Math.abs(d.durationTicks - trueTicks)).toBeLessThanOrEqual(1);
    expect(d.startTick).toBe(100);
  });

  it('forget drops the unit state (a re-added unit starts fresh)', () => {
    const a = new AnimInputs();
    const c = alive(100);
    const u = unit(c);
    build(a, u, 1, 0, 0, false, 0.05);
    a.forget('u');
    c.health = { hp: 50 };
    expect(build(a, u, 2, 0, 0, false, 0.05).hurt).toBe(false);
  });
});
