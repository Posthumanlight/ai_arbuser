import { DUMMY_UNIT } from '../units/dummy';
import type { UnitDef } from '../units/types';
import { INNAE_UNIT } from './innae';

/** The playable roster in lobby order (each def is `selectable`). The default hero is `DEFAULT_HERO_ID`. */
export const HERO_DEFS: readonly UnitDef[] = [DUMMY_UNIT, INNAE_UNIT];
