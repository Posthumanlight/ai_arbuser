import { Quaternion, type Object3D } from 'three';
import type { BlendParams } from '@arena/shared';

/**
 * Dead blending (Holden, "Dead Blending", 2023) for full-body animation switches (M8.3). The only blend math.
 *
 * At a switch the old clip stops at once. Its last OUTPUT pose (captured every frame) is frozen and extrapolated
 * with per-bone velocity that decays exponentially, and that coasting pose is eased (smoothstep) into whatever the
 * mixer now writes (the new clip) over `seconds`. Bone-local transforms only: the sim owns the unit's position.
 *
 * Frame order: `restore()` → `mixer.update(dt)` → `apply(dt)` → (render) → `capture(dt)`. `begin` may come anywhere
 * before `apply`.
 */

/** A capture frame longer than this (s) is a hitch or a tab return: its pose is kept but its velocity is zeroed. */
export const MAX_CAPTURE_DT = 0.1;

/**
 * Cap on a bone's linear velocity, in bone-local units/s. Our rigs (Mixamo / Meshy) sit under a 0.01-scaled Armature,
 * so local units are centimetres: 400 = 4 m/s, above a hip bob at the capped run tempo (~1.5 m/s) or a death fall,
 * and it bounds the coast to `400·halfLife/ln2` (≈ 46 cm at the default half-life) if a re-pose slips past `reset`.
 */
export const MAX_BONE_SPEED = 400;

/**
 * Cap on a bone's angular velocity (rad/s): 720°/s, above a normal limb swing; it bounds the coast to
 * `4π·halfLife/ln2` (≈ 83° at the default half-life, and less on screen since the blend weight eases it out).
 */
export const MAX_BONE_ANGULAR_SPEED = 4 * Math.PI;

/** Hermite ease, clamped: 0 below 0, 1 above 1, `x²(3 − 2x)` in between (zero slope at both ends). */
export function smoothstep(x: number): number {
  if (!(x > 0)) return 0;
  if (x >= 1) return 1;
  return x * x * (3 - 2 * x);
}

/** Weight of the target (new clip) pose `t` seconds into a blend of `seconds`: 0 at the start, 1 at the end. */
export function blendWeight(t: number, seconds: number): number {
  return seconds > 0 ? smoothstep(t / seconds) : 1;
}

/**
 * Distance a value moving at `v` coasts in `t` seconds when its velocity halves every `halfLife` seconds: the
 * integral of `v·e^(−ln2·s/halfLife)` over [0, t], i.e. `v·(halfLife/ln2)·(1 − e^(−ln2·t/halfLife))`.
 */
export function decayedOffset(v: number, t: number, halfLife: number): number {
  const k = halfLife / Math.LN2;
  return v * k * (1 - Math.exp(-t / k));
}

const EPS = 1e-9;

/**
 * Dead-blends a fixed list of bones (e.g. a SkinnedMesh skeleton's bones). Scale is not blended: our clips carry no
 * scale animation, so the source and target scales are equal and the bones keep the mixer's.
 * Allocates only in the constructor: `begin`, `apply` and `capture` reuse typed arrays and one scratch quaternion.
 */
export class DeadBlender {
  private readonly bones: readonly Object3D[];
  /** Last captured output pose and its estimated velocities (linear units/s; angular rad/s, parent frame). */
  private readonly pos: Float32Array;
  private readonly quat: Float32Array;
  private readonly vel: Float32Array;
  private readonly angVel: Float32Array;
  /** The frozen source of the active blend. */
  private readonly frozenPos: Float32Array;
  private readonly frozenQuat: Float32Array;
  private readonly frozenVel: Float32Array;
  private readonly frozenAngVel: Float32Array;
  /**
   * The mixer's values the last `apply` overwrote (Float64, as three's mixer buffers: `restore` puts them back exactly).
   * three's `PropertyMixer` only writes a property whose value CHANGED since its previous write, so after a still
   * target (a constant idle pose, a clamped death) or for a bone the new clip does not animate at all, the mixer would
   * leave this blender's own output in place and the next blend frame would ease toward itself. `restore` undoes the
   * writes, so the target is always what the mixer alone would show.
   */
  private readonly mixPos: Float64Array;
  private readonly mixQuat: Float64Array;
  private wrote = false;
  private readonly src = new Quaternion();
  /** Whether `pos`/`quat` hold a captured pose (false before the first capture and after `reset`). */
  private hasPose = false;
  private active = false;
  private t = 0;
  private seconds = 0;
  private halfLife = 1;

