import { ARENA_MAP } from '../data/maps/arena';
import type { ArenaMapDef } from '../data/maps/types';

/** The demo arena without pillars — for tests about movement mechanics rather than the layout. */
export const OPEN_ARENA_MAP: ArenaMapDef = { ...ARENA_MAP, obstacles: [] };
