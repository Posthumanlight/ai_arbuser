import { Vector3 } from 'three';
import type { Vec2 } from '@arena/shared';

/** The ONE mapping from the 2D sim plane to the 3D world: (x, y) → (x, 0, y). */
export function simToWorld(p: Vec2, out: Vector3 = new Vector3()): Vector3 {
  return out.set(p.x, 0, p.y);
}

export function worldToSim(v: Vector3): Vec2 {
  return { x: v.x, y: v.z };
}

/** Rotation about world Y that points a model's local +x along the sim facing angle. */
export function facingToRotationY(angle: number): number {
  return -angle;
}
