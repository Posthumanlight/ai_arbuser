import type { UnitDef } from './types';
import { CHASER_UNIT } from './chaser';

/**
 * Dev/test target (debug `spawnPosts`): a creep that stands still and never attacks, with chaser stats
 * and bounty, so attack and skillshot checks are deterministic. Not part of any wave.
 */
export const TRAINING_POST_UNIT: UnitDef = {
  id: 'unit.training-post',
  kind: 'creep',
  radius: CHASER_UNIT.radius,
  stats: CHASER_UNIT.stats,
  visual: 'placeholder.chaser',
  bounty: CHASER_UNIT.bounty,
};
