import { evaluateScalar } from '../../data/scalar';
import type { UnitDef } from '../../data/units/types';
import type { StatKey } from '../stats/stats';

/** A hero's resource numbers now: max and regen per second, evaluated from its def at the unit's level and stats. */
export function evaluateResource(def: NonNullable<UnitDef['resource']>, level: number, stat: (k: StatKey) => number): { max: number; regen: number } {
  return {
    max: Math.max(0, evaluateScalar(def.max, level, stat)),
    regen: def.regen ? Math.max(0, evaluateScalar(def.regen, level, stat)) : 0,
  };
}
