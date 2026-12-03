import { CapsuleGeometry, Color, ConeGeometry, MeshLambertMaterial, SphereGeometry, type Scene } from 'three';
import { makeInstanceFadeable } from '@arena/visuals';
import type { BodyViews } from './bodyViews';
import { InstancedParts, localMatrix, type InstancedPart } from './InstancedParts';
import type { UnitStyle } from './RingBatch';
import { unitLook } from './unitLooks';

// Shared by every PlaceholderBodies (geometry/materials are never disposed per unit).
const PARTS: readonly InstancedPart[] = [
  // Body: white, tinted per instance by the unit's visual (unitLooks).
  {
    geometry: new CapsuleGeometry(0.35, 0.5, 4, 12),
    material: makeInstanceFadeable(new MeshLambertMaterial({ color: 0xffffff })),
    local: localMatrix((o) => o.position.set(0, 0.6, 0)),
    fades: true,
    color: new Color(unitLook(undefined).body),
  },
  { geometry: new SphereGeometry(0.22, 16, 12), material: makeInstanceFadeable(new MeshLambertMaterial({ color: 0xcfd2d7 })), local: localMatrix((o) => o.position.set(0, 1.22, 0)), fades: true },
  {
    geometry: new ConeGeometry(0.12, 0.3, 10),
    material: makeInstanceFadeable(new MeshLambertMaterial({ color: 0x6c7078 })),
    local: localMatrix((o) => {
      o.rotation.z = -Math.PI / 2; // cone tip along +x
      o.position.set(0.38, 0.75, 0);
    }),
    fades: true,
  },
];
const BODY = 0;

/**
 * The grey-box figurine (capsule body, head, nose along +x), drawn for every unit whose visual is a
 * placeholder, and for a skinned one until its model has loaded. 3 `InstancedMesh`es, so 3 draw calls for
 * any number of units. Per instance: the body tint (the unit's visual, `unitLooks`) and an opacity on every
 * part (untargetable units fade with the shared hashed-alpha helper). No animation.
 */
export class PlaceholderBodies implements BodyViews {
  private readonly parts: InstancedParts;
  private readonly tint = new Color();

  constructor(scene: Scene, capacity: number) {
    this.parts = new InstancedParts(scene, PARTS, capacity);
  }

  get drawCalls(): number {
    return this.parts.drawCalls;
  }

  get count(): number {
    return this.parts.count;
  }

  has(id: string): boolean {
    return this.parts.has(id);
  }

  slotOf(id: string): number {
    return this.parts.slotOf(id);
  }

  /** Adds a unit tinted by its visual id (unknown or absent: the default look). The ring is not part of the body. */
  add(id: string, visualId: string | undefined, _style: UnitStyle): void {
    this.parts.add(id);
    this.parts.setColor(id, BODY, this.tint.setHex(unitLook(visualId).body));
  }

  remove(id: string): void {
    this.parts.remove(id);
  }

  setPose(id: string, x: number, y: number, facing: number): void {
    this.parts.setPose(id, x, y, facing);
  }

  hide(id: string): void {
    this.parts.hide(id);
  }

  setOpacity(id: string, opacity: number): void {
    this.parts.setOpacity(id, opacity);
  }

  setAnim(): void {
    // The figurine does not animate.
  }

  update(): void {
    this.parts.commit();
  }

  dispose(): void {
    this.parts.dispose();
  }
}
