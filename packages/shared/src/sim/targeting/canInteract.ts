import type { EntityId } from '../../ecs';
import type { Seeker, TargetEnv } from './targetEnv';
import type { TargetFilter } from './types';

/**
 * The one interaction rule (abilities.md): a unit (has a kind), active, in the seeker's zone (duel
 * isolation for free), passing the filter's team and kind rules; the seeker itself only with `includeSelf`.
 */
export function canInteract(env: TargetEnv, seeker: Seeker, e: EntityId, filter: TargetFilter): boolean {
  if (e === seeker.self && !filter.includeSelf) return false;
  const kind = env.kind(e);
  if (kind === undefined || !env.active(e) || env.zone(e) !== seeker.zone) return false;
  if (filter.kinds && !filter.kinds.includes(kind)) return false;
  if (filter.team === 'any' || e === seeker.self) return true;
  const sameTeam = env.team(e) === seeker.team;
  return filter.team === 'ally' ? sameTeam : !sameTeam;
}
