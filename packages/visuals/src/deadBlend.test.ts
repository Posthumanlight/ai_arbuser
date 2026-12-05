import { Object3D, Quaternion, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { BlendParams } from '@arena/shared';
import {
  DeadBlender,
  MAX_BONE_ANGULAR_SPEED,
  MAX_BONE_SPEED,
  MAX_CAPTURE_DT,
  blendWeight,
  decayedOffset,
  smoothstep,
} from './deadBlend';

/** Counts Vector3/Quaternion constructions while `on` (the allocation test); the classes otherwise behave as three's. */
const counts = vi.hoisted(() => ({ n: 0, on: false }));
vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>();
  class CountedVector3 extends three.Vector3 {
    constructor(x?: number, y?: number, z?: number) {
      super(x, y, z);
      if (counts.on) counts.n++;
    }
  }
  class CountedQuaternion extends three.Quaternion {
    constructor(x?: number, y?: number, z?: number, w?: number) {
      super(x, y, z, w);
      if (counts.on) counts.n++;
    }
  }
  return { ...three, Vector3: CountedVector3, Quaternion: CountedQuaternion };
});

const DT = 1 / 60;
const LN2 = Math.LN2;
const P: BlendParams = { seconds: 0.25, decayHalfLife: 0.08 };

/** A synthetic 2-bone rig (plain Object3Ds): `a` is the parent, `b` its child. */
function rig(): { a: Object3D; b: Object3D; blender: DeadBlender } {
  const a = new Object3D();
  const b = new Object3D();
  a.add(b);
  return { a, b, blender: new DeadBlender([a, b]) };
}

const yRot = (angle: number): Quaternion => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle);
/** Angle (radians) between two rotations, sign-agnostic. */
const angleBetween = (p: Quaternion, q: Quaternion): number => p.angleTo(q);

describe('smoothstep / blendWeight', () => {
  it('is 0 at t = 0, 1 at seconds, and monotone in between', () => {
    expect(smoothstep(0)).toBe(0);
    expect(smoothstep(1)).toBe(1);
    expect(blendWeight(0, 0.25)).toBe(0);
    expect(blendWeight(0.25, 0.25)).toBe(1);
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const w = blendWeight((i / 100) * 0.25, 0.25);
      expect(w).toBeGreaterThanOrEqual(prev);
      prev = w;
    }
    expect(blendWeight(0.125, 0.25)).toBeCloseTo(0.5, 10);
  });

  it('has a near-zero slope at both ends (finite differences)', () => {
    const h = 1e-4;
    expect((blendWeight(h, 0.25) - blendWeight(0, 0.25)) / h).toBeLessThan(0.01);
    expect((blendWeight(0.25, 0.25) - blendWeight(0.25 - h, 0.25)) / h).toBeLessThan(0.01);
    // The middle is steep: 1.5 / seconds.
    expect((blendWeight(0.125 + h, 0.25) - blendWeight(0.125 - h, 0.25)) / (2 * h)).toBeCloseTo(1.5 / 0.25, 3);
  });

  it('is clamped outside [0, seconds]', () => {
    expect(smoothstep(-3)).toBe(0);
    expect(smoothstep(7)).toBe(1);
    expect(blendWeight(-1, 0.25)).toBe(0);
    expect(blendWeight(5, 0.25)).toBe(1);
  });
});

describe('decayedOffset', () => {
  it('is 0 at t = 0, starts with slope v, and tends to v·halfLife/ln2', () => {
    expect(decayedOffset(3, 0, 0.08)).toBe(0);
    const h = 1e-6;
    expect(decayedOffset(3, h, 0.08) / h).toBeCloseTo(3, 4);
    expect(decayedOffset(-2, h, 0.08) / h).toBeCloseTo(-2, 4);
    expect(decayedOffset(3, 100, 0.08)).toBeCloseTo((3 * 0.08) / LN2, 10);
  });

  it('is the integral of v·e^(−ln2·t/h): half the asymptote after one half-life', () => {
    expect(decayedOffset(1, 0.08, 0.08)).toBeCloseTo(0.5 * (0.08 / LN2), 10);
  });
});

