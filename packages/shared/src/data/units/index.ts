import { CHASER_UNIT } from './chaser';
import { HERO_DEFS } from '../heroes';
import { TRAINING_POST_UNIT } from './trainingPost';
import { BOSS_PLACEHOLDER_UNIT } from './bossPlaceholder';
import type { UnitDef } from './types';

/** Every unit definition in the game: the server registry and the client predictor load the same list. */
export const UNIT_DEFS: readonly UnitDef[] = [...HERO_DEFS, CHASER_UNIT, TRAINING_POST_UNIT, BOSS_PLACEHOLDER_UNIT];
