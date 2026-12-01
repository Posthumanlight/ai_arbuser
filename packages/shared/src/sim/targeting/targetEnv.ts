import type { EntityId } from '../../ecs';
import type { CircleObstacle, ZoneId, ZoneShape } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';
import type { TeamId, UnitKindId } from '../components/core';

/**
 * What target selection needs to know about units (DIP): the server implements it over the ECS world
 * (worldTargetEnv), the client over its mirror (aim assist), so both select with the same code.
 */
export interface TargetEnv {
  /** Broadphase: units that may overlap the circle (callers do the exact test). Writes into `out`, returns the count. */
  candidates(x: number, y: number, r: number, out: EntityId[]): number;
  pos(e: EntityId): Vec2 | undefined;
  radius(e: EntityId): number;
  team(e: EntityId): TeamId | undefined;
  zone(e: EntityId): ZoneId | undefined;
  kind(e: EntityId): UnitKindId | undefined;
  /** Alive and not dead/dying. */
  active(e: EntityId): boolean;
  /** Not `untargetable` (CcFlags; synced to the client). */
  targetable(e: EntityId): boolean;
  hp(e: EntityId): number;
  readonly obstacles: readonly CircleObstacle[];
  zoneShape(zone: ZoneId): ZoneShape | undefined;
}

/** Who is looking: their unit (excluded unless `includeSelf`), team and zone. */
export interface Seeker {
  readonly self: EntityId | null;
  readonly team: TeamId;
  readonly zone: ZoneId;
}
