import type { AbilityDef } from '../../sim/abilities/types';
import { INNAE_ABILITIES } from '../heroes/innae';
import { ARC_BOLT } from './arcBolt';

/** Every ability definition in the game (explicit list, no glob magic). Hero kits are co-located with the hero. */
export const ABILITY_DEFS: readonly AbilityDef[] = [ARC_BOLT, ...INNAE_ABILITIES];
