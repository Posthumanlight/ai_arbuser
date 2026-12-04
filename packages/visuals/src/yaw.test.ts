import { describe, expect, it } from 'vitest';
import { stepYaw, wrapAngle } from './yaw';

const deg = (d: number): number => (d * Math.PI) / 180;
const diffDeg = (a: number, b: number): number => Math.abs((wrapAngle(a - b) * 180) / Math.PI);

function run(from: number, to: number, seconds: number, dt: number, turnTime = 0.15): number {
  let y = from;
  for (let t = 0; t < seconds - 1e-9; t += dt) y = stepYaw(y, to, dt, turnTime);
  return y;
}

describe('stepYaw', () => {
  it('turns the short way round: 170 deg to -170 deg is 20 deg', () => {
    const y = stepYaw(deg(170), deg(-170), 0.001, 0.15);
    expect(wrapAngle(y - deg(170))).toBeGreaterThan(0); // towards +180, not back through 0
    expect(diffDeg(y, deg(170))).toBeLessThan(20);
    expect(diffDeg(run(deg(170), deg(-170), 0.15, 0.01), deg(-170))).toBeLessThan(2);
  });

  it('a 180 deg turn is within 2 deg of the target after turnTime, both directions', () => {
    expect(diffDeg(run(0, deg(179.99), 0.15, 0.005), deg(179.99))).toBeLessThanOrEqual(2.01);
    expect(diffDeg(run(0, deg(-179.99), 0.15, 0.005), deg(-179.99))).toBeLessThanOrEqual(2.01);
  });

  it('60 fps and 20 fps reach the same yaw at t = 0.15 s within 0.5 deg', () => {
    const a = run(0, deg(120), 0.15, 1 / 60);
    const b = run(0, deg(120), 0.15, 1 / 20);
    expect(diffDeg(a, b)).toBeLessThan(0.5);
  });

  it('dt = 0.1 never overshoots', () => {
    for (const target of [deg(10), deg(-90), deg(179)]) {
      let y = 0;
      for (let i = 0; i < 20; i++) {
        y = stepYaw(y, target, 0.1, 0.15);
        expect(diffDeg(y, target)).toBeLessThanOrEqual(diffDeg(0, target));
        expect(Math.sign(wrapAngle(target - y)) * Math.sign(target)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('a NaN current or target returns the target', () => {
    expect(stepYaw(Number.NaN, 1, 0.05, 0.15)).toBe(1);
    expect(Number.isNaN(stepYaw(1, Number.NaN, 0.05, 0.15))).toBe(true);
  });
});
