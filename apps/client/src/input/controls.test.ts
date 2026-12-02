import { ARENA_MAP } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { StateMirror } from '../net/StateMirror';
import { createMirrorTargetEnv } from '../net/mirrorTargetEnv';
import { createAbilityAim } from './abilityAim';
import { aimAssistDir } from './aimAssist';
import { classifyGesture } from './gesture';
import { pickUnit } from './pickUnit';

function mirrorWith(units: { id: string; x: number; y: number; team: string; r?: number; dead?: boolean; projectile?: boolean }[]): StateMirror {
  const m = new StateMirror();
  for (const u of units) {
    m.addEntity(u.id);
    m.setComponent(u.id, 'position', { x: u.x, y: u.y });
    m.setComponent(u.id, 'zone', { zone: 'arena' });
    if (u.projectile) {
      m.setComponent(u.id, 'projectileView', { radius: 0.3 });
      continue;
    }
    m.setComponent(u.id, 'collider', { radius: u.r ?? 0.4 });
    m.setComponent(u.id, 'team', { team: u.team });
    m.setComponent(u.id, 'unitKind', { kind: u.team === 'team1' ? 'hero' : 'creep', defId: 'x' });
    m.setComponent(u.id, 'health', { hp: 100 });
    if (u.dead) m.setComponent(u.id, 'dead', { respawnAt: 99 });
  }
  return m;
}

describe('pickUnit', () => {
  it('picks the nearest enemy under the pointer, ignoring allies, the dead and projectiles', () => {
    const m = mirrorWith([
      { id: '1', x: 0, y: 0, team: 'team1' },
      { id: '2', x: 3, y: 0, team: 'enemies' },
      { id: '3', x: 3.5, y: 0, team: 'enemies' },
      { id: '4', x: 6, y: 0, team: 'enemies', dead: true },
      { id: '5', x: 8, y: 0, team: 'enemies', projectile: true },
      { id: '6', x: -3, y: 0, team: 'team1' },
    ]);
    expect(pickUnit(m, { x: 3.1, y: 0.2 }, 'team1')).toBe('2');
    expect(pickUnit(m, { x: 3.45, y: 0 }, 'team1')).toBe('3');
    expect(pickUnit(m, { x: -3, y: 0 }, 'team1')).toBeNull(); // ally
    expect(pickUnit(m, { x: 6, y: 0 }, 'team1')).toBeNull(); // dead
    expect(pickUnit(m, { x: 8, y: 0 }, 'team1')).toBeNull(); // projectile
    expect(pickUnit(m, { x: 3, y: 1.2 }, 'team1')).toBeNull(); // outside radius + pad
  });
});

describe('gesture classification', () => {
  it('short and still is a tap; long or travelling is a drag', () => {
    expect(classifyGesture({ durationMs: 200, travelFrac: 0.05 })).toBe('tap');
    expect(classifyGesture({ durationMs: 300, travelFrac: 0 })).toBe('drag');
    expect(classifyGesture({ durationMs: 100, travelFrac: 0.2 })).toBe('drag');
  });
});

describe('ability drag/cancel/tap', () => {
  const center = { x: 1000, y: 600 };
  it('drag out and release casts along the drag direction', () => {
    const aim = createAbilityAim(center, 32);
    aim.down({ x: 1000, y: 600 });
    const mid = aim.move({ x: 1100, y: 600 });
    expect(mid).toMatchObject({ kind: 'aiming', cancel: false });
    const up = aim.up({ x: 1000 + 30, y: 600 - 40 });
    expect(up.kind).toBe('cast');
    if (up.kind === 'cast') {
      expect(up.dirX).toBeCloseTo(0.6, 9);
      expect(up.dirY).toBeCloseTo(-0.8, 9);
      expect([up.dx, up.dy]).toEqual([30, -40]); // the raw drag: a point ability's distance comes from its length
    }
  });

  it('releasing back over the button cancels', () => {
    const aim = createAbilityAim(center, 32);
    aim.down({ x: 1000, y: 600 });
    aim.move({ x: 1150, y: 600 });
    expect(aim.move({ x: 1010, y: 600 })).toMatchObject({ kind: 'aiming', cancel: true });
    expect(aim.up({ x: 1010, y: 600 })).toEqual({ kind: 'cancelled' });
  });

  it('a press without leaving the button quick-casts', () => {
    const aim = createAbilityAim(center, 32);
    aim.down({ x: 1000, y: 600 });
    aim.move({ x: 1005, y: 602 });
    expect(aim.up({ x: 1005, y: 602 })).toEqual({ kind: 'quickcast' });
  });
});

describe('aim assist', () => {
  it('aims at the nearest enemy in range, else along the facing', () => {
    const m = mirrorWith([
      { id: '1', x: 0, y: 0, team: 'team1', r: 0.5 },
      { id: '2', x: 0, y: 6, team: 'enemies' },
      { id: '3', x: 0, y: -8, team: 'enemies' },
    ]);
    const env = createMirrorTargetEnv(m, ARENA_MAP);
    const out = { x: 0, y: 0 };
    aimAssistDir(env, { self: 1, team: 'team1', zone: 'arena', x: 0, y: 0, facing: 0 }, 10, out);
    expect(out.x).toBeCloseTo(0, 9);
    expect(out.y).toBeCloseTo(1, 9);
    aimAssistDir(env, { self: 1, team: 'team1', zone: 'arena', x: 0, y: 0, facing: Math.PI }, 4, out);
    expect(out.x).toBeCloseTo(-1, 9); // nothing within 4: straight ahead
    expect(out.y).toBeCloseTo(0, 9);
  });
});
