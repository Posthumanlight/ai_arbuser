import { Color, MeshLambertMaterial, RingGeometry, type Scene } from 'three';
import { InstancedParts, localMatrix, type InstancedPart } from './InstancedParts';

export type UnitStyle = 'own' | 'ally' | 'enemy';

/** Own / ally / enemy colours (ground rings, HP bar fills). */
export const STYLE_COLORS: Readonly<Record<UnitStyle, Color>> = {
  own: new Color(0x4aa3ff),
  ally: new Color(0x9aa0a8),
  enemy: new Color(0xe0524a),
};

// Shared by every RingBatch (never disposed per unit). The ring stays solid and readable when its unit fades.
const RING: InstancedPart = {
  geometry: new RingGeometry(0.55, 0.68, 32),
  material: new MeshLambertMaterial({ color: 0xffffff }), // tinted per instance
  local: localMatrix((o) => {
    o.rotation.x = -Math.PI / 2;
    o.position.set(0, 0.02, 0);
  }),
  fades: false,
  color: STYLE_COLORS.ally,
};

/**
 * The team-coloured ground ring of every unit, whatever its body (placeholder or skinned): one
 * `InstancedMesh`, so 1 draw call for any number of units.
 */
export class RingBatch {
  private readonly parts: InstancedParts;

  constructor(scene: Scene, capacity: number) {
    this.parts = new InstancedParts(scene, [RING], capacity);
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

  isShown(id: string): boolean {
    return this.parts.isShown(id);
  }

  add(id: string, style: UnitStyle): void {
    this.parts.add(id);
    this.parts.setColor(id, 0, STYLE_COLORS[style]);
  }

  setStyle(id: string, style: UnitStyle): void {
    this.parts.setColor(id, 0, STYLE_COLORS[style]);
  }

  setPose(id: string, x: number, y: number): void {
    this.parts.setPose(id, x, y, 0);
  }

  hide(id: string): void {
    this.parts.hide(id);
  }

  remove(id: string): void {
    this.parts.remove(id);
  }

  commit(): void {
    this.parts.commit();
  }

  dispose(): void {
    this.parts.dispose();
  }
}
