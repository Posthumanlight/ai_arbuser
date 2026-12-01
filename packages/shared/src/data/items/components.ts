import type { ItemDef } from './types';

/** Tier-1 stat items (original names). Draft values. */
export const RUNED_WARHAMMER: ItemDef = {
  id: 'item.runed-warhammer',
  name: 'Runed Warhammer',
  tier: 'component',
  cost: 350,
  modifiers: [{ stat: 'attackDamage', op: 'flat', value: 12 }],
  shopCategory: 'attack',
  visual: { icon: 'icon.runed-warhammer' },
};

export const PLATED_VEST: ItemDef = {
  id: 'item.plated-vest',
  name: 'Plated Vest',
  tier: 'component',
  cost: 300,
  modifiers: [{ stat: 'armor', op: 'flat', value: 15 }],
  shopCategory: 'defense',
  visual: { icon: 'icon.plated-vest' },
};

export const SWIFTSTEP_GREAVES: ItemDef = {
  id: 'item.swiftstep-greaves',
  name: 'Swiftstep Greaves',
  tier: 'component',
  cost: 300,
  modifiers: [{ stat: 'moveSpeed', op: 'flat', value: 0.6 }],
  shopCategory: 'utility',
  visual: { icon: 'icon.swiftstep-greaves' },
};

export const VITAL_CRYSTAL: ItemDef = {
  id: 'item.vital-crystal',
  name: 'Vital Crystal',
  tier: 'component',
  cost: 350,
  modifiers: [{ stat: 'maxHp', op: 'flat', value: 150 }],
  shopCategory: 'defense',
  visual: { icon: 'icon.vital-crystal' },
};

export const MANA_PRISM: ItemDef = {
  id: 'item.mana-prism',
  name: 'Mana Prism',
  tier: 'component',
  cost: 300,
  modifiers: [
    { stat: 'maxMana', op: 'flat', value: 200 },
    { stat: 'manaRegen', op: 'flat', value: 2 },
  ],
  shopCategory: 'magic',
  visual: { icon: 'icon.mana-prism' },
};

export const QUICKENED_BAND: ItemDef = {
  id: 'item.quickened-band',
  name: 'Quickened Band',
  tier: 'component',
  cost: 300,
  modifiers: [{ stat: 'attackSpeed', op: 'pctAdd', value: 0.15 }],
  shopCategory: 'attack',
  visual: { icon: 'icon.quickened-band' },
};
