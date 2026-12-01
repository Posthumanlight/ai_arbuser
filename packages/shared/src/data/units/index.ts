import { CHASER_UNIT } from './chaser';
import { DUMMY_UNIT } from './dummy';
import { TRAINING_POST_UNIT } from './trainingPost';
import { BOSS_PLACEHOLDER_UNIT } from './bossPlaceholder';
import type { UnitDef } from './types';

/** Every unit definition in the game: the server registry and the client predictor load the same list. */
export const UNIT_DEFS: readonly UnitDef[] = [DUMMY_UNIT, CHASER_UNIT, TRAINING_POST_UNIT, BOSS_PLACEHOLDER_UNIT];
