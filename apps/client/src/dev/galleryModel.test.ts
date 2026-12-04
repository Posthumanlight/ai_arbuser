import { describe, expect, it } from 'vitest';
import { VISUAL_DEFS, type SkinnedVisual } from '@arena/shared';
import { advanceWindow, crossedHit, galleryEntries, skinnedVisuals, playWindow } from './galleryModel';

const innae = VISUAL_DEFS.find((v): v is SkinnedVisual => v.kind === 'skinned' && v.id === 'c1_innae')!;

describe('galleryModel', () => {
  it('lists only the skinned visuals', () => {
    const ids = skinnedVisuals().map((v) => v.id);
    expect(ids).toContain('c1_innae');
    expect(ids.every((id) => /^c\d+_/.test(id))).toBe(true);
  });

  it('offers a button for every clip role and every action of a visual', () => {
    const entries = galleryEntries(innae);
    const ids = entries.map((e) => e.id);
    for (const role of Object.keys(innae.clips)) expect(ids.some((id) => id === `role:${role}` || id.startsWith(`role:${role}:`))).toBe(true);
    for (const key of Object.keys(innae.actions)) expect(ids.some((id) => id === `action:${key}` || id.startsWith(`action:${key}:`))).toBe(true);
  });

  it('expands attack variants with their own hitTime', () => {
    const variants = galleryEntries(innae).filter((e) => e.id.startsWith('role:attack:'));
    expect(variants.map((v) => v.clip)).toEqual(['Right_Hand_Sword_Slash', 'Left_Hook_from_Guard']);
    expect(variants.map((v) => v.hitTime)).toEqual([0.5, 0.35]);
  });

  it('plays the range when set, else the whole clip', () => {
    expect(playWindow([0.6, 1.8], 3)).toEqual([0.6, 1.8]);
    expect(playWindow(undefined, 3)).toEqual([0, 3]);
    expect(playWindow([0.6, 9], 3)).toEqual([0.6, 3]);
  });

  describe('advanceWindow (the gallery owns the clip time; three never wraps it)', () => {
    it('a whole-clip one-shot ends and holds at the duration', () => {
      const r = advanceWindow(2.95, 0.1, 1, [0, 3], false);
      expect(r.ended).toBe(true);
      expect(r.time).toBe(3);
      expect(advanceWindow(1, 0.1, 1, [0, 3], false)).toMatchObject({ ended: false });
    });

    it('a loop over [0.6, duration] wraps back to 0.6, not 0', () => {
      const r = advanceWindow(2.95, 0.1, 1, [0.6, 3], true);
      expect(r.ended).toBe(false);
      expect(r.time).toBeCloseTo(0.6 + 0.05, 6);
      expect(r.time).toBeGreaterThanOrEqual(0.6);
    });

    it('advances by dt x timeScale', () => {
      expect(advanceWindow(1, 0.1, 2, [0, 3], false).time).toBeCloseTo(1.2, 6);
      expect(advanceWindow(2.7, 0.1, 3, [0, 3], false)).toMatchObject({ ended: true, time: 3 });
      expect(advanceWindow(2.8, 0.1, 3, [0.5, 3], true).time).toBeCloseTo(0.6, 6);
    });

    it('a frame crossing hitTime flags the hit, also when it crosses the end', () => {
      const r = advanceWindow(2.9, 0.2, 1, [0, 3], true);
      expect(r.time).toBeLessThan(0.2); // wrapped
      expect(crossedHit(2.9, r.unwrapped, 2.95)).toBe(true);
      expect(crossedHit(2.9, r.unwrapped, 2.5)).toBe(false);
      const one = advanceWindow(2.9, 0.2, 1, [0, 3], false);
      expect(crossedHit(2.9, one.unwrapped, 2.95)).toBe(true);
    });
  });
});
