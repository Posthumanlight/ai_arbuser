import type { EntityId, World } from '../../ecs';
import type { SimServices } from '../context';
import type { EventSink } from '../events';

/**
 * The one way a unit leaves the world (debug clear, leaving player, a killed creep). Its statuses are
 * released first (modifiers, trigger subscriptions, `statusRemoved` with reason `despawn`). Engagement slots
 * prune destroyed units on their own; the cached max move speed must be rescanned.
 */
export function despawnUnit(world: World, services: Pick<SimServices, 'stats' | 'statuses'>, events: EventSink, e: EntityId): void {
  if (!world.alive(e)) return;
  services.statuses.removeAll(e, 'despawn');
  world.destroy(e);
  world.flush();
  services.stats.invalidateMax();
  events.emit({ type: 'unitDespawned', unit: e });
}
