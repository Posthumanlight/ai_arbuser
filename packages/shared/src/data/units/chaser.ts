import type { UnitDef } from './types';

/** M2 grey-box melee creep: runs at the nearest hero and holds an engagement slot. Draft values. */
export const CHASER_UNIT: UnitDef = {
  id: 'unit.chaser',
  kind: 'creep',
  radius: 0.4,
  stats: { moveSpeed: 4 },
  visual: 'placeholder.chaser',
  brain: { kind: 'chaser', aggroRadius: 12, leashFactor: 1.5, engageRadius: 3, followRange: 0.3, thinkInterval: 4, minTargetTicks: 20 },
};
