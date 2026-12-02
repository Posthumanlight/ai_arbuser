import {
  CapsuleGeometry,
  Color,
  ConeGeometry,
  InstancedBufferAttribute,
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
import { unitLook } from './unitLooks';

export type UnitStyle = 'own' | 'ally' | 'enemy';

/** Own / ally / enemy colours (ground rings, HP bar fills). */
export const STYLE_COLORS: Readonly<Record<UnitStyle, Color>> = {
  own: new Color(0x4aa3ff),
  ally: new Color(0x9aa0a8),
  enemy: new Color(0xe0524a),
};

/** Opacity of an untargetable unit (m7-innae: R shows as 50% transparency). */
export const UNTARGETABLE_OPACITY = 0.5;

interface Part {
  readonly geometry: BufferGeometry;
  readonly material: Material;
  /** Local transform inside the unit (body, head, nose along +x, flat ground ring). */
  readonly local: Matrix4;
  /** Fades with the unit (per-instance `instanceOpacity`); the ground ring stays solid and readable. */
  readonly fades: boolean;
}

/** Per-instance opacity attribute (one float per instance) read by `fadeable` materials. */
const OPACITY_ATTR = 'instanceOpacity';

/**
 * A material whose alpha is multiplied by the per-instance `instanceOpacity` attribute, drawn with hashed
 * alpha (a stable stipple in object space): every unit stays in the opaque pass with correct depth, so a
 * faded unit inside a crowd hides nothing behind it and no draw call or sorting is added. Opacity 1 is
 * never discarded.
 */
function fadeable(material: MeshLambertMaterial): MeshLambertMaterial {
  material.alphaHash = true;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float ${OPACITY_ATTR};\nvarying float vInstanceOpacity;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvInstanceOpacity = ${OPACITY_ATTR};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vInstanceOpacity;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vInstanceOpacity;');
  };
  material.customProgramCacheKey = () => 'unit-instance-opacity';
  return material;
}

const local = (build: (o: Object3D) => void): Matrix4 => {
  const o = new Object3D();
  build(o);
  o.updateMatrix();
  return o.matrix.clone();
};

// Shared by every UnitInstances (geometry/materials are never disposed per unit).
const PARTS: readonly Part[] = [
  // Body: white, tinted per instance by the unit's visual (unitLooks).
  { geometry: new CapsuleGeometry(0.35, 0.5, 4, 12), material: fadeable(new MeshLambertMaterial({ color: 0xffffff })), local: local((o) => o.position.set(0, 0.6, 0)), fades: true },
  { geometry: new SphereGeometry(0.22, 16, 12), material: fadeable(new MeshLambertMaterial({ color: 0xcfd2d7 })), local: local((o) => o.position.set(0, 1.22, 0)), fades: true },
  {
    geometry: new ConeGeometry(0.12, 0.3, 10),
    material: fadeable(new MeshLambertMaterial({ color: 0x6c7078 })),
    local: local((o) => {
      o.rotation.z = -Math.PI / 2; // cone tip along +x
      o.position.set(0.38, 0.75, 0);
    }),
    fades: true,
  },
  {
    geometry: new RingGeometry(0.55, 0.68, 32),
    material: new MeshLambertMaterial({ color: 0xffffff }), // tinted per instance
    local: local((o) => {
      o.rotation.x = -Math.PI / 2;
      o.position.set(0, 0.02, 0);
    }),
    fades: false,
  },
];
const BODY = 0;
const RING = PARTS.length - 1;
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/**
 * Every unit is one slot across 4 InstancedMeshes (body, head, nose, ring), so `drawCalls` is 4 for any
 * number of units. Per instance: the ring colour (own/ally/enemy), the body tint (the unit's visual, from
 * the client visual table `unitLooks`) and an opacity on the body parts (untargetable units fade). Freed
 * slots are reused; capacity doubles by reallocating when exceeded. Each mesh owns a clone of its part's
 * geometry (the opacity attribute lives on it). Placeholder look, replaced by packages/visuals (skinned
 * models, ADR 0012) in the animation milestone.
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
  private readonly tint = new Color();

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

  /** Adds a unit with its ring style and its visual id (the body tint; unknown or absent: the default look). */
  add(id: string, style: UnitStyle, visualId?: string): void {
    if (this.slots.has(id)) this.remove(id);
    const slot = this.free.pop() ?? this.highWater++;
    while (slot >= this.capacity) this.grow();
    this.slots.set(id, slot);
    for (const m of this.meshes) {
      m.setMatrixAt(slot, HIDDEN);
      m.count = this.highWater;
    }
    this.meshes[RING]!.setColorAt(slot, STYLE_COLORS[style]);
    this.meshes[BODY]!.setColorAt(slot, this.tint.setHex(unitLook(visualId).body));
    this.writeOpacity(slot, 1);
  }

  /** Re-tints the body for a visual id (e.g. the `visual` component arrived after the unit). */
  setVisual(id: string, visualId: string | undefined): void {
    const slot = this.slots.get(id);
    if (slot !== undefined) this.meshes[BODY]!.setColorAt(slot, this.tint.setHex(unitLook(visualId).body));
  }

  /** Body opacity in [0, 1] (UNTARGETABLE_OPACITY while untargetable); the ring stays solid. */
  setOpacity(id: string, opacity: number): void {
    const slot = this.slots.get(id);
    if (slot !== undefined) this.writeOpacity(slot, opacity);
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

  /** Uploads this frame's poses (and colours, opacities) to the GPU. */
  commit(): void {
    for (const m of this.meshes) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      const opacity = m.geometry.getAttribute(OPACITY_ATTR);
      if (opacity) opacity.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const m of this.meshes) this.release(m);
    this.meshes = [];
    this.slots.clear();
  }

  private writeOpacity(slot: number, opacity: number): void {
    const v = Math.min(1, Math.max(0, opacity));
    PARTS.forEach((p, i) => {
      if (p.fades) (this.meshes[i]!.geometry.getAttribute(OPACITY_ATTR) as InstancedBufferAttribute).setX(slot, v);
    });
  }

  private allocate(capacity: number): InstancedMesh[] {
    return PARTS.map((p, i) => {
      const geometry = p.geometry.clone();
      if (p.fades) geometry.setAttribute(OPACITY_ATTR, new InstancedBufferAttribute(new Float32Array(capacity).fill(1), 1));
      const m = new InstancedMesh(geometry, p.material, capacity);
      m.frustumCulled = false; // instances span the whole arena; the shared bounds would be wrong
      m.count = this.highWater;
      if (i === RING) m.setColorAt(0, STYLE_COLORS.ally); // allocates instanceColor
      if (i === BODY) m.setColorAt(0, this.tint.setHex(unitLook(undefined).body));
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
    this.meshes = this.allocate(this.capacity);
    old.forEach((o, i) => {
      const m = this.meshes[i]!;
      m.instanceMatrix.array.set(o.instanceMatrix.array);
      if (o.instanceColor && m.instanceColor) m.instanceColor.array.set(o.instanceColor.array);
      const from = o.geometry.getAttribute(OPACITY_ATTR);
      const to = m.geometry.getAttribute(OPACITY_ATTR);
      if (from && to) (to.array as Float32Array).set(from.array as Float32Array);
      this.release(o);
    });
  }
}
