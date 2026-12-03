import { Color, Scene, type InstancedBufferAttribute, type InstancedMesh } from 'three';
import { describe, expect, it } from 'vitest';
import { UNIT_DEFS, visualDef } from '@arena/shared';
import { UNTARGETABLE_OPACITY, UnitInstances } from './UnitInstances';
import { DEFAULT_LOOK, unitLook } from './unitLooks';

const meshesOf = (scene: Scene) => scene.children as InstancedMesh[];
const opacityOf = (m: InstancedMesh, slot: number) => (m.geometry.getAttribute('instanceOpacity') as InstancedBufferAttribute).getX(slot);
const bodyColor = (scene: Scene, slot: number) => {
  const c = new Color();
  meshesOf(scene)[0]!.getColorAt(slot, c);
  return c.getHex();
};

describe('UnitInstances', () => {
  it('reuses freed slots and drawCalls stays 4', () => {
    const scene = new Scene();
    const u = new UnitInstances(scene, 4);
    expect(u.drawCalls).toBe(4);
    for (const id of ['a', 'b', 'c', 'd']) u.add(id, 'enemy');
    u.setPose('a', 1, 2, 0);
    u.remove('b');
    u.add('e', 'own');
    expect(u.count).toBe(4);
    expect(u.slotOf('e')).toBe(1); // b's freed slot
    u.commit();
    expect(u.drawCalls).toBe(4);
    for (let i = 0; i < 20; i++) u.add(`x${i}`, 'ally'); // grows past capacity
    u.commit();
    expect(u.count).toBe(24);
    expect(u.drawCalls).toBe(4);
    u.dispose();
  });

  it('tints the body per visual (a data table, not a hero check); unknown visuals get the default look', () => {
    const scene = new Scene();
    const u = new UnitInstances(scene, 4);
    u.add('innae', 'own', 'placeholder.innae');
    u.add('dummy', 'ally', 'placeholder.unit');
    u.add('odd', 'enemy', 'no.such.visual');
    expect(bodyColor(scene, u.slotOf('innae'))).toBe(unitLook('placeholder.innae').body);
    expect(bodyColor(scene, u.slotOf('dummy'))).toBe(unitLook('placeholder.unit').body);
    expect(bodyColor(scene, u.slotOf('odd'))).toBe(DEFAULT_LOOK.body);
    expect(unitLook('placeholder.innae').body).not.toBe(unitLook('placeholder.unit').body);
    u.dispose();
  });

  it('every shipped unit visual has a look, read from VISUAL_DEFS', () => {
    for (const def of UNIT_DEFS) {
      const v = visualDef(def.visual);
      expect(v, def.visual).toBeDefined();
      expect(unitLook(def.visual).body, def.visual).toBe(v!.kind === 'skinned' ? v!.placeholderBody : v!.body);
    }
    const chaser = visualDef('placeholder.chaser');
    expect(chaser?.kind === 'placeholder' && unitLook('placeholder.chaser').body === chaser.body).toBe(true);
  });

  it('per-instance opacity: untargetable units fade on the body parts, the ring stays; no extra draw call', () => {
    const scene = new Scene();
    const u = new UnitInstances(scene, 2);
    u.add('a', 'own');
    u.add('b', 'enemy');
    const [body, head, nose, ring] = meshesOf(scene);
    for (const m of [body!, head!, nose!]) expect(opacityOf(m, u.slotOf('a'))).toBe(1);
    u.setOpacity('a', UNTARGETABLE_OPACITY);
    for (const m of [body!, head!, nose!]) {
      expect(opacityOf(m, u.slotOf('a'))).toBeCloseTo(UNTARGETABLE_OPACITY, 6);
      expect(opacityOf(m, u.slotOf('b'))).toBe(1);
    }
    expect(ring!.geometry.getAttribute('instanceOpacity')).toBeUndefined();
    expect(UNTARGETABLE_OPACITY).toBeGreaterThan(0.3);
    expect(UNTARGETABLE_OPACITY).toBeLessThan(0.7);
    // Growing keeps colours and opacity; a re-added slot starts opaque.
    for (let i = 0; i < 5; i++) u.add(`x${i}`, 'ally', 'placeholder.innae');
    expect(meshesOf(scene)).toHaveLength(4);
    expect(opacityOf(meshesOf(scene)[0]!, u.slotOf('a'))).toBeCloseTo(UNTARGETABLE_OPACITY, 6);
    expect(bodyColor(scene, u.slotOf('x4'))).toBe(unitLook('placeholder.innae').body);
    u.remove('a');
    u.add('c', 'ally');
    expect(opacityOf(meshesOf(scene)[0]!, u.slotOf('c'))).toBe(1);
    expect(u.drawCalls).toBe(4);
    u.dispose();
  });
});
