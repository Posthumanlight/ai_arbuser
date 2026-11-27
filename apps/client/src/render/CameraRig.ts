import { PerspectiveCamera, Vector3 } from 'three';

const PITCH_DEG = 55;
const DISTANCE = 22;
const FOV = 40;
const FOLLOW_SHARPNESS = 8; // higher = snappier follow

/** LoL-style follow camera: fixed yaw, ~55° pitch, damped follow of a target point. */
export class CameraRig {
  readonly camera: PerspectiveCamera;
  private readonly focus = new Vector3();
  private readonly offset: Vector3;

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(FOV, aspect, 0.1, 500);
    const pitch = (PITCH_DEG * Math.PI) / 180;
    this.offset = new Vector3(0, Math.sin(pitch) * DISTANCE, Math.cos(pitch) * DISTANCE);
    this.apply();
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Follow `target` (world space). `snap` jumps immediately (first frame, respawn). */
  update(target: Vector3, dtSeconds: number, snap = false): void {
    const k = snap ? 1 : 1 - Math.exp(-FOLLOW_SHARPNESS * dtSeconds);
    this.focus.lerp(target, k);
    this.apply();
  }

  private apply(): void {
    this.camera.position.copy(this.focus).add(this.offset);
    this.camera.lookAt(this.focus);
  }
}
