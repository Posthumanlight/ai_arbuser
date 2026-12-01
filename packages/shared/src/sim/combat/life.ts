import type { EntityId, World } from '../../ecs';
import { Dead, Dying, Health } from '../components/core';

/**
 * True for a unit that takes part in the fight: it exists, is not dying this tick and is not dead.
 * Every system that moves, blocks, targets or commands units checks this (M4: dead heroes stay in the
 * world, waiting to respawn, but must neither block nor be targeted).
 */
export function isActive(world: World, e: EntityId): boolean {
  return world.alive(e) && !world.has(e, Dead) && !world.has(e, Dying);
}

/**
 * `isActive`, and not killed earlier in the current phase: DamageService adds `Dying` through the deferred
 * structural queue, so until the phase flushes a lethal hit shows only as `hp <= 0`. Effect-phase code that
 * reacts to hits (status application, trigger owners) uses this.
 */
export function isAliveNow(world: World, e: EntityId): boolean {
  if (!isActive(world, e)) return false;
  const h = world.get(e, Health);
  return !h || h.hp > 0;
}
