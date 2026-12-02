import { INNAE_STATUSES } from '../heroes/innae';
import { CINDER_BURN } from './cinderBurn';
import { CINDER_CODEX_PASSIVE } from './cinderCodexPassive';
import type { StatusDef } from './types';

/** Every shipped status (explicit list, no glob magic). Hero statuses are co-located with the hero. */
export const STATUS_DEFS: readonly StatusDef[] = [CINDER_BURN, CINDER_CODEX_PASSIVE, ...INNAE_STATUSES];