  constructor(bones: readonly Object3D[]) {
    this.bones = bones;
    const n = bones.length;
    this.pos = new Float32Array(n * 3);
    this.quat = new Float32Array(n * 4);
    this.vel = new Float32Array(n * 3);
    this.angVel = new Float32Array(n * 3);
    this.frozenPos = new Float32Array(n * 3);
    this.frozenQuat = new Float32Array(n * 4);
    this.frozenVel = new Float32Array(n * 3);
    this.frozenAngVel = new Float32Array(n * 3);
    this.mixPos = new Float64Array(n * 3);
    this.mixQuat = new Float64Array(n * 4);
  }

  /** Fraction of the active blend done, in [0, 1); null when no blend is running. */
  get progress(): number | null {
    return this.active ? this.t / this.seconds : null;
  }

  /**
   * Starts a blend from the last captured output pose (during an active blend that is the blended output, so the
   * picture stays continuous). Without a captured pose it freezes the bones as they are now, with no velocity.
   */
  begin(p: BlendParams): void {
    if (!this.hasPose) this.capture(0);
    this.frozenPos.set(this.pos);
    this.frozenQuat.set(this.quat);
    this.frozenVel.set(this.vel);
    this.frozenAngVel.set(this.angVel);
    this.seconds = p.seconds;
    this.halfLife = p.decayHalfLife;
    this.t = 0;
    this.active = true;
  }

  /**
   * After `mixer.update`: advances the blend clock by `dt` FIRST, then writes, per bone,
   * `lerp/slerp(frozen + decayed velocity offset, mixer value, blendWeight(t))`. So `apply(0)` right after `begin`
   * shows the frozen pose, and the frame where `t` reaches `seconds` ends the blend and leaves the mixer's pose.
   */
  apply(dt: number): void {
    if (!this.active) return;
    if (dt > 0) this.t += dt;
    if (this.t >= this.seconds) {
      this.active = false;
      return;
    }
    const w = blendWeight(this.t, this.seconds);
    const f = decayedOffset(1, this.t, this.halfLife);
    const { frozenPos: fp, frozenQuat: fq, frozenVel: fv, frozenAngVel: fw, mixPos: mp, mixQuat: mq, src } = this;
    for (let i = 0; i < this.bones.length; i++) {
      const bone = this.bones[i]!;
      const i3 = i * 3;
      const i4 = i * 4;
      // Remember the mixer's value (the target) for `restore`.
      const p = bone.position;
      const mixQ = bone.quaternion;
      mp[i3] = p.x;
      mp[i3 + 1] = p.y;
      mp[i3 + 2] = p.z;
      mq[i4] = mixQ.x;
      mq[i4 + 1] = mixQ.y;
      mq[i4 + 2] = mixQ.z;
      mq[i4 + 3] = mixQ.w;
      // Position: frozen + vel·f, eased toward the mixer's value.
      const sx = fp[i3]! + fv[i3]! * f;
      const sy = fp[i3 + 1]! + fv[i3 + 1]! * f;
      const sz = fp[i3 + 2]! + fv[i3 + 2]! * f;
      p.set(sx + (p.x - sx) * w, sy + (p.y - sy) * w, sz + (p.z - sz) * w);
      // Rotation: exp(ω·f) · frozen, slerped (shortest arc) toward the mixer's value.
      const rx = fw[i3]! * f;
      const ry = fw[i3 + 1]! * f;
      const rz = fw[i3 + 2]! * f;
      const angle = Math.sqrt(rx * rx + ry * ry + rz * rz);
      const s = angle > EPS ? Math.sin(angle / 2) / angle : 0.5;
      const ex = rx * s;
      const ey = ry * s;
      const ez = rz * s;
      const ew = Math.cos(angle / 2);
      const qx = fq[i4]!;
      const qy = fq[i4 + 1]!;
      const qz = fq[i4 + 2]!;
      const qw = fq[i4 + 3]!;
      src.set(
        ex * qw + ew * qx + ey * qz - ez * qy,
        ey * qw + ew * qy + ez * qx - ex * qz,
        ez * qw + ew * qz + ex * qy - ey * qx,
        ew * qw - ex * qx - ey * qy - ez * qz,
      );
      src.slerp(bone.quaternion, w);
      bone.quaternion.copy(src);
    }
    this.wrote = true;
  }

