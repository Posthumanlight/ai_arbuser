import { Plane, Raycaster, Vector2, Vector3, type Camera } from 'three';
import type { Vec2 } from '@arena/shared';
import { worldToSim } from '../render/coords';

const ground = new Plane(new Vector3(0, 1, 0), 0);
const raycaster = new Raycaster();
const ndcV = new Vector2();
const hit = new Vector3();

/** Ray from the camera through normalised device coords, intersected with the ground plane y=0. */
export function screenToSim(camera: Camera, ndc: { x: number; y: number }): Vec2 | null {
  ndcV.set(ndc.x, ndc.y);
  raycaster.setFromCamera(ndcV, camera);
  const p = raycaster.ray.intersectPlane(ground, hit);
  return p ? worldToSim(p) : null;
}

/** Client pixel position → normalised device coords for `el`. */
export function toNdc(el: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: ((clientX - r.left) / r.width) * 2 - 1, y: -((clientY - r.top) / r.height) * 2 + 1 };
}
