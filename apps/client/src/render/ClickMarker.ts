import { Mesh, MeshBasicMaterial, RingGeometry, type Scene, type Vector3 } from 'three';

const LIFETIME_S = 0.45;

/** Short expanding ring where the player clicked/tapped to move. */
export class ClickMarker {
  private readonly mesh: Mesh;
  private readonly material = new MeshBasicMaterial({ color: 0x4aa3ff, transparent: true });
  private age = LIFETIME_S;

  constructor(scene: Scene) {
    this.mesh = new Mesh(new RingGeometry(0.3, 0.42, 32), this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  show(at: Vector3): void {
    this.mesh.position.set(at.x, 0.03, at.z);
    this.age = 0;
    this.mesh.visible = true;
  }

  update(dtSeconds: number): void {
    if (this.age >= LIFETIME_S) {
      this.mesh.visible = false;
      return;
    }
    this.age += dtSeconds;
    const k = Math.min(1, this.age / LIFETIME_S);
    this.mesh.scale.setScalar(1 + k);
    this.material.opacity = 1 - k;
  }
}
