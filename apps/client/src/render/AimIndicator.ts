import { Mesh, MeshBasicMaterial, PlaneGeometry, type Scene } from 'three';

const WIDTH = 0.6;
const AIM_COLOR = 0x8fe3ff;
const CANCEL_COLOR = 0xe0524a;

/**
 * Ground line showing where a dragged skillshot will fly: one reusable flat mesh from the hero along the
 * aim direction for the ability's range. Turns red over the cancel zone.
 */
export class AimIndicator {
  private readonly material = new MeshBasicMaterial({ color: AIM_COLOR, transparent: true, opacity: 0.35, depthWrite: false });
  private readonly mesh: Mesh;

  constructor(private readonly scene: Scene) {
    const geometry = new PlaneGeometry(1, WIDTH);
    geometry.translate(0.5, 0, 0); // starts at the hero, extends along +x
    geometry.rotateX(-Math.PI / 2); // lie flat on the ground (sim y → world z)
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.position.y = 0.03;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** From sim (x, y) along the unit direction (dirX, dirY) for `length`. */
  show(x: number, y: number, dirX: number, dirY: number, length: number, cancel: boolean): void {
    this.mesh.position.set(x, 0.03, y);
    this.mesh.rotation.set(0, -Math.atan2(dirY, dirX), 0);
    this.mesh.scale.set(length, 1, 1);
    this.material.color.setHex(cancel ? CANCEL_COLOR : AIM_COLOR);
    this.mesh.visible = true;
  }

  hide(): void {
    this.mesh.visible = false;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
