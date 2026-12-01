import type { UnitDef } from './types';

/**
 * Stand-in boss for rounds 4, 8 and 12 until real bosses exist (owner decision 2026-12-01): a big, tanky
 * melee creep with the chaser brain. Radius is capped by the map's nav clearance (paths must fit). Draft values.
 */
export const BOSS_PLACEHOLDER_UNIT: UnitDef = {
  id: 'unit.boss-placeholder',
  kind: 'creep',
  radius: 0.5,
  stats: { base: { maxHp: 2400, attackDamage: 45, armor: 25, magicResist: 15, attackSpeed: 0.7, attackRange: 0.8, moveSpeed: 3.2 } },
  visual: 'placeholder.boss',
  rank: 'boss',
  attack: { kind: 'melee', windupFrac: 0.35 },
  bounty: { xp: 200, gold: 150 },
  brain: { kind: 'chaser', aggroRadius: 30, leashFactor: 2, engageRadius: 3, followRange: 0.3, thinkInterval: 4, minTargetTicks: 20 },
};
