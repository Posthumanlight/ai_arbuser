import { defineComponent, type EntityId } from '../../ecs';
import type { EffectContext } from '../effects/context';
import type { ZoneId } from '../../data/maps/types';
import type { HeroTeamId } from '../../data/teams';
import type { Vec2 } from '../../math/vec2';
import type { PlayerId } from '../intents/types';
import type { Modifier } from '../stats/modifiers';
import type { StatsData } from '../stats/stats';

/** A player team (ADR 0013), creeps, or neutral. */
export type TeamId = HeroTeamId | 'enemies';
export type UnitKindId = 'hero' | 'creep' | 'boss';

/**
 * `follow` chases a moving unit. `x`/`y` is the live destination (an engagement slot, or a stand-off point),
 * rewritten every tick by EngagementSlotSystem; PathSystem re-plans when it drifts. `hold`: the unit is already
 * engaged (close to its first-ring slot) and stays put, so a hero pushing into it is blocked, not retreated from.
 */
export type MoveGoal =
  | { kind: 'point'; x: number; y: number }
  | { kind: 'dir'; dx: number; dy: number }
  | { kind: 'flow' }
  | { kind: 'follow'; target: EntityId; range: number; x: number; y: number; hold: boolean };

// Synced (names are the wire/mirror keys — keep stable).
export const Position = defineComponent<Vec2>('position', { sync: { fields: { x: 'pos16', y: 'pos16' } } });
export const Facing = defineComponent<{ angle: number }>('facing', { sync: { fields: { angle: 'angle8' } } });
/** Body radius. No mass: units never push each other (MOBA-style collision, ADR 0009). */
export const Collider = defineComponent<{ radius: number }>('collider', { sync: { fields: { radius: 'f32' } } });
export const Zone = defineComponent<{ zone: ZoneId }>('zone', { sync: { fields: { zone: 'str' } } });
export const Owner = defineComponent<{ player: PlayerId }>('owner', { sync: { fields: { player: 'str' } } });
export const UnitKind = defineComponent<{ kind: UnitKindId; defId: string }>('unitKind', {
  sync: { fields: { kind: 'str', defId: 'str' } },
});
export const Visual = defineComponent<{ visualId: string }>('visual', { sync: { fields: { visualId: 'str' } } });

// Synced: lets the client style allies vs enemies.
export const Team = defineComponent<{ team: TeamId }>('team', { sync: { fields: { team: 'str' } } });
/** `lastDist`/`stuckTicks` track progress toward the current waypoint (no-progress arrival rule). */
export const Motion = defineComponent<{ vx: number; vy: number; goal: MoveGoal | null; lastDist: number; stuckTicks: number }>('motion');
/** `planX`/`planY`: the destination the current path was planned to (follow goals re-plan when the goal drifts from it). */
export const PathState = defineComponent<{
  points: Vec2[];
  index: number;
  pending: boolean;
  requestedAt: number;
  lastReplanTick: number;
  planX: number;
  planY: number;
}>('path');
export const Stats = defineComponent<StatsData>('stats');
/** Current hit points (float in the sim, rounded on the wire). Max comes from the maxHp stat. */
export const Health = defineComponent<{ hp: number }>('health', { sync: { fields: { hp: 'u32' } } });
/** A hero's optional specific resource (ADR 0014); only units whose def declares one have it. Written only by ResourceService. */
export const HeroResource = defineComponent<{ id: string; cur: number; max: number }>('heroResource', {
  sync: { fields: { id: 'str', cur: 'u16', max: 'u16' } },
});
/** Marked by DamageService at 0 hp; DeathSystem (phase death) turns it into death. `killer` gets the credit. */
/** Set by DamageService on the lethal hit: `cause` is that hit's context (onKill trace). */
export const Dying = defineComponent<{ killer: EntityId | null; cause?: EffectContext }>('dying');
/** A dead hero waiting to respawn (creeps are destroyed instead). Synced: clients hide the unit and show the countdown. */
export const Dead = defineComponent<{ respawnAt: number }>('dead', { sync: { fields: { respawnAt: 'u32' } } });
/** Active stat modifiers (items, statuses, scaling, debug). Written only through StatService. */
export const Modifiers = defineComponent<{ list: Modifier[] }>('modifiers');
/** Synced projection of the finals clients need (HUD bars, prediction). Written only by StatService.recompute. */
export const UnitStats = defineComponent<{ maxHp: number; moveSpeed: number; attackRange: number }>('unitStats', {
  sync: { fields: { maxHp: 'u32', moveSpeed: 'f32', attackRange: 'f32' } },
});

