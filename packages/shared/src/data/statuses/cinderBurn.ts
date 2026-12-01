import type { StatusDef } from './types';

/**
 * The Cinder Codex burn (owner decision 2026-11-30): 10% of the target's max HP every second for 5 s.
 * `true` damage so a pulse removes exactly 10% (my call); refreshes per applier. Draft values.
 */
export const CINDER_BURN: StatusDef = {
  id: 'status.cinder-burn',
  name: 'Cinderburn',
  description: 'Loses 10% of max health every second.',
  duration: 5,
  stacking: 'refresh',
  perSource: true,
  periodic: { interval: 1, effects: [{ type: 'damage', damageType: 'true', amount: { targetRatios: { maxHp: 0.1 } } }] },
};
