import { defineComponent, type EntityId } from '../../ecs';

/**
 * Server-only AI state. `nextThinkAt` is a tick: the next one with `tick % thinkInterval === entity % thinkInterval`
 * (see nextThinkTick), so brains spawned together still think on different ticks.
 */
export const Brain = defineComponent<{ kind: 'chaser'; target: EntityId | null; targetSince: number; nextThinkAt: number }>('brain');

/** First tick strictly after `now` that is congruent to `entity` modulo `interval`. */
export function nextThinkTick(now: number, entity: number, interval: number): number {
  const wanted = entity % interval;
  return now + 1 + ((((wanted - (now + 1)) % interval) + interval) % interval);
}
