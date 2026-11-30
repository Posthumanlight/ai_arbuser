import type { EntityId, World } from '../../ecs';
import { Dead, Dying } from '../components/core';

/**
 * True for a unit that takes part in the fight: it exists, is not dying this tick and is not dead.
 * Every system that moves, blocks, targets or commands units checks this (M4: dead heroes stay in the
 * world, waiting to respawn, but must neither block nor be targeted).
 */
export function isActive(world: World, e: EntityId): boolean {
  return world.alive(e) && !world.has(e, Dead) && !world.has(e, Dying);
}
