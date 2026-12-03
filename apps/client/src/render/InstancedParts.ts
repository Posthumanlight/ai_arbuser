import { Color, InstancedBufferAttribute, InstancedMesh, Matrix4, Object3D, type BufferGeometry, type Material, type Scene } from 'three';
import { applyInstanceFade, INSTANCE_OPACITY_ATTR } from '@arena/visuals';
import { facingToRotationY } from './coords';

/** One mesh of an instanced figure: shared geometry and material, a local transform inside the unit. */
export interface InstancedPart {
  readonly geometry: BufferGeometry;
  readonly material: Material;
  /** Local transform inside the unit (sim facing 0 points the unit's local +x). */
  readonly local: Matrix4;
  /** Fades with the unit (per-instance `INSTANCE_OPACITY_ATTR`, the material must be `makeInstanceFadeable`). */
  readonly fades: boolean;
  /** Initial per-instance colour (allocates `instanceColor`); absent: no per-instance colour. */
  readonly color?: Color;
}

/** Builds a part's local transform. */
export function localMatrix(build: (o: Object3D) => void): Matrix4 {
  const o = new Object3D();
  build(o);
  o.updateMatrix();
  return o.matrix.clone();
}

const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/**
 * The slot pool behind every instanced unit view (rings, placeholder bodies): each unit is one slot across
 * one `InstancedMesh` per part, so draw calls are the part count for any number of units. Freed slots are
 * reused; capacity doubles by reallocating when exceeded. Each mesh owns a clone of its part's geometry
 * (the opacity attribute lives on it); geometry and materials of the parts are shared and never disposed here.
 */
export class InstancedParts {
  private meshes: InstancedMesh[] = [];
  private capacity: number;
  private readonly slots = new Map<string, number>();
  private readonly free: number[] = [];
  /** One past the highest slot ever used; the meshes draw `[0, highWater)`. */
  private highWater = 0;
  /** 1 while the slot shows (posed since its last hide/add). */
  private shown: Uint8Array;
  private readonly unit = new Object3D();
  private readonly composed = new Matrix4();

  constructor(
    private readonly scene: Scene,
    private readonly parts: readonly InstancedPart[],
    capacity: number,
  ) {
    this.capacity = Math.max(1, capacity);
    this.shown = new Uint8Array(this.capacity);
    this.meshes = this.allocate(this.capacity);
  }

  get drawCalls(): number {
    return this.parts.length;
  }

  get count(): number {
    return this.slots.size;
  }

  has(id: string): boolean {
    return this.slots.has(id);
  }

  slotOf(id: string): number {
    return this.slots.get(id) ?? -1;
  }

  isShown(id: string): boolean {
    const slot = this.slots.get(id);
    return slot !== undefined && this.shown[slot] === 1;
  }

  /** Takes a slot (hidden until posed, opaque). Re-adding an id frees its old slot first. */
  add(id: string): number {
    if (this.slots.has(id)) this.remove(id);
    const slot = this.free.pop() ?? this.highWater++;
    while (slot >= this.capacity) this.grow();
    this.slots.set(id, slot);
    for (const m of this.meshes) {
      m.setMatrixAt(slot, HIDDEN);
      m.count = this.highWater;
    }
    this.shown[slot] = 0;
    this.writeOpacity(slot, 1);
    return slot;
  }

  remove(id: string): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.slots.delete(id);
    this.free.push(slot);
    this.shown[slot] = 0;
    for (const m of this.meshes) m.setMatrixAt(slot, HIDDEN);
  }

  hide(id: string): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.shown[slot] = 0;
    for (const m of this.meshes) m.setMatrixAt(slot, HIDDEN);
  }

  /** Sim position and facing to the world pose of every part (sim (x, y) is world (x, 0, y)). */
  setPose(id: string, x: number, y: number, facing: number): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.unit.position.set(x, 0, y);
    this.unit.rotation.set(0, facingToRotationY(facing), 0);
    this.unit.updateMatrix();
    for (let i = 0; i < this.parts.length; i++) {
      this.composed.multiplyMatrices(this.unit.matrix, this.parts[i]!.local);
      this.meshes[i]!.setMatrixAt(slot, this.composed);
    }
    this.shown[slot] = 1;
  }

  /** Per-instance colour of one part (a part declared with `color`). */
  setColor(id: string, part: number, color: Color): void {
    const slot = this.slots.get(id);
    if (slot !== undefined) this.meshes[part]?.setColorAt(slot, color);
  }

  /** Opacity in [0, 1] of the fading parts. */
  setOpacity(id: string, opacity: number): void {
    const slot = this.slots.get(id);
    if (slot !== undefined) this.writeOpacity(slot, opacity);
  }

  /** Uploads this frame's poses, colours and opacities. */
  commit(): void {
    for (const m of this.meshes) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      const opacity = m.geometry.getAttribute(INSTANCE_OPACITY_ATTR);
      if (opacity) opacity.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const m of this.meshes) this.release(m);
    this.meshes = [];
    this.slots.clear();
    this.free.length = 0;
    this.highWater = 0;
  }

  private writeOpacity(slot: number, opacity: number): void {
    for (let i = 0; i < this.parts.length; i++) {
      if (!this.parts[i]!.fades) continue;
      applyInstanceFade(this.meshes[i]!.geometry.getAttribute(INSTANCE_OPACITY_ATTR) as InstancedBufferAttribute, slot, opacity);
    }
  }

  private allocate(capacity: number): InstancedMesh[] {
    return this.parts.map((p) => {
      const geometry = p.geometry.clone();
      if (p.fades) geometry.setAttribute(INSTANCE_OPACITY_ATTR, new InstancedBufferAttribute(new Float32Array(capacity).fill(1), 1));
      const m = new InstancedMesh(geometry, p.material, capacity);
      m.frustumCulled = false; // instances span the whole arena; the shared bounds would be wrong
      m.count = this.highWater;
      if (p.color) m.setColorAt(0, p.color); // allocates instanceColor
      this.scene.add(m);
      return m;
    });
  }

  /** Removes a mesh from the scene and frees its GPU buffers and its own geometry clone (materials are shared). */
  private release(m: InstancedMesh): void {
    this.scene.remove(m);
    m.dispose();
    m.geometry.dispose();
  }

  private grow(): void {
    const old = this.meshes;
    this.capacity *= 2;
    const shown = new Uint8Array(this.capacity);
    shown.set(this.shown);
    this.shown = shown;
    this.meshes = this.allocate(this.capacity);
    old.forEach((o, i) => {
      const m = this.meshes[i]!;
      m.instanceMatrix.array.set(o.instanceMatrix.array);
      if (o.instanceColor && m.instanceColor) m.instanceColor.array.set(o.instanceColor.array);
      const from = o.geometry.getAttribute(INSTANCE_OPACITY_ATTR);
      const to = m.geometry.getAttribute(INSTANCE_OPACITY_ATTR);
      if (from && to) (to.array as Float32Array).set(from.array as Float32Array);
      this.release(o);
    });
  }
}
