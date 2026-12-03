import { ARENA_MAP, CASTABLE_SLOTS } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { POINT_AIM_FULL_PX } from '../../input/pointAim';
import { createMirrorTargetEnv } from '../../net/mirrorTargetEnv';
import { StateMirror } from '../../net/StateMirror';
import { ABILITY_LAYOUT, keyCastPoint, touchCastPoint } from './abilityBar';
import { HUD_TOUCH_PX } from '../theme';

function env(enemies: { x: number; y: number }[]) {
  const m = new StateMirror();
  const add = (id: string, x: number, y: number, team: string) => {
    m.addEntity(id);
    m.setComponent(id, 'position', { x, y });
    m.setComponent(id, 'zone', { zone: 'arena' });
    m.setComponent(id, 'collider', { radius: 0.4 });
    m.setComponent(id, 'team', { team });
    m.setComponent(id, 'unitKind', { kind: team === 'team1' ? 'hero' : 'creep', defId: 'x' });
    m.setComponent(id, 'health', { hp: 100 });
  };
  add('1', 0, 0, 'team1');
  enemies.forEach((e, i) => add(String(10 + i), e.x, e.y, 'enemies'));
  return createMirrorTargetEnv(m, ARENA_MAP);
}

const HERO = { self: 1, team: 'team1' as const, zone: 'arena' as const, x: 0, y: 0, facing: Math.PI / 2 };

describe('touch casts per targeting kind', () => {
  it('none: casts at the hero, whatever the drag', () => {
    const out = { x: 9, y: 9 };
    touchCastPoint('none', HERO, 6, { x: 200, y: 0 }, env([]), out);
    expect(out).toEqual({ x: 0, y: 0 });
    touchCastPoint('none', HERO, 6, null, env([]), out);
    expect(out).toEqual({ x: 0, y: 0 });
  });

  it('direction: along the drag at full range; a tap aims at the nearest enemy in range', () => {
    const out = { x: 0, y: 0 };
    touchCastPoint('direction', HERO, 5, { x: 30, y: -40 }, env([]), out);
    expect(out.x).toBeCloseTo(3, 9);
    expect(out.y).toBeCloseTo(-4, 9);
    touchCastPoint('direction', HERO, 5, null, env([{ x: -2, y: 0 }]), out);
    expect(out.x).toBeCloseTo(-5, 9);
    expect(out.y).toBeCloseTo(0, 9);
  });

  it('point: the drag length is the distance; a tap lands on the nearest enemy in range (aim assist)', () => {
    const out = { x: 0, y: 0 };
    touchCastPoint('point', HERO, 6, { x: POINT_AIM_FULL_PX * 0.75, y: 0 }, env([]), out);
    expect(out.x).toBeCloseTo(4.5, 9);
    expect(out.y).toBeCloseTo(0, 9);
    touchCastPoint('point', HERO, 6, null, env([{ x: 2, y: 3 }, { x: 0, y: -9 }]), out);
    expect(out).toEqual({ x: 2, y: 3 });
  });

  it('point tap with no enemy in range: forward along the facing at full range (Review Focus 5: never zero-length)', () => {
    const out = { x: 0, y: 0 };
    touchCastPoint('point', HERO, 6, null, env([{ x: 0, y: -9 }]), out);
    expect(out.x).toBeCloseTo(0, 9);
    expect(out.y).toBeCloseTo(6, 9);
    expect(Math.hypot(out.x - HERO.x, out.y - HERO.y)).toBeGreaterThan(0);
  });
});

describe('desktop smart-cast keys', () => {
  it('casts at the cursor; none at the hero; no cursor yet → aim assist', () => {
    const out = { x: 0, y: 0 };
    keyCastPoint('point', HERO, 6, { x: 20, y: 1 }, env([]), out);
    expect(out).toEqual({ x: 20, y: 1 }); // the server clamps to range
    keyCastPoint('direction', HERO, 6, { x: -3, y: 4 }, env([]), out);
    expect(out).toEqual({ x: -3, y: 4 });
    keyCastPoint('none', HERO, 6, { x: -3, y: 4 }, env([]), out);
    expect(out).toEqual({ x: 0, y: 0 });
    keyCastPoint('point', HERO, 6, null, env([]), out);
    expect(out.y).toBeCloseTo(6, 9);
  });
});

describe('ability button layout', () => {
  it('one button per castable slot, every one a ≥ 44 px touch target, none overlapping', () => {
    expect(ABILITY_LAYOUT.map((b) => b.slot)).toEqual([...CASTABLE_SLOTS]);
    for (const b of ABILITY_LAYOUT) expect(b.size).toBeGreaterThanOrEqual(Math.max(44, HUD_TOUCH_PX));
    for (const a of ABILITY_LAYOUT)
      for (const b of ABILITY_LAYOUT) {
        if (a === b) continue;
        const d = Math.hypot(a.right + a.size / 2 - (b.right + b.size / 2), a.bottom + a.size / 2 - (b.bottom + b.size / 2));
        expect(d).toBeGreaterThanOrEqual(a.size / 2 + b.size / 2 + 8); // a thumb-sized gap
      }
  });
});
