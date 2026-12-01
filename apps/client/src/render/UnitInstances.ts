import {
  CapsuleGeometry,
  Color,
  ConeGeometry,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Object3D,
  RingGeometry,
  SphereGeometry,
  type BufferGeometry,
  type Material,
  type Scene,
} from 'three';
import { facingToRotationY } from './coords';

export type UnitStyle = 'own' | 'ally' | 'enemy';

/** Own / ally / enemy colours (ground rings, HP bar fills). */
export const STYLE_COLORS: Readonly<Record<UnitStyle, Color>> = {
  own: new Color(0x4aa3ff),
  ally: new Color(0x9aa0a8),
  enemy: new Color(0xe0524a),
};

interface Part {
  readonly geometry: BufferGeometry;
  readonly material: Material;
  /** Local transform inside the unit (body, head, nose along +x, flat ground ring). */
  readonly local: Matrix4;
}

const local = (build: (o: Object3D) => void): Matrix4 => {
  const o = new Object3D();
  build(o);
  o.updateMatrix();
  return o.matrix.clone();
};

// Shared by every UnitInstances (geometry/materials are never disposed per unit).
const PARTS: readonly Part[] = [
  { geometry: new CapsuleGeometry(0.35, 0.5, 4, 12), material: new MeshLambertMaterial({ color: 0xb5b9c0 }), local: local((o) => o.position.set(0, 0.6, 0)) },
  { geometry: new SphereGeometry(0.22, 16, 12), material: new MeshLambertMaterial({ color: 0xcfd2d7 }), local: local((o) => o.position.set(0, 1.22, 0)) },
  {
    geometry: new ConeGeometry(0.12, 0.3, 10),
    material: new MeshLambertMaterial({ color: 0x6c7078 }),
    local: local((o) => {
      o.rotation.z = -Math.PI / 2; // cone tip along +x
      o.position.set(0.38, 0.75, 0);
    }),
  },
  {
    geometry: new RingGeometry(0.55, 0.68, 32),
    material: new MeshLambertMaterial({ color: 0xffffff }), // tinted per instance
    local: local((o) => {
      o.rotation.x = -Math.PI / 2;
      o.position.set(0, 0.02, 0);
    }),
  },
];
const RING = PARTS.length - 1;
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/**
 * Every unit is one slot across 4 InstancedMeshes (body, head, nose, ring), so `drawCalls` is 4 for any
 * number of units. Freed slots are reused; capacity doubles by reallocating when exceeded.
 * Placeholder look, replaced by packages/visuals (skinned models, ADR 0012) in the animation milestone.
 */
export class UnitInstances {
  readonly drawCalls = PARTS.length;
  private meshes: InstancedMesh[] = [];
  private capacity: number;
  private readonly slots = new Map<string, number>();
  private readonly free: number[] = [];
  /** One past the highest slot ever used; the instanced meshes draw `[0, highWater)`. */
  private highWater = 0;
  private readonly unit = new Object3D();
  private readonly composed = new Matrix4();

  constructor(private readonly scene: Scene, capacity: number) {
    this.capacity = Math.max(1, capacity);
    this.meshes = this.allocate(this.capacity);
  }

  /** Number of live units. */
  get count(): number {
    return this.slots.size;
  }

  slotOf(id: string): number {
    return this.slots.get(id) ?? -1;
  }

  add(id: string, style: UnitStyle): void {
    if (this.slots.has(id)) this.remove(id);
    const slot = this.free.pop() ?? this.highWater++;
    while (slot >= this.capacity) this.grow();
    this.slots.set(id, slot);
    for (const m of this.meshes) {
      m.setMatrixAt(slot, HIDDEN);
      m.count = this.highWater;
    }
    this.meshes[RING]!.setColorAt(slot, STYLE_COLORS[style]);
  }

  setStyle(id: string, style: UnitStyle): void {
    const slot = this.slots.get(id);
    if (slot !== undefined) this.meshes[RING]!.setColorAt(slot, STYLE_COLORS[style]);
  }

  remove(id: string): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.slots.delete(id);
    this.free.push(slot);
    for (const m of this.meshes) m.setMatrixAt(slot, HIDDEN);
  }

  /** Hides the unit until its next setPose (dead heroes waiting to respawn). */
  hide(id: string): void {
    const slot = this.slots.get(id);
    if (slot !== undefined) for (const m of this.meshes) m.setMatrixAt(slot, HIDDEN);
  }

  /** Sim position and facing to world pose (sim (x, y) is world (x, 0, y)). */
  setPose(id: string, x: number, y: number, facing: number): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.unit.position.set(x, 0, y);
    this.unit.rotation.set(0, facingToRotationY(facing), 0);
    this.unit.updateMatrix();
    for (let i = 0; i < PARTS.length; i++) {
      this.composed.multiplyMatrices(this.unit.matrix, PARTS[i]!.local);
      this.meshes[i]!.setMatrixAt(slot, this.composed);
    }
  }

  /** Uploads this frame's poses to the GPU. */
  commit(): void {
    for (const m of this.meshes) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const m of this.meshes) {
      this.scene.remove(m);
      m.dispose();
    }
    this.meshes = [];
    this.slots.clear();
  }

  private allocate(capacity: number): InstancedMesh[] {
    return PARTS.map((p, i) => {
      const m = new InstancedMesh(p.geometry, p.material, capacity);
      m.frustumCulled = false; // instances span the whole arena; the shared bounds would be wrong
      m.count = this.highWater;
      if (i === RING) m.setColorAt(0, STYLE_COLORS.ally); // allocates instanceColor
      this.scene.add(m);
      return m;
    });
  }

  private grow(): void {
    const old = this.meshes;
    this.capacity *= 2;
    this.meshes = this.allocate(this.capacity);
    old.forEach((o, i) => {
      const m = this.meshes[i]!;
      m.instanceMatrix.array.set(o.instanceMatrix.array);
      if (o.instanceColor && m.instanceColor) m.instanceColor.array.set(o.instanceColor.array);
      this.scene.remove(o);
      o.dispose();
    });
  }
}
