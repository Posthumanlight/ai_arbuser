/** Flat stat list (docs/architecture/systems/stats-modifiers.md). M1 has no modifiers: base = final. */
export const STAT_KEYS = [
  'maxHp',
  'hpRegen',
  'maxMana',
  'manaRegen',
  'attackDamage',
  'abilityPower',
  'armor',
  'magicResist',
  'attackSpeed',
  'attackRange',
  'critChance',
  'critMultiplier',
  'moveSpeed',
  'abilityHaste',
  'lifesteal',
  'damageAmp',
  'damageReduction',
] as const;

export type StatKey = (typeof STAT_KEYS)[number];

const INDEX: ReadonlyMap<StatKey, number> = new Map(STAT_KEYS.map((k, i) => [k, i]));

export function statIndex(k: StatKey): number {
  return INDEX.get(k)!;
}

export interface StatsData {
  values: Float64Array;
}

export function createStats(base: Partial<Record<StatKey, number>>): StatsData {
  const values = new Float64Array(STAT_KEYS.length);
  for (const [k, v] of Object.entries(base) as [StatKey, number][]) values[statIndex(k)] = v;
  return { values };
}

export function getStat(s: StatsData, k: StatKey): number {
  return s.values[statIndex(k)]!;
}
