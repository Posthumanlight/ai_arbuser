import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { UnitInstances } from './UnitInstances';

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
});
