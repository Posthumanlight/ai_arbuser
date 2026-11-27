import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { facingToRotationY, simToWorld, worldToSim } from './coords';

describe('coords', () => {
  it('simToWorld maps sim y to world z on the ground plane', () => {
    expect(simToWorld({ x: 3, y: -7 })).toEqual(new Vector3(3, 0, -7));
  });

  it('worldToSim round-trips', () => {
    const p = { x: -2.5, y: 9.25 };
    expect(worldToSim(simToWorld(p))).toEqual(p);
  });

  it('simToWorld writes into the provided vector', () => {
    const out = new Vector3(1, 1, 1);
    const r = simToWorld({ x: 4, y: 5 }, out);
    expect(r).toBe(out);
    expect(out).toEqual(new Vector3(4, 0, 5));
  });

  it('facingToRotationY points local +x along the sim facing direction', () => {
    const angle = Math.PI / 3;
    const v = new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), facingToRotationY(angle));
    const s = worldToSim(v);
    expect(s.x).toBeCloseTo(Math.cos(angle), 9);
    expect(s.y).toBeCloseTo(Math.sin(angle), 9);
  });
});
