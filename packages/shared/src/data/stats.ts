import type { StatKey } from '../sim/stats/stats';

/** Inclusive range a final stat is clamped to (stats-modifiers.md). Draft values. */
export interface StatClamp {
  readonly min: number;
  readonly max: number;
}

const OPEN: StatClamp = { min: 0, max: Infinity };

export const STAT_CLAMPS: Readonly<Record<StatKey, StatClamp>> = {
  maxHp: OPEN,
  hpRegen: OPEN,
  maxMana: OPEN,
  manaRegen: OPEN,
  attackDamage: OPEN,
  abilityPower: OPEN,
  armor: OPEN,
  magicResist: OPEN,
  attackSpeed: { min: 0.2, max: 3 },
  attackRange: OPEN,
  critChance: { min: 0, max: 1 },
  critMultiplier: OPEN,
  moveSpeed: { min: 1.5, max: 9 },
  abilityHaste: OPEN,
  lifesteal: OPEN,
  damageAmp: OPEN,
  damageReduction: { min: 0, max: 0.8 },
};
