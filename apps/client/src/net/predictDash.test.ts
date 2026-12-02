import { ARENA_MAP, DASH_LEAD_TICKS, DT, type DashViewData } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { createClientEnv } from './clientEnv';
import { predictDashTick, readDashView, resetDashTrack, type DashBody } from './predictDash';
import { StateMirror } from './StateMirror';

const env = createClientEnv(new StateMirror(), ARENA_MAP);
const body = (x: number, y: number): DashBody => ({ x, y, facing: 0, radius: 0.5, zone: 'arena', dashStart: -1, dashDone: false });

describe('predictDashTick', () => {
  it('cast tick: normal movement; then hold until startTick; then stepDash until it arrives', () => {
    const view: DashViewData = { toX: 4 - 3, toY: 0, speed: 22, startTick: 100 };
    const h = body(4, 0);
    const cast = view.startTick - DASH_LEAD_TICKS;
    expect(predictDashTick(h, view, cast, DT, env)).toBe('none');
    expect(predictDashTick(h, view, cast + 1, DT, env)).toBe('hold');
    expect(h.x).toBe(4);
    expect(h.facing).toBeCloseTo(Math.PI, 9); // turned toward the dash
    expect(predictDashTick(h, view, 100, DT, env)).toBe('dash');
    expect(h.x).toBeCloseTo(4 - 22 * DT, 9);
    expect(predictDashTick(h, view, 101, DT, env)).toBe('dash');
    expect(predictDashTick(h, view, 102, DT, env)).toBe('ended'); // 3 units at 1.1 per tick
    expect(h.x).toBe(1);
    expect(predictDashTick(h, view, 103, DT, env)).toBe('none'); // done: steering resumes though dashView still shows
  });

  it('no dashView: none; a new startTick is a new dash; an adopt forgets the followed one', () => {
    const h = body(0, 0);
    expect(predictDashTick(h, null, 5, DT, env)).toBe('none');
    const a: DashViewData = { toX: 0.5, toY: 0, speed: 22, startTick: 10 };
    expect(predictDashTick(h, a, 10, DT, env)).toBe('ended');
    expect(predictDashTick(h, a, 11, DT, env)).toBe('none');
    const b: DashViewData = { ...a, toX: 0, toY: 2, startTick: 20 };
    expect(predictDashTick(h, b, 20, DT, env)).toBe('dash');
    resetDashTrack(h);
    expect(h).toMatchObject({ dashStart: -1, dashDone: false });
  });

  it('reads the synced dashView (all four numbers) or nothing', () => {
    const out: DashViewData = { toX: 0, toY: 0, speed: 0, startTick: 0 };
    expect(readDashView({ dashView: { toX: 1, toY: 2, speed: 22, startTick: 7 } }, out)).toEqual({ toX: 1, toY: 2, speed: 22, startTick: 7 });
    expect(readDashView({ dashView: { toX: 1, toY: 2, speed: 22 } }, out)).toBeNull();
    expect(readDashView({}, out)).toBeNull();
    expect(readDashView(undefined, out)).toBeNull();
  });
});
