import { Color, InstancedMesh, Matrix4, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { RingBatch, STYLE_COLORS } from './RingBatch';

const ringsOf = (scene: Scene) => scene.children.filter((c): c is InstancedMesh => c instanceof InstancedMesh);
const colorAt = (scene: Scene, slot: number) => {
  const c = new Color();
  ringsOf(scene)[0]!.getColorAt(slot, c);
  return c.getHex();
};
const scaleAt = (scene: Scene, slot: number) => {
  const m = new Matrix4();
  ringsOf(scene)[0]!.getMatrixAt(slot, m);
  return m.getMaxScaleOnAxis();
};

describe('RingBatch', () => {
  it('one instanced draw call for every ring, coloured by style, slots reused and grown', () => {
    const scene = new Scene();
    const r = new RingBatch(scene, 2);
    expect(r.drawCalls).toBe(1);
    r.add('a', 'own');
    r.add('b', 'enemy');
    expect(colorAt(scene, r.slotOf('a'))).toBe(STYLE_COLORS.own.getHex());
    expect(colorAt(scene, r.slotOf('b'))).toBe(STYLE_COLORS.enemy.getHex());
    r.setStyle('b', 'ally');
    expect(colorAt(scene, r.slotOf('b'))).toBe(STYLE_COLORS.ally.getHex());
    r.remove('a');
    r.add('c', 'enemy');
    expect(r.slotOf('c')).toBe(0); // a's freed slot
    for (let i = 0; i < 10; i++) r.add(`x${i}`, 'ally');
    r.commit();
    expect(r.count).toBe(12);
    expect(ringsOf(scene)).toHaveLength(1);
    expect(colorAt(scene, r.slotOf('b'))).toBe(STYLE_COLORS.ally.getHex()); // kept across the growth
    r.dispose();
    expect(ringsOf(scene)).toHaveLength(0);
  });

  it('a ring is hidden until posed, hides on demand and shows again on the next pose', () => {
    const scene = new Scene();
    const r = new RingBatch(scene, 2);
    r.add('a', 'own');
    expect(r.isShown('a')).toBe(false);
    expect(scaleAt(scene, r.slotOf('a'))).toBe(0);
    r.setPose('a', 3, 4);
    expect(r.isShown('a')).toBe(true);
    expect(scaleAt(scene, r.slotOf('a'))).toBeGreaterThan(0);
    r.hide('a');
    expect(r.isShown('a')).toBe(false);
    expect(scaleAt(scene, r.slotOf('a'))).toBe(0);
    r.setPose('a', 3, 4);
    expect(r.isShown('a')).toBe(true);
    r.dispose();
  });
});