describe('DeadBlender', () => {
  /** Plays `frames` frames of a bone moving at constant velocity (x += v·DT, rotation about Y at w rad/s), capturing each. */
  function drive(r: ReturnType<typeof rig>, frames: number, v: number, w: number): void {
    for (let i = 0; i < frames; i++) {
      r.a.position.x += v * DT;
      r.b.quaternion.premultiply(yRot(w * DT));
      r.blender.capture(DT);
    }
  }

  it('starts inactive: progress null, apply leaves the bones alone', () => {
    const r = rig();
    r.a.position.set(1, 2, 3);
    r.blender.capture(DT);
    expect(r.blender.progress).toBeNull();
    r.blender.apply(DT);
    expect(r.a.position.toArray()).toEqual([1, 2, 3]);
  });

  it('coasts a constant-velocity bone after begin, then converges onto the target', () => {
    const r = rig();
    const v = 2; // units/s
    const w = 3; // rad/s about Y
    drive(r, 10, v, w);
    const x0 = r.a.position.x;
    const q0 = r.b.quaternion.clone();
    r.blender.begin(P);
    // The new clip (the "mixer") holds the frozen pose: anything off it is the coast.
    let t = 0;
    let maxOffset = 0;
    for (let i = 0; i < 20; i++) {
      r.a.position.x = x0;
      r.b.quaternion.copy(q0);
      r.blender.apply(DT);
      t += DT;
      if (r.blender.progress === null) break;
      const keep = 1 - blendWeight(t, P.seconds);
      expect(r.a.position.x).toBeCloseTo(x0 + keep * decayedOffset(v, t, P.decayHalfLife), 5);
      expect(angleBetween(r.b.quaternion, q0)).toBeCloseTo(keep * decayedOffset(w, t, P.decayHalfLife), 4);
      // The coast follows the motion's direction (forward in x, further about +Y). (Skipped on the last frame, where
      // summed 1/60 steps leave t a hair under `seconds` and the coast is ~0.)
      if (keep > 1e-6) {
        expect(r.a.position.x).toBeGreaterThan(x0);
        expect(new Quaternion().copy(q0).invert().multiply(r.b.quaternion).y).toBeGreaterThan(0);
      }
      maxOffset = Math.max(maxOffset, r.a.position.x - x0);
      r.blender.capture(DT);
    }
    expect(maxOffset).toBeGreaterThan(0.05);
    expect(maxOffset).toBeLessThan((v * P.decayHalfLife) / LN2);
    // Converged: the blend has ended and the bones are what the mixer wrote.
    expect(r.blender.progress).toBeNull();
    expect(r.a.position.x).toBe(x0);
    expect(r.b.quaternion.equals(q0)).toBe(true);
  });

  it('equals the frozen pose right after begin and the mixer (target) pose at seconds', () => {
    const r = rig();
    drive(r, 5, 1, 2);
    const frozenPos = r.a.position.clone();
    const frozenQ = r.b.quaternion.clone();
    r.blender.begin(P);
    expect(r.blender.progress).toBe(0);
    const target = new Vector3(5, -1, 2);
    const targetQ = yRot(-1.2);
    // t = 0: apply(0) evaluates at t = 0 (t advances before evaluating).
    r.a.position.copy(target);
    r.b.quaternion.copy(targetQ);
    r.blender.apply(0);
    expect(r.a.position.distanceTo(frozenPos)).toBeLessThan(1e-5);
    expect(angleBetween(r.b.quaternion, frozenQ)).toBeLessThan(1e-3);
    expect(r.blender.progress).toBe(0);
    // Halfway it is in between.
    r.a.position.copy(target);
    r.b.quaternion.copy(targetQ);
    r.blender.apply(P.seconds / 2);
    expect(r.blender.progress).toBeCloseTo(0.5, 10);
    expect(r.a.position.distanceTo(target)).toBeGreaterThan(0.1);
    // t = seconds: the target, and the blend is over.
    r.a.position.copy(target);
    r.b.quaternion.copy(targetQ);
    r.blender.apply(P.seconds / 2);
    expect(r.blender.progress).toBeNull();
    expect(r.a.position.equals(target)).toBe(true);
    expect(r.b.quaternion.equals(targetQ)).toBe(true);
  });

  it('takes the shortest arc to a target quaternion of the opposite sign (Review Focus 3)', () => {
    const r = rig();
    r.b.quaternion.identity();
    r.blender.capture(DT);
    r.blender.begin(P);
    // The same rotation as yRot(0.35), written with the opposite sign.
    const near = yRot(0.35);
    const flipped = new Quaternion(-near.x, -near.y, -near.z, -near.w);
    for (let i = 0; i < 20 && r.blender.progress !== null; i++) {
      r.b.quaternion.copy(flipped);
      r.blender.apply(DT);
      // Never further than 0.35 rad from either end: a long-arc slerp would swing through ~2π − 0.35.
      expect(angleBetween(r.b.quaternion, new Quaternion())).toBeLessThanOrEqual(0.35 + 1e-4);
      expect(angleBetween(r.b.quaternion, near)).toBeLessThanOrEqual(0.35 + 1e-4);
      r.blender.capture(DT);
    }
  });

  it('reads a sign flip between captures as no rotation (shortest-arc velocity)', () => {
    const r = rig();
    const q = yRot(0.7);
    r.b.quaternion.copy(q);
    r.blender.capture(DT);
    r.b.quaternion.set(-q.x, -q.y, -q.z, -q.w);
    r.blender.capture(DT);
    r.blender.begin(P);
    r.b.quaternion.copy(q);
    r.blender.apply(DT);
    expect(angleBetween(r.b.quaternion, q)).toBeLessThan(1e-3);
  });

  it('zeroes velocity when capture gets dt > MAX_CAPTURE_DT or dt <= 0, and after reset (Review Focus 1)', () => {
    expect(MAX_CAPTURE_DT).toBe(0.1);
    for (const bad of [0.5, MAX_CAPTURE_DT + 1e-3, 0, -DT, Number.NaN]) {
      const r = rig();
      drive(r, 5, 2, 3);
      // A hitch: the pose jumps, the frame time is invalid.
      r.a.position.x += 1;
      r.b.quaternion.premultiply(yRot(1));
      r.blender.capture(bad);
      const x0 = r.a.position.x;
      const q0 = r.b.quaternion.clone();
      r.blender.begin(P);
      r.a.position.x = x0;
      r.b.quaternion.copy(q0);
      r.blender.apply(DT);
      // No coast at all: the frozen pose (the newest one) is held.
      expect(r.a.position.x, `dt ${bad}`).toBeCloseTo(x0, 5);
      expect(angleBetween(r.b.quaternion, q0), `dt ${bad}`).toBeLessThan(1e-3);
    }
    // reset (re-pose / teleport / reconnect seek): the next capture has no previous pose.
    const r = rig();
    drive(r, 5, 2, 3);
    r.blender.reset();
    r.a.position.x += 1;
    r.blender.capture(DT);
    const x0 = r.a.position.x;
    r.blender.begin(P);
    r.a.position.x = x0;
    r.blender.apply(DT);
    expect(r.a.position.x).toBeCloseTo(x0, 5);
  });

  it('reset cancels an active blend', () => {
    const r = rig();
    drive(r, 5, 2, 3);
    r.blender.begin(P);
    r.blender.reset();
    expect(r.blender.progress).toBeNull();
    r.a.position.set(9, 9, 9);
    r.blender.apply(DT);
    expect(r.a.position.toArray()).toEqual([9, 9, 9]);
  });

  it('clamps bone velocities to MAX_BONE_SPEED and MAX_BONE_ANGULAR_SPEED', () => {
    const r = rig();
    r.blender.capture(DT);
    // One valid frame that moves 100 units and turns 1.5 rad: far above both maxima.
    r.a.position.x = 100;
    r.b.quaternion.copy(yRot(1.5));
    expect(100 / DT).toBeGreaterThan(MAX_BONE_SPEED);
    expect(1.5 / DT).toBeGreaterThan(MAX_BONE_ANGULAR_SPEED);
    r.blender.capture(DT);
    const q0 = r.b.quaternion.clone();
    r.blender.begin(P);
    r.a.position.x = 100;
    r.b.quaternion.copy(q0);
    r.blender.apply(DT);
    const keep = 1 - blendWeight(DT, P.seconds);
    expect(r.a.position.x - 100).toBeCloseTo(keep * decayedOffset(MAX_BONE_SPEED, DT, P.decayHalfLife), 3);
    expect(angleBetween(r.b.quaternion, q0)).toBeCloseTo(keep * decayedOffset(MAX_BONE_ANGULAR_SPEED, DT, P.decayHalfLife), 3);
  });

  it('stays continuous when begin is called during an active blend (Review Focus 2)', () => {
    const r = rig();
    drive(r, 5, 2, 3);
    r.blender.begin(P);
    const t1 = new Vector3(10, 0, 0);
    const q1 = yRot(1);
    const out = new Vector3();
    const outQ = new Quaternion();
    let step = 0;
    for (let i = 0; i < 7; i++) {
      r.a.position.copy(t1);
      r.b.quaternion.copy(q1);
      r.blender.apply(DT);
      if (i > 0) step = Math.max(step, r.a.position.distanceTo(out));
      out.copy(r.a.position);
      outQ.copy(r.b.quaternion);
      r.blender.capture(DT);
    }
    expect(r.blender.progress).not.toBeNull();
    // Mid-blend: the output is well away from the old target, so re-freezing the mixer pose would jump.
    expect(out.distanceTo(t1)).toBeGreaterThan(2);
    const t2 = new Vector3(0, 10, 0);
    const q2 = yRot(-1);
    // The mixer already wrote the new clip's pose when begin comes: begin must freeze the captured output, not the bones.
    r.a.position.copy(t2);
    r.b.quaternion.copy(q2);
    r.blender.begin(P);
    r.blender.apply(0);
    // At the new begin the output is exactly the last blended output.
    expect(r.a.position.distanceTo(out)).toBeLessThan(1e-5);
    expect(angleBetween(r.b.quaternion, outQ)).toBeLessThan(1e-3);
    // One frame on it moves no more than a normal blend frame did.
    r.a.position.copy(t2);
    r.b.quaternion.copy(q2);
    r.blender.apply(DT);
    expect(r.a.position.distanceTo(out)).toBeLessThan(step * 1.5);
  });

  it('restore puts back exactly the mixer values the last apply overwrote, once (three skips writing unchanged values)', () => {
    const r = rig();
    drive(r, 5, 2, 3);
    r.blender.restore(); // nothing written yet: a no-op
    const target = new Vector3(0.1234567891, -2.5, 7);
    const targetQ = yRot(0.7);
    r.a.position.copy(target);
    r.b.quaternion.copy(targetQ);
    r.blender.begin(P);
    r.blender.apply(DT);
    expect(r.a.position.distanceTo(target)).toBeGreaterThan(0.01); // blended, not the target
    r.blender.capture(DT);
    // Next frame: the mixer does not rewrite an unchanged (still) target, so the blender must undo its own write.
    r.blender.restore();
    expect(r.a.position.toArray()).toEqual(target.toArray()); // exact (no float32 rounding)
    expect(r.b.quaternion.toArray()).toEqual(targetQ.toArray());
    r.a.position.set(5, 5, 5); // e.g. the mixer wrote a new value: a second restore must not undo it
    r.blender.restore();
    expect(r.a.position.toArray()).toEqual([5, 5, 5]);
    // reset (re-pose) cancels the blend but keeps what is owed: the overwritten values are still put back.
    r.a.position.copy(target);
    r.blender.apply(DT);
    r.blender.reset();
    r.blender.restore();
    expect(r.a.position.toArray()).toEqual(target.toArray());
  });

  it('allocates no Vector3/Quaternion in apply, capture, restore or begin', () => {
    const r = rig();
    drive(r, 3, 2, 3);
    counts.n = 0;
    counts.on = true;
    try {
      for (let i = 0; i < 100; i++) {
        if (i % 20 === 0) r.blender.begin(P);
        r.blender.restore();
        r.a.position.x += 0.01;
        r.b.quaternion.x += 0.001;
        r.b.quaternion.normalize();
        r.blender.apply(DT);
        r.blender.capture(DT);
        void r.blender.progress;
      }
    } finally {
      counts.on = false;
    }
    expect(counts.n).toBe(0);
  });

  it('counts constructions (the allocation probe works)', () => {
    counts.n = 0;
    counts.on = true;
    new Vector3();
    new Quaternion();
    counts.on = false;
    expect(counts.n).toBe(2);
  });
});
