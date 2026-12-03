import { describe, expect, it } from 'vitest';
import { ARENA_MAP } from '../maps/arena';
import { buildRegistry } from '../registry';
import { DUMMY_UNIT } from '../units/dummy';
import { CHARACTER_VISUAL_ID, characterModelPath, VISUAL_DEFS, visualDef, type SkinnedVisual } from './index';
import { INNAE_VISUAL } from './c1_innae';

const build = (visuals: readonly unknown[], visual = 'c1_innae') =>
  buildRegistry({ units: [{ ...DUMMY_UNIT, id: 'x', visual }], map: ARENA_MAP, visuals: visuals as never });

const skinned = (patch: Partial<Record<keyof SkinnedVisual, unknown>>): SkinnedVisual => ({ ...INNAE_VISUAL, ...patch }) as SkinnedVisual;
const withClips = (clips: unknown, actions: unknown = INNAE_VISUAL.actions) => skinned({ clips, actions });

describe('VISUAL_DEFS', () => {
  it('has unique ids, the placeholder ids units use, and c1_innae', () => {
    const ids = VISUAL_DEFS.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ['placeholder.unit', 'placeholder.innae', 'placeholder.chaser', 'placeholder.boss', 'c1_innae']) expect(ids).toContain(id);
    expect(visualDef('c1_innae')).toBe(INNAE_VISUAL);
    expect(visualDef('nope')).toBeUndefined();
  });

  it('names a character model by its folder id', () => {
    expect(CHARACTER_VISUAL_ID.test('c1_innae')).toBe(true);
    expect(CHARACTER_VISUAL_ID.test('Innae')).toBe(false);
    expect(characterModelPath('c1_innae')).toBe('models/characters/c1_innae.glb');
    expect(INNAE_VISUAL.model).toBe(characterModelPath(INNAE_VISUAL.id));
  });
});

describe('registry visual rules', () => {
  it('accepts the shipped visuals', () => {
    expect(() => build(VISUAL_DEFS)).not.toThrow();
  });

  it('rejects a unit whose visual is unknown', () => {
    expect(() => build(VISUAL_DEFS, 'no.such.visual')).toThrow(/unknown visual 'no\.such\.visual'/);
  });

  it('rejects a duplicate visual id', () => {
    expect(() => build([...VISUAL_DEFS, INNAE_VISUAL])).toThrow(/duplicate visual id/);
  });

  it('rejects a skinned visual id that breaks the character pattern', () => {
    expect(() => build([skinned({ id: 'Innae' })], 'Innae')).toThrow(/CHARACTER_VISUAL_ID|c<N>_<slug>/);
  });

  it('rejects a skinned visual missing idle, run or death', () => {
    for (const role of ['idle', 'run', 'death'] as const) {
      const { [role]: _dropped, ...rest } = INNAE_VISUAL.clips;
      expect(() => build([withClips(rest)]), role).toThrow(new RegExp(`missing the '${role}' clip`));
    }
  });

  it('rejects an attack, or a windup-fit action, without hitTime', () => {
    const { hitTime: _h, ...noHit } = INNAE_VISUAL.clips.attack!;
    expect(() => build([withClips({ ...INNAE_VISUAL.clips, attack: noHit })])).toThrow(/attack.*hitTime/);
    expect(() => build([withClips(INNAE_VISUAL.clips, { 'cast.E': { clip: 'Skill_01', loop: false, fit: 'windup' } })])).toThrow(/cast\.E.*hitTime/);
  });

  it('rejects a range with start >= end (or a negative start)', () => {
    expect(() => build([withClips({ ...INNAE_VISUAL.clips, hit: { clip: 'G', loop: false, range: [1, 1] } })])).toThrow(/range/);
    expect(() => build([withClips({ ...INNAE_VISUAL.clips, hit: { clip: 'G', loop: false, range: [2, 1] } })])).toThrow(/range/);
    expect(() => build([withClips({ ...INNAE_VISUAL.clips, hit: { clip: 'G', loop: false, range: [-1, 1] } })])).toThrow(/range/);
  });

  it('rejects a hitTime that is not a finite non-negative number, and a bad scale', () => {
    expect(() => build([withClips({ ...INNAE_VISUAL.clips, attack: { ...INNAE_VISUAL.clips.attack!, hitTime: -1 } })])).toThrow(/hitTime/);
    expect(() => build([skinned({ scale: 0 })])).toThrow(/scale/);
  });
});
