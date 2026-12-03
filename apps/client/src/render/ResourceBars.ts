import { Color, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Vector3, type Quaternion, type Scene } from 'three';
import { STYLE_COLORS, type UnitStyle } from './RingBatch';

const BAR_W = 1.0;
const HP_H = 0.11;
const MP_H = 0.06;
const HP_Y = 1.75; // above the placeholder head
const MP_Y = HP_Y - (HP_H + MP_H) / 2 - 0.02;
/** Fills sit this far in front of their backgrounds (toward the camera) so they never z-fight. */
const FILL_LIFT = 0.01;
const RESOURCE_COLOR =new Color(0x3f7dff);
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

// Shared by every ResourceBars (never disposed per bar). Unlit, so bars read the same under any light.
const PLANE = new PlaneGeometry(1, 1);
const BG = new MeshBasicMaterial({ color: 0x141619 });
const FILL = new MeshBasicMaterial({ color: 0xffffff }); // tinted per instance

const HP_BG = 0;
const HP_FILL = 1;
const MP_BG = 2;
const MP_FILL = 3;
/** Per-slot floats: sim x, sim y, hp fill, resource fill (−1 = no resource bar). */
const STRIDE = 4;

/**
 * HP bars over every unit, plus a hero-resource bar for units that declare one (ADR 0014): 4 InstancedMeshes
 * (hp bg/fill, resource bg/fill), so `drawCalls` is 4 for any number of units. Bars face the camera; fills are
 * left-anchored. Units without a resource hide that pair (no shipped hero has one yet).
 * Slots are reused like the unit views (InstancedParts); capacity doubles when exceeded.
 */
export class ResourceBars {
  readonly drawCalls = 4;
  private meshes: InstancedMesh[] = [];
  private cap: number;
  private readonly slots = new Map<string, number>();
  private readonly free: number[] = [];
  private highWater = 0;
  private data: Float32Array;
  private live: Uint8Array;
  private readonly m = new Matrix4();
  private readonly right = new Vector3();
  private readonly forward = new Vector3();
  private readonly pos = new Vector3();
  private readonly scale = new Vector3();

  constructor(
    private readonly scene: Scene,
    capacity: number,
  ) {
    this.cap = Math.max(1, capacity);
    this.data = new Float32Array(this.cap * STRIDE);
    this.live = new Uint8Array(this.cap);
    this.meshes = this.allocate(this.cap);
  }

  get count(): number {
    return this.slots.size;
  }

  get capacity(): number {
    return this.cap;
  }

  add(id: string, style: UnitStyle, hasResource: boolean): void {
    if (this.slots.has(id)) this.remove(id);
    const slot = this.free.pop() ?? this.highWater++;
    while (slot >= this.cap) this.grow();
    this.slots.set(id, slot);
    this.live[slot] = 1;
    const o = slot * STRIDE;
    this.data[o] = 0;
    this.data[o + 1] = 0;
    this.data[o + 2] = 0;
    this.data[o + 3] = hasResource ? 0 : -1;
    for (const mesh of this.meshes) {
      mesh.setMatrixAt(slot, HIDDEN);
      mesh.count = this.highWater;
    }
    this.meshes[HP_FILL]!.setColorAt(slot, STYLE_COLORS[style]);
    this.meshes[MP_FILL]!.setColorAt(slot, RESOURCE_COLOR);
  }

  setStyle(id: string, style: UnitStyle): void {
    const slot = this.slots.get(id);
    if (slot !== undefined) this.meshes[HP_FILL]!.setColorAt(slot, STYLE_COLORS[style]);
  }

  remove(id: string): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.slots.delete(id);
    this.free.push(slot);
    this.live[slot] = 0;
    for (const mesh of this.meshes) mesh.setMatrixAt(slot, HIDDEN);
  }

  /** Hides the bars until the next `set` (dead heroes). */
  hide(id: string): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.live[slot] = 2;
    for (const mesh of this.meshes) mesh.setMatrixAt(slot, HIDDEN);
  }

  /** This frame's sim position and fill fractions (0..1). `mpFrac` (resource) is ignored for units without a resource. */
  set(id: string, x: number, y: number, hpFrac: number, mpFrac: number): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.live[slot] = 1;
    const o = slot * STRIDE;
    this.data[o] = x;
    this.data[o + 1] = y;
    this.data[o + 2] = hpFrac;
    if (this.data[o + 3]! >= 0) this.data[o + 3] = mpFrac;
  }

  /** Builds camera-facing matrices for every live bar and uploads them. */
  commit(cameraQuaternion: Quaternion): void {
    this.right.set(1, 0, 0).applyQuaternion(cameraQuaternion);
    this.forward.set(0, 0, 1).applyQuaternion(cameraQuaternion);
    for (let slot = 0; slot < this.highWater; slot++) {
      if (this.live[slot] !== 1) continue;
      const o = slot * STRIDE;
      const x = this.data[o]!;
      const z = this.data[o + 1]!; // sim y is world z
      this.place(HP_BG, slot, x, HP_Y, z, 1, HP_H, cameraQuaternion);
      this.place(HP_FILL, slot, x, HP_Y, z, this.data[o + 2]!, HP_H, cameraQuaternion);
      const mp = this.data[o + 3]!;
      if (mp >= 0) {
        this.place(MP_BG, slot, x, MP_Y, z, 1, MP_H, cameraQuaternion);
        this.place(MP_FILL, slot, x, MP_Y, z, mp, MP_H, cameraQuaternion);
      }
    }
    for (const mesh of this.meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      this.scene.remove(mesh);
      mesh.dispose();
    }
    this.meshes = [];
    this.slots.clear();
  }

  /** A bar `frac` of the full width, left-anchored, centred over world (x, height, z). */
  private place(mesh: number, slot: number, x: number, height: number, z: number, frac: number, h: number, q: Quaternion): void {
    const w = BAR_W * frac;
    if (w <= 0) {
      this.meshes[mesh]!.setMatrixAt(slot, HIDDEN);
      return;
    }
    const shift = -(BAR_W - w) / 2;
    this.pos.set(x, height, z).addScaledVector(this.right, shift);
    if (mesh === HP_FILL || mesh === MP_FILL) this.pos.addScaledVector(this.forward, FILL_LIFT);
    this.m.compose(this.pos, q, this.scale.set(w, h, 1));
    this.meshes[mesh]!.setMatrixAt(slot, this.m);
  }

  private allocate(capacity: number): InstancedMesh[] {
    return [BG, FILL, BG, FILL].map((material, i) => {
      const mesh = new InstancedMesh(PLANE, material, capacity);
      mesh.frustumCulled = false; // instances span the whole arena; the shared bounds would be wrong
      mesh.count = this.highWater;
      if (i === HP_FILL || i === MP_FILL) mesh.setColorAt(0, RESOURCE_COLOR); // allocates instanceColor
      this.scene.add(mesh);
      return mesh;
    });
  }

  private grow(): void {
    const old = this.meshes;
    this.cap *= 2;
    const data = new Float32Array(this.cap * STRIDE);
    data.set(this.data);
    this.data = data;
    const live = new Uint8Array(this.cap);
    live.set(this.live);
    this.live = live;
    this.meshes = this.allocate(this.cap);
    old.forEach((o, i) => {
      const mesh = this.meshes[i]!;
      mesh.instanceMatrix.array.set(o.instanceMatrix.array);
      if (o.instanceColor && mesh.instanceColor) mesh.instanceColor.array.set(o.instanceColor.array);
      this.scene.remove(o);
      o.dispose();
    });
  }
}
