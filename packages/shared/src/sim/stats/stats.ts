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

/** Per-stat numbers in data (base values or per-level growth); missing stats are 0. */
export type StatBlock = Partial<Record<StatKey, number>>;

const INDEX: ReadonlyMap<StatKey, number> = new Map(STAT_KEYS.map((k, i) => [k, i]));

export function statIndex(k: StatKey): number {
  return INDEX.get(k)!;
}

/**
 * Per-unit stat storage. `base`/`growth` come from the unit def; `final` is written only by
 * StatService.recompute (Float32 so the synced f32 values equal what the sim uses).
 */
export interface StatsData {
  readonly base: Float64Array;
  readonly growth: Float64Array;
  readonly final: Float32Array;
  dirty: boolean;
}

function toArray(block: StatBlock | undefined): Float64Array {
  const out = new Float64Array(STAT_KEYS.length);
  if (block) for (const [k, v] of Object.entries(block) as [StatKey, number][]) out[statIndex(k)] = v;
  return out;
}

/** Fresh stats for a def; finals are 0 and dirty until the first recompute. */
export function createStatsData(def: { readonly base: StatBlock; readonly growth?: StatBlock }): StatsData {
  return { base: toArray(def.base), growth: toArray(def.growth), final: new Float32Array(STAT_KEYS.length), dirty: true };
}
