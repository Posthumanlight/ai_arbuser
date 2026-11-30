import { InstancedMesh, Matrix4, MeshBasicMaterial, SphereGeometry, Vector3, Quaternion, type Scene } from 'three';

const HIDDEN = new Matrix4().makeScale(0, 0, 0);
/** Flight height above the ground (roughly chest height of the placeholder units). */
const FLIGHT_Y = 0.8;
// Shared by every ProjectileInstances; unlit and bright, like an energy bolt.
const GEOMETRY = new SphereGeometry(1, 12, 8);
const MATERIAL = new MeshBasicMaterial({ color: 0x8fe3ff });

/**
 * Every projectile is one instance of one emissive sphere (`drawCalls` 1 for any count), scaled by its
 * radius. Freed slots are reused; capacity doubles when exceeded. Placeholder look until VFX exist.
 */
export class ProjectileInstances {
  readonly drawCalls = 1;
  private mesh: InstancedMesh;
  private cap: number;
  private readonly slots = new Map<string, number>();
  private readonly radius = new Map<string, number>();
  private readonly free: number[] = [];
  private highWater = 0;
  private readonly m = new Matrix4();
  private readonly pos = new Vector3();
  private readonly rot = new Quaternion();
  private readonly scale = new Vector3();

  constructor(
    private readonly scene: Scene,
    capacity: number,
  ) {
    this.cap = Math.max(1, capacity);
    this.mesh = this.allocate(this.cap);
  }

  get count(): number {
    return this.slots.size;
  }

  get capacity(): number {
    return this.cap;
  }

  add(id: string, radius: number): void {
    if (this.slots.has(id)) this.remove(id);
    const slot = this.free.pop() ?? this.highWater++;
    while (slot >= this.cap) this.grow();
    this.slots.set(id, slot);
    this.radius.set(id, radius);
    this.mesh.setMatrixAt(slot, HIDDEN);
    this.mesh.count = this.highWater;
  }

  remove(id: string): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    this.slots.delete(id);
    this.radius.delete(id);
    this.free.push(slot);
    this.mesh.setMatrixAt(slot, HIDDEN);
  }

  /** Sim position (x, y) → world (x, FLIGHT_Y, y). */
  setPose(id: string, x: number, y: number): void {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    const r = this.radius.get(id) ?? 0.3;
    this.m.compose(this.pos.set(x, FLIGHT_Y, y), this.rot, this.scale.set(r, r, r));
    this.mesh.setMatrixAt(slot, this.m);
  }

  commit(): void {
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.dispose();
    this.slots.clear();
  }

  private allocate(capacity: number): InstancedMesh {
    const mesh = new InstancedMesh(GEOMETRY, MATERIAL, capacity);
    mesh.frustumCulled = false;
    mesh.count = this.highWater;
    this.scene.add(mesh);
    return mesh;
  }

  private grow(): void {
    const old = this.mesh;
    this.cap *= 2;
    this.mesh = this.allocate(this.cap);
    this.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    this.scene.remove(old);
    old.dispose();
  }
}
