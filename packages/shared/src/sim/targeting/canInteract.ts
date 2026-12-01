import type { EntityId } from '../../ecs';
import type { Seeker, TargetEnv } from './targetEnv';
import type { TargetFilter } from './types';

/**
 * The one interaction rule (abilities.md): a unit (has a kind), active, targetable (not `untargetable`), in
 * the seeker's zone (duel isolation for free), passing the filter's team and kind rules; the seeker itself
 * only with `includeSelf`. Being untargetable hides a unit from everyone else's selections, not its own.
 */
export function canInteract(env: TargetEnv, seeker: Seeker, e: EntityId, filter: TargetFilter): boolean {
  if (e === seeker.self && !filter.includeSelf) return false;
  const kind = env.kind(e);
  if (kind === undefined || !env.active(e) || env.zone(e) !== seeker.zone) return false;
  if (e !== seeker.self && !env.targetable(e)) return false;
  if (filter.kinds && !filter.kinds.includes(kind)) return false;
  if (filter.team === 'any' || e === seeker.self) return true;
  const sameTeam = env.team(e) === seeker.team;
  return filter.team === 'ally' ? sameTeam : !sameTeam;
}

const FOLLOWABLE: TargetFilter = { team: 'any' };

/**
 * Whether a follow goal (a chase, an engagement) may stay on `target`: it still passes canInteract (alive,
 * same zone, targetable). The server's EngagementSlotSystem ends the follow in the movement phase, before
 * steering, and the client predictor ends its predicted chase on the same rule, so both stop the same tick.
 */
export function canFollow(env: TargetEnv, seeker: Seeker, target: EntityId): boolean {
  return canInteract(env, seeker, target, FOLLOWABLE);
}
