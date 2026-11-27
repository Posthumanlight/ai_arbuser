import { describe, expect, it } from 'vitest';
import { clampToZone } from './zoneClamp';

describe('clampToZone', () => {
  const circle = { kind: 'circle', cx: 0, cy: 0, r: 18 } as const;

  it('keeps a radius-0.5 circle inside r=18', () => {
    const p = { x: 30, y: 0 };
    clampToZone(p, 0.5, circle);
    expect(p.x).toBeCloseTo(17.5, 10);
    expect(p.y).toBe(0);
  });

  it('is idempotent at the edge', () => {
    const p = { x: 20, y: 20 };
    clampToZone(p, 0.5, circle);
    const once = { ...p };
    clampToZone(p, 0.5, circle);
    expect(p).toEqual(once);
  });

  it('leaves interior points untouched', () => {
    const p = { x: 3, y: -4 };
    clampToZone(p, 0.5, circle);
    expect(p).toEqual({ x: 3, y: -4 });
  });

  it('clamps inside a rect zone', () => {
    const p = { x: -5, y: 100 };
    clampToZone(p, 0.5, { kind: 'rect', x: 0, y: 0, w: 10, h: 10 });
    expect(p).toEqual({ x: 0.5, y: 9.5 });
  });
});
