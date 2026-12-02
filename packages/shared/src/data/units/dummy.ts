import type { UnitDef } from './types';

/** M1 placeholder hero. Draft values. */
export const DUMMY_UNIT: UnitDef = {
  id: 'unit.dummy',
  name: 'Placeholder',
  kind: 'hero',
  radius: 0.5,
  selectable: true,
  stats: {
    base: {
      maxHp: 600,
      hpRegen: 4,
      attackDamage: 50,
      armor: 20,
      magicResist: 20,
      attackSpeed: 0.8,
      attackRange: 1.5,
      critMultiplier: 1.75,
      moveSpeed: 5,
    },
    growth: { maxHp: 85, hpRegen: 0.4, attackDamage: 3, armor: 3, magicResist: 1.5 },
  },
  visual: 'placeholder.unit',
  attack: { kind: 'melee', windupFrac: 0.3 },
  abilities: { Q: 'ability.arc-bolt' },
};
