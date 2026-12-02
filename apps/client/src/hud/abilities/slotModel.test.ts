import { ABILITY_DEFS, CASTABLE_SLOTS, type AbilityCooldownsData } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { slotView } from './slotModel';

const def = (id: string) => ABILITY_DEFS.find((a) => a.id === id);
const R = def('innae.blood-hunt')!;
const Q = def('innae.evisceration')!;
const E = def('innae.flay')!;

describe('slotView', () => {
  it('locks a slot below its unlock level (R unlocks at team level 5)', () => {
    const cd: Partial<AbilityCooldownsData> = { rId: R.id, rReadyAt: 0, rStartedAt: 0 };
    expect(slotView(cd, 'R', 100, 4, R)).toMatchObject({ id: R.id, locked: true, unlockLevel: 5 });
    expect(slotView(cd, 'R', 100, 5, R)).toMatchObject({ id: R.id, locked: false });
    expect(slotView(cd, 'R', 100, 9, R).locked).toBe(false);
    // No unlock level: open from level 1.
    expect(slotView({ qId: Q.id }, 'Q', 0, 1, Q)).toMatchObject({ locked: false, unlockLevel: 1 });
  });

  it('the cooldown fraction comes from the synced readyAt/startedAt of that slot', () => {
    const cd: Partial<AbilityCooldownsData> = { qId: Q.id, qReadyAt: 200, qStartedAt: 40, eId: E.id, eReadyAt: 130, eStartedAt: 10 };
    expect(slotView(cd, 'Q', 120, 1, Q).cooldownFrac).toBeCloseTo(0.5, 9);
    expect(slotView(cd, 'E', 120, 1, E).cooldownFrac).toBeCloseTo(10 / 120, 9);
    expect(slotView(cd, 'Q', 200, 1, Q).cooldownFrac).toBe(0); // ready
    expect(slotView(cd, 'Q', 30, 1, Q).cooldownFrac).toBe(1); // before startedAt: full
  });

  it('the targeting kind comes from the ability def', () => {
    expect(slotView({ qId: Q.id }, 'Q', 0, 1, Q).kind).toBe('point');
    expect(slotView({ eId: E.id }, 'E', 0, 1, E).kind).toBe('none');
    expect(slotView({ wId: 'innae.vivisection' }, 'W', 0, 1, def('innae.vivisection')).kind).toBe('direction');
  });

  it('an empty slot (no synced id, or no def) shows nothing', () => {
    for (const slot of CASTABLE_SLOTS) {
      expect(slotView({}, slot, 50, 3, undefined)).toEqual({ id: null, locked: false, unlockLevel: 1, cooldownFrac: 0, kind: 'none' });
      expect(slotView(undefined, slot, 50, 3, undefined).id).toBeNull();
    }
    expect(slotView({ wId: '' }, 'W', 0, 1, undefined).id).toBeNull();
  });
});
