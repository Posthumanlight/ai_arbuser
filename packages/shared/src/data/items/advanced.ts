import type { ItemDef } from './types';

/** Tier-2 items built from components (original names). Draft values. */
export const BASTION_PLATE: ItemDef = {
  id: 'item.bastion-plate',
  name: 'Bastion Plate',
  tier: 'advanced',
  cost: 900,
  components: ['item.plated-vest', 'item.vital-crystal'],
  modifiers: [
    { stat: 'armor', op: 'flat', value: 30 },
    { stat: 'maxHp', op: 'flat', value: 300 },
  ],
  shopCategory: 'defense',
  visual: { icon: 'icon.bastion-plate' },
};

/** The effect item (owner decision 2026-11-30): its passive status burns enemies hit by the holder's abilities. */
export const CINDER_CODEX: ItemDef = {
  id: 'item.cinder-codex',
  name: 'Cinder Codex',
  tier: 'advanced',
  cost: 1100,
  components: ['item.vital-crystal', 'item.runed-warhammer'],
  modifiers: [
    { stat: 'maxHp', op: 'flat', value: 150 },
    { stat: 'attackDamage', op: 'flat', value: 12 },
    { stat: 'abilityHaste', op: 'flat', value: 15 },
  ],
  passive: 'item.cinder-codex',
  shopCategory: 'magic',
  visual: { icon: 'icon.cinder-codex' },
};
