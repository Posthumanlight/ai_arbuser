import { Quaternion, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { barFill } from './barMath';
import { ResourceBars } from './ResourceBars';

describe('barFill', () => {
  it('is cur / max, clamped to [0, 1], and 0 without a usable max', () => {
    expect(barFill(300, 600)).toBe(0.5);
    expect(barFill(700, 600)).toBe(1);
    expect(barFill(-5, 600)).toBe(0);
    expect(barFill(5, 0)).toBe(0);
    expect(barFill(undefined, 600)).toBe(0);
    expect(barFill(300, undefined)).toBe(0);
  });
});

describe('ResourceBars', () => {
  it('reuses freed slots and draws 4 meshes for any count', () => {
    const scene = new Scene();
    const bars = new ResourceBars(scene, 4);
    const q = new Quaternion();
    expect(bars.drawCalls).toBe(4);
    let peak = 0;
    for (let i = 0; i < 200; i++) {
      bars.add(`u${i}`, i % 2 ? 'enemy' : 'own', i % 3 === 0);
      bars.set(`u${i}`, i * 0.1, 0, 0.5, 0.25);
      if (i >= 10) bars.remove(`u${i - 10}`);
      peak = Math.max(peak, bars.count);
    }
    bars.commit(q);
    expect(bars.count).toBe(10);
    expect(bars.capacity).toBeLessThanOrEqual(2 * Math.max(peak, 4));
    expect(bars.drawCalls).toBe(4);
    expect(scene.children.length).toBe(4);
    bars.dispose();
    expect(scene.children.length).toBe(0);
  });
});
