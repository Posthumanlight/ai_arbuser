import type { EntityId, World } from '../../ecs';
import type { ZoneId } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';
import { Team, Zone, type TeamId } from '../components/core';
import type { StatService } from '../stats/statService';
import { UnitKind } from '../components/core';
import type { LevelSource } from '../stats/statService';

/** Level used by a unit's effects: the team level for heroes, 1 for enemies (until rounds give them one). */
export function unitLevel(world: World, levels: LevelSource, e: EntityId): number {
  return world.get(e, UnitKind)?.kind === 'hero' ? levels.teamLevel() : 1;
}

/**
 * Passed down every effect (abilities.md). Snapshot rule: `sourceStats` is a copy of the source's final
 * stats taken once, when the attack or cast first enqueues; nested effects share it. Scalars and damage
 * read it instead of live stats, so a projectile still resolves after its source died, and a buff gained
 * mid-flight does not change a bolt already fired.
 */
export interface EffectContext {
  readonly source: EntityId;
  readonly team: TeamId;
  readonly zone: ZoneId;
  readonly origin: { readonly kind: 'ability' | 'attack'; readonly id: string };
  /** Team level (heroes) or 1 (enemies, until rounds exist), snapshotted with the stats. */
  readonly level: number;
  readonly sourceStats: Float32Array;
  readonly target?: EntityId;
  readonly point?: Vec2;
  readonly dir?: Vec2;
  /** Nesting depth (guarded by EFFECT_DEPTH_LIMIT). */
  readonly depth: number;
}

/** A fresh top-level context for `source` (depth 0, stats snapshotted now). */
export function createEffectContext(
  world: World,
  stats: StatService,
  source: EntityId,
  origin: EffectContext['origin'],
  level: number,
  extra: { readonly target?: EntityId; readonly point?: Vec2; readonly dir?: Vec2 } = {},
): EffectContext {
  return {
    source,
    team: world.getOrThrow(source, Team).team,
    zone: world.getOrThrow(source, Zone).zone,
    origin,
    level,
    sourceStats: stats.snapshot(source),
    ...extra,
    depth: 0,
  };
}
