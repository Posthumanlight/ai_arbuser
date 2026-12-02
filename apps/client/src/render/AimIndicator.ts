import { CircleGeometry, Mesh, MeshBasicMaterial, PlaneGeometry, RingGeometry, type Scene } from 'three';

const WIDTH = 0.6;
const AIM_COLOR = 0x8fe3ff;
const CANCEL_COLOR = 0xe0524a;
/** Inner radius of the unit-radius range ring; scaled by the range, it stays a thin circle (3% of the range). */
const RANGE_RING_INNER = 0.97;
/** Landing marker radius (world units). */
const MARKER_RADIUS = 0.45;
const GROUND_Y = 0.03;

/**
 * Ground aim feedback while a mobile ability button is dragged (controls-ux.md), from the rendered hero:
 * - direction abilities: a line along the aim for the ability's range;
 * - point abilities: the range circle around the hero and a landing marker at the aimed point.
 * Turns red over the cancel zone. Three reusable meshes sharing one material; shown only while aiming.
 */
export class AimIndicator {
  private readonly material = new MeshBasicMaterial({ color: AIM_COLOR, transparent: true, opacity: 0.35, depthWrite: false });
  private readonly line: Mesh;
  private readonly ring: Mesh;
  private readonly marker: Mesh;

  constructor(private readonly scene: Scene) {
    const line = new PlaneGeometry(1, WIDTH);
    line.translate(0.5, 0, 0); // starts at the hero, extends along +x
    line.rotateX(-Math.PI / 2); // lie flat on the ground (sim y → world z)
    const ring = new RingGeometry(RANGE_RING_INNER, 1, 64);
    ring.rotateX(-Math.PI / 2);
    const marker = new CircleGeometry(MARKER_RADIUS, 24);
    marker.rotateX(-Math.PI / 2);
    this.line = this.add(line);
    this.ring = this.add(ring);
    this.marker = this.add(marker);
  }

  /** Direction aim: from sim (x, y) along the unit direction (dirX, dirY) for `length`. */
  show(x: number, y: number, dirX: number, dirY: number, length: number, cancel: boolean): void {
    this.hide();
    this.line.position.set(x, GROUND_Y, y);
    this.line.rotation.set(0, -Math.atan2(dirY, dirX), 0);
    this.line.scale.set(length, 1, 1);
    this.setCancel(cancel);
    this.line.visible = true;
  }

  /** Point aim: the range circle around sim (x, y) and the landing marker at sim (px, py). */
  showPoint(x: number, y: number, range: number, px: number, py: number, cancel: boolean): void {
    this.hide();
    this.ring.position.set(x, GROUND_Y, y);
    this.ring.scale.set(range, 1, range);
    this.marker.position.set(px, GROUND_Y, py);
    this.setCancel(cancel);
    this.ring.visible = true;
    this.marker.visible = true;
  }

  hide(): void {
    this.line.visible = false;
    this.ring.visible = false;
    this.marker.visible = false;
  }

  dispose(): void {
    for (const m of [this.line, this.ring, this.marker]) {
      this.scene.remove(m);
      m.geometry.dispose();
    }
    this.material.dispose();
  }

  private setCancel(cancel: boolean): void {
    this.material.color.setHex(cancel ? CANCEL_COLOR : AIM_COLOR);
  }

  private add(geometry: PlaneGeometry | RingGeometry | CircleGeometry): Mesh {
    const m = new Mesh(geometry, this.material);
    m.visible = false;
    this.scene.add(m);
    return m;
  }
}
