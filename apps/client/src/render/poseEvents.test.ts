import { describe, expect, it } from 'vitest';
import { PoseEventTracker, type PoseEventUnit } from './poseEvents';

type Components = Record<string, Record<string, unknown> | undefined>;
const unit = (components: Components, id = 'u'): PoseEventUnit => ({ id, components });

describe('PoseEventTracker (dash start / respawn, for every unit, skinned or not)', () => {
  it('a placeholder unit whose DashView appears snaps that frame only (same dash next frame: no snap)', () => {
    const t = new PoseEventTracker();
    const c: Components = {};
    const u = unit(c);
    expect(t.observe(u).snap).toBe(false);
    c.dashView = { toX: 8, toY: 0, speed: 12, startTick: 12 };
    expect(t.observe(u)).toMatchObject({ snap: true, dashStarted: true });
    expect(t.observe(u)).toMatchObject({ snap: false, dashStarted: false }); // consumed: the next frame eases
    c.dashView = { toX: 0, toY: 0, speed: 12, startTick: 40 }; // a new dash
    expect(t.observe(u).snap).toBe(true);
    c.dashView = undefined;
    expect(t.observe(u).snap).toBe(false);
  });

  it('a placeholder respawn (dead -> alive) snaps that frame only; dying does not', () => {
    const t = new PoseEventTracker();
    const c: Components = {};
    const u = unit(c);
    t.observe(u);
    c.dead = { respawnAt: 99 };
    expect(t.observe(u)).toMatchObject({ snap: false, respawned: false });
    expect(t.observe(u).snap).toBe(false);
    c.dead = undefined;
    expect(t.observe(u)).toMatchObject({ snap: true, respawned: true });
    expect(t.observe(u).snap).toBe(false);
  });

  it('units are tracked independently, and forget starts a unit fresh', () => {
    const t = new PoseEventTracker();
    const a = unit({ dashView: { toX: 1, toY: 1, speed: 1, startTick: 5 } }, 'a');
    const b = unit({}, 'b');
    expect(t.observe(a).snap).toBe(true);
    expect(t.observe(b).snap).toBe(false);
    expect(t.observe(a).snap).toBe(false);
    t.forget('a');
    expect(t.observe(a).snap).toBe(true);
  });
});
