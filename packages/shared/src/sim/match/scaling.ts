import type { EntityId, World } from '../../ecs';
import { SCALING } from '../../data/scaling';
import { Health } from '../components/core';
import type { StatService } from '../stats/statService';

/** Spawn-count factor for a team of `n` heroes (enemies.md#difficulty-scaling). */
export function countScale(n: number): number {
  return SCALING.teamSize.countBase + SCALING.teamSize.countPer * n;
}

/** Scaled spawn count: at least 1. */
export function scaledCount(count: number, teamSize: number): number {
  return Math.max(1, Math.round(count * countScale(teamSize)));
}

/**
 * Applies round and team-size scaling to a freshly spawned wave creep as stat modifiers (source `scaling`),
 * then refills its HP to the new max. Reuses the stat pipeline; enemies have no difficulty logic of their own.
 */
export function applySpawnScaling(world: World, stats: StatService, e: EntityId, round: number, teamSize: number): void {
  const hp = (1 + SCALING.hpPerRound * (round - 1)) * (SCALING.teamSize.hpBase + SCALING.teamSize.hpPer * teamSize);
  const dmg = 1 + SCALING.damagePerRound * (round - 1);
  if (hp !== 1) stats.addModifier(e, { stat: 'maxHp', op: 'pctMul', value: hp - 1, source: 'scaling' });
  if (dmg !== 1) stats.addModifier(e, { stat: 'attackDamage', op: 'pctMul', value: dmg - 1, source: 'scaling' });
  stats.recompute(e);
  const h = world.get(e, Health);
  if (h) h.hp = stats.get(e, 'maxHp');
}
