import type { AbilityDef } from '../../sim/abilities/types';

/**
 * M4 demo skillshot (placeholder name, original content): a straight bolt that damages the first enemy
 * on its path. Damage is the owner's formula `5 × level + attack damage`. Draft values.
 */
export const ARC_BOLT: AbilityDef = {
  id: 'ability.arc-bolt',
  targeting: { kind: 'direction' },
  range: { base: 10 },
  cost: { base: 30 },
  cooldown: { base: 4 },
  castTime: 0,
  effects: [
    {
      type: 'spawnProjectile',
      speed: 18,
      radius: 0.3,
      range: { base: 10 },
      visual: 'vfx.arc-bolt',
      filter: { team: 'enemy' },
      onHit: [{ type: 'damage', damageType: 'physical', amount: { perLevel: 5, ratios: { attackDamage: 1 } } }],
    },
  ],
};
