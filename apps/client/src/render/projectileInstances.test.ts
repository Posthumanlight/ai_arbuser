import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { ProjectileInstances } from './ProjectileInstances';

describe('ProjectileInstances', () => {
  it('reuses slots and draws in 1 call for any count', () => {
    const scene = new Scene();
    const p = new ProjectileInstances(scene, 2);
    expect(p.drawCalls).toBe(1);
    let peak = 0;
    for (let i = 0; i < 50; i++) {
      p.add(`b${i}`, 0.3);
      p.setPose(`b${i}`, i, 0);
      if (i >= 3) p.remove(`b${i - 3}`);
      peak = Math.max(peak, p.count);
    }
    p.commit();
    expect(p.count).toBe(3);
    expect(p.capacity).toBeLessThanOrEqual(2 * Math.max(peak, 2));
    expect(scene.children.length).toBe(1);
    p.dispose();
    expect(scene.children.length).toBe(0);
  });
});
