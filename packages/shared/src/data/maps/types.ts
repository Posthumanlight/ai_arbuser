import type { Vec2 } from '../../math/vec2';

/** A map zone id from map data (`arena`, `duel` in the sandbox map; `arena1`…`arena4`, `pvp` in MATCH_MAP). Validated by the registry. */
export type ZoneId = string;

export type ZoneShape =
  | { readonly kind: 'circle'; readonly cx: number; readonly cy: number; readonly r: number }
  | { readonly kind: 'rect'; readonly x: number; readonly y: number; readonly w: number; readonly h: number };

export interface ZoneDef {
  readonly id: ZoneId;
  readonly shape: ZoneShape;
  readonly spawnPoints: readonly Vec2[];
}

export interface BlockedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Static round obstacle (pillar). Solid for movement and pathfinding; rendered from map data. */
export interface CircleObstacle {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

export interface ArenaMapDef {
  /** World units per nav cell. */
  readonly cellSize: number;
  /** Unit radius the nav grid is built for: cells closer than this to walls/obstacles are not walkable. */
  readonly navClearance: number;
  readonly zones: readonly ZoneDef[];
  /** Static rectangular blockers (none in the arena today). */
  readonly blocked: readonly BlockedRect[];
  /** Static round obstacles (pillars). */
  readonly obstacles: readonly CircleObstacle[];
}
