import type { StatKey } from '@arena/shared';

/** Player-facing stat names (HUD text; the sim keys stay internal). */
export const STAT_LABELS: Record<StatKey, string> = {
  maxHp: 'Max Health',
  hpRegen: 'Health Regen',
  maxMana: 'Max Mana',
  manaRegen: 'Mana Regen',
  attackDamage: 'Attack Damage',
  abilityPower: 'Ability Power',
  armor: 'Armor',
  magicResist: 'Magic Resist',
  attackSpeed: 'Attack Speed',
  attackRange: 'Attack Range',
  critChance: 'Crit Chance',
  critMultiplier: 'Crit Damage',
  moveSpeed: 'Move Speed',
  abilityHaste: 'Ability Haste',
  lifesteal: 'Lifesteal',
  damageAmp: 'Damage Amp',
  damageReduction: 'Damage Reduction',
};

/** Up to 2 decimals, no trailing zeros. */
const num = (v: number): string => String(Math.round(v * 100) / 100);

/** One modifier as tooltip text: `+12 Attack Damage`, `+15% Attack Speed`, `×0.7 Move Speed`. */
export function describeModifier(m: { readonly stat: StatKey; readonly op: 'flat' | 'pctAdd' | 'pctMul'; readonly value: number }): string {
  const label = STAT_LABELS[m.stat];
  switch (m.op) {
    case 'flat':
      return `${m.value >= 0 ? '+' : ''}${num(m.value)} ${label}`;
    case 'pctAdd':
      return `${m.value >= 0 ? '+' : ''}${num(m.value * 100)}% ${label}`;
    case 'pctMul':
      return `×${num(1 + m.value)} ${label}`;
  }
}
