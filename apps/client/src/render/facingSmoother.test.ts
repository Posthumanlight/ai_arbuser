import { describe, expect, it } from 'vitest';
import { FacingSmoother, SNAP_DISTANCE } from './facingSmoother';

const TURN = 0.15;

describe('FacingSmoother', () => {
  it('the first pose of a unit returns the target', () => {
    const s = new FacingSmoother();
    s.beginFrame(0.016);
    expect(s.facing('a', 0, 0, 2, TURN)).toBe(2);
  });

  it('a later pose eases towards the target', () => {
    const s = new FacingSmoother();
    s.beginFrame(0.016);
    s.facing('a', 0, 0, 0, TURN);
    s.beginFrame(0.016);
    const y = s.facing('a', 0, 0, 1, TURN);
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(1);
    s.beginFrame(0.016);
    expect(s.facing('a', 0, 0, 1, TURN)).toBeGreaterThan(y);
  });

  it('a position jump beyond SNAP_DISTANCE snaps; a normal step does not', () => {
    const s = new FacingSmoother();
    s.beginFrame(0.05);
    s.facing('a', 0, 0, 0, TURN);
    s.beginFrame(0.05);
    expect(s.facing('a', SNAP_DISTANCE * 0.5, 0, 1, TURN)).toBeLessThan(1);
    s.beginFrame(0.05);
    expect(s.facing('a', SNAP_DISTANCE * 0.5 + SNAP_DISTANCE * 1.1, 0, -1, TURN)).toBe(-1);
  });

  it('an explicit snap snaps', () => {
    const s = new FacingSmoother();
    s.beginFrame(0.05);
    s.facing('a', 0, 0, 0, TURN);
    s.beginFrame(0.05);
    expect(s.facing('a', 0, 0, 2, TURN, true)).toBe(2);
  });

  it('remove forgets the unit: the next pose is a first pose again', () => {
    const s = new FacingSmoother();
    s.beginFrame(0.05);
    s.facing('a', 0, 0, 0, TURN);
    s.remove('a');
    s.beginFrame(0.05);
    expect(s.facing('a', 0, 0, 2, TURN)).toBe(2);
  });

  it('debugOf reports the shown and target yaw, null for an unknown unit', () => {
    const s = new FacingSmoother();
    s.beginFrame(0.05);
    s.facing('a', 0, 0, 0, TURN);
    s.beginFrame(0.05);
    const shown = s.facing('a', 0, 0, 1, TURN);
    expect(s.debugOf('a')).toEqual({ shown, target: 1 });
    expect(s.debugOf('b')).toBeNull();
  });
});
