import { describe, expect, it } from 'vitest';
import { hudSnapshot } from './store';

const mirror = (components: Record<string, unknown> | null) => ({
  ownEntity: () => (components ? { components } : undefined),
});

describe('hudSnapshot', () => {
  it('reads gold and slots from the own hero; empty strings are empty slots', () => {
    const snap = hudSnapshot(
      mirror({ wallet: { gold: 420 }, inventory: { s0: 'item.runed-warhammer', s1: '', s2: '', s3: 'item.plated-vest', s4: '', s5: '' } }),
      'me',
    );
    expect(snap).toEqual({ gold: 420, slots: ['item.runed-warhammer', null, null, 'item.plated-vest', null, null], dead: false });
  });

  it('defaults before the hero is mirrored', () => {
    expect(hudSnapshot(mirror(null), 'me')).toEqual({ gold: 0, slots: [null, null, null, null, null, null], dead: false });
  });

  it('dead while the hero has the dead component', () => {
    expect(hudSnapshot(mirror({ dead: { respawnAt: 40 } }), 'me').dead).toBe(true);
  });
});
