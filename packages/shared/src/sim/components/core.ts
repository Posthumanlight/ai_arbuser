import { defineComponent, type ComponentType, type EntityId } from '../../ecs';
import type { ZoneId } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';
import type { PlayerId } from '../intents/types';
import type { StatsData } from '../stats/stats';

export type TeamId = 'heroes' | 'enemies';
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

/** Every component clients receive, in a stable order. Drives the server sync adapter. */
export const SYNCED_COMPONENTS: readonly ComponentType<object>[] = [Position, Facing, Collider, Zone, Owner, UnitKind, Visual, Team];