  /**
   * Before the next `mixer.update` (every frame; a no-op unless the last `apply` wrote): puts back the mixer's values
   * that `apply` overwrote, once. A bone the mixer then rewrites takes the new value; one it skips (unchanged, or not
   * animated by the current clip) keeps the mixer's own last value, never this blender's output.
   */
  restore(): void {
    if (!this.wrote) return;
    this.wrote = false;
    const { mixPos: mp, mixQuat: mq } = this;
    for (let i = 0; i < this.bones.length; i++) {
      const bone = this.bones[i]!;
      const i3 = i * 3;
      const i4 = i * 4;
      bone.position.set(mp[i3]!, mp[i3 + 1]!, mp[i3 + 2]!);
      bone.quaternion.set(mq[i4]!, mq[i4 + 1]!, mq[i4 + 2]!, mq[i4 + 3]!);
    }
  }

  /**
   * After the final pose is written (every frame, blending or not): records each bone's local position and rotation
   * and estimates its velocity from the previous capture. A `dt` outside (0, MAX_CAPTURE_DT], or the first capture
   * after `reset`, records the pose with zero velocity. Velocities are clamped to MAX_BONE_SPEED / MAX_BONE_ANGULAR_SPEED.
   */
  capture(dt: number): void {
    const valid = this.hasPose && dt > 0 && dt <= MAX_CAPTURE_DT;
    const { pos, quat, vel, angVel } = this;
    for (let i = 0; i < this.bones.length; i++) {
      const bone = this.bones[i]!;
      const i3 = i * 3;
      const i4 = i * 4;
      const p = bone.position;
      const q = bone.quaternion;
      if (valid) {
        clamped(vel, i3, (p.x - pos[i3]!) / dt, (p.y - pos[i3 + 1]!) / dt, (p.z - pos[i3 + 2]!) / dt, MAX_BONE_SPEED);
        // Δ = q · prev⁻¹ (prev is unit, so its inverse is its conjugate), on the shortest arc (w ≥ 0).
        const px = -quat[i4]!;
        const py = -quat[i4 + 1]!;
        const pz = -quat[i4 + 2]!;
        const pw = quat[i4 + 3]!;
        let dx = q.x * pw + q.w * px + q.y * pz - q.z * py;
        let dy = q.y * pw + q.w * py + q.z * px - q.x * pz;
        let dz = q.z * pw + q.w * pz + q.x * py - q.y * px;
        let dw = q.w * pw - q.x * px - q.y * py - q.z * pz;
        if (dw < 0) {
          dx = -dx;
          dy = -dy;
          dz = -dz;
          dw = -dw;
        }
        // log(Δ): rotation vector = axis · angle, angle = 2·atan2(|xyz|, w); small angles → 2·xyz.
        const sinHalf = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const k = (sinHalf > EPS ? (2 * Math.atan2(sinHalf, dw)) / sinHalf : 2) / dt;
        clamped(angVel, i3, dx * k, dy * k, dz * k, MAX_BONE_ANGULAR_SPEED);
      } else {
        vel.fill(0, i3, i3 + 3);
        angVel.fill(0, i3, i3 + 3);
      }
      pos[i3] = p.x;
      pos[i3 + 1] = p.y;
      pos[i3 + 2] = p.z;
      quat[i4] = q.x;
      quat[i4 + 1] = q.y;
      quat[i4 + 2] = q.z;
      quat[i4 + 3] = q.w;
    }
    this.hasPose = true;
  }

  /**
   * Re-pose, teleport or reconnect seek: cancels any blend and forgets the captured pose and velocities. Writes no bone;
   * values the last `apply` overwrote are still put back by the next `restore`.
   */
  reset(): void {
    this.active = false;
    this.hasPose = false;
    this.vel.fill(0);
    this.angVel.fill(0);
  }
}

/** Writes (x, y, z) into `out` at `at`, scaled down to magnitude `max` if longer. */
function clamped(out: Float32Array, at: number, x: number, y: number, z: number, max: number): void {
  const len = Math.sqrt(x * x + y * y + z * z);
  const s = len > max ? max / len : 1;
  out[at] = x * s;
  out[at + 1] = y * s;
  out[at + 2] = z * s;
}
