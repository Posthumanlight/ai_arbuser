import { Color, InstancedMesh, Scene, type InstancedBufferAttribute } from 'three';
import { describe, expect, it } from 'vitest';
import { UNIT_DEFS, visualDef } from '@arena/shared';
import { PlaceholderBodies } from './PlaceholderBodies';
import { UNTARGETABLE_OPACITY } from './bodyViews';
import { DEFAULT_LOOK, unitLook } from './unitLooks';

const meshesOf = (scene: Scene) => scene.children.filter((c): c is InstancedMesh => c instanceof InstancedMesh);
const opacityOf = (m: InstancedMesh, slot: number) => (m.geometry.getAttribute('instanceOpacity') as InstancedBufferAttribute).getX(slot);
const bodyColor = (scene: Scene, slot: number) => {
  const c = new Color();
  meshesOf(scene)[0]!.getColorAt(slot, c);
  return c.getHex();
};

describe('PlaceholderBodies (the instanced grey-box body: capsule, head, nose)', () => {
  it('reuses freed slots and drawCalls stays 3 for any number of units', () => {
    const scene = new Scene();
    const u = new PlaceholderBodies(scene, 4);
    expect(u.drawCalls).toBe(3);
    for (const id of ['a', 'b', 'c', 'd']) u.add(id, undefined, 'enemy');
    u.setPose('a', 1, 2, 0);
    u.remove('b');
    u.add('e', undefined, 'own');
    expect(u.count).toBe(4);
    expect(u.slotOf('e')).toBe(1); // b's freed slot
    expect(u.has('b')).toBe(false);
    u.update();
    for (let i = 0; i < 20; i++) u.add(`x${i}`, undefined, 'ally'); // grows past capacity
    u.update();
    expect(u.count).toBe(24);
    expect(meshesOf(scene)).toHaveLength(3);
    expect(u.drawCalls).toBe(3);
    u.dispose();
    expect(meshesOf(scene)).toHaveLength(0);
  });

  it('tints the body per visual (a data table, not a hero check); unknown visuals get the default look', () => {
    const scene = new Scene();
    const u = new PlaceholderBodies(scene, 4);
    u.add('innae', 'placeholder.innae', 'own');
    u.add('dummy', 'placeholder.unit', 'ally');
    u.add('odd', 'no.such.visual', 'enemy');
    u.add('skinned', 'c1_innae', 'own'); // a skinned visual's placeholder wears its placeholderBody
    expect(bodyColor(scene, u.slotOf('innae'))).toBe(unitLook('placeholder.innae').body);
    expect(bodyColor(scene, u.slotOf('dummy'))).toBe(unitLook('placeholder.unit').body);
    expect(bodyColor(scene, u.slotOf('odd'))).toBe(DEFAULT_LOOK.body);
    expect(bodyColor(scene, u.slotOf('skinned'))).toBe(unitLook('c1_innae').body);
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

  it('per-instance opacity: untargetable units fade on every body part; no extra draw call', () => {
    const scene = new Scene();
    const u = new PlaceholderBodies(scene, 2);
    u.add('a', undefined, 'own');
    u.add('b', undefined, 'enemy');
    const parts = meshesOf(scene);
    for (const m of parts) expect(opacityOf(m, u.slotOf('a'))).toBe(1);
    u.setOpacity('a', UNTARGETABLE_OPACITY);
    for (const m of parts) {
      expect(opacityOf(m, u.slotOf('a'))).toBeCloseTo(UNTARGETABLE_OPACITY, 6);
      expect(opacityOf(m, u.slotOf('b'))).toBe(1);
    }
    expect(UNTARGETABLE_OPACITY).toBeGreaterThan(0.3);
    expect(UNTARGETABLE_OPACITY).toBeLessThan(0.7);
    // Growing keeps colours and opacity; a re-added slot starts opaque.
    for (let i = 0; i < 5; i++) u.add(`x${i}`, 'placeholder.innae', 'ally');
    expect(meshesOf(scene)).toHaveLength(3);
    expect(opacityOf(meshesOf(scene)[0]!, u.slotOf('a'))).toBeCloseTo(UNTARGETABLE_OPACITY, 6);
    expect(bodyColor(scene, u.slotOf('x4'))).toBe(unitLook('placeholder.innae').body);
    u.remove('a');
    u.add('c', undefined, 'ally');
    expect(opacityOf(meshesOf(scene)[0]!, u.slotOf('c'))).toBe(1);
    expect(u.drawCalls).toBe(3);
    u.dispose();
  });
});
