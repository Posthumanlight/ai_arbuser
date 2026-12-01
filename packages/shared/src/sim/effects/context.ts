import type { EntityId, World } from '../../ecs';
import type { ZoneId } from '../../data/maps/types';
import type { Vec2 } from '../../math/vec2';
import { Team, Zone, type TeamId } from '../components/core';
import type { StatService } from '../stats/statService';
import { UnitKind } from '../components/core';
import type { LevelSource } from '../stats/statService';
import type { OriginKind } from './types';

/** Level used by a unit's effects: the team level for heroes, 1 for enemies (until rounds give them one). */
export function unitLevel(world: World, levels: LevelSource, e: EntityId): number {
  return world.get(e, UnitKind)?.kind === 'hero' ? levels.teamLevel() : 1;
}

/**
 * One link of an effect chain: what caused this step. `instance` identifies the status instance behind a
 * `trigger` or `status` step (proc guard); it is not part of the printed trace.
 */
export interface TraceStep {
  readonly kind: OriginKind;
  readonly id: string;
  readonly instance?: number;
}

/**
 * Passed down every effect (abilities.md). Snapshot rule: `sourceStats` is a copy of the source's final
 * stats taken once, when the attack or cast first enqueues; nested effects share it. Scalars and damage
 * read it instead of live stats, so a projectile still resolves after its source died, and a buff gained
 * mid-flight does not change a bolt already fired.
 *
 * Traceability: `trace` is the chain of origins from the root cause to this step
 * (`ability:ability.arc-bolt > trigger:item.cinder-codex > status:status.cinder-burn`); `origin` is its last step.
 */
export interface EffectContext {
  readonly source: EntityId;
  readonly team: TeamId;
  readonly zone: ZoneId;
  readonly origin: TraceStep;
  readonly trace: readonly TraceStep[];
  /** Team level (heroes) or 1 (enemies, until rounds exist), snapshotted with the stats. */
  readonly level: number;
  readonly sourceStats: Float32Array;
  readonly target?: EntityId;
  readonly point?: Vec2;
  readonly dir?: Vec2;
  /** Nesting depth within one tick (guarded by EFFECT_DEPTH_LIMIT). */
  readonly depth: number;
}

/** A fresh top-level context for `source` (depth 0, stats snapshotted now, trace = [origin]). */
export function createEffectContext(
  world: World,
  stats: StatService,
  source: EntityId,
  origin: TraceStep,
  level: number,
  extra: { readonly target?: EntityId; readonly point?: Vec2; readonly dir?: Vec2 } = {},
): EffectContext {
  return {
    source,
    team: world.getOrThrow(source, Team).team,
    zone: world.getOrThrow(source, Zone).zone,
    origin,
    trace: [origin],
    level,
    sourceStats: stats.snapshot(source),
    ...extra,
    depth: 0,
  };
}

/** What a derived step may change: a new source (trigger owner) brings its team, zone, level and stats. */
export interface DeriveOptions {
  readonly source?: EntityId;
  readonly team?: TeamId;
  readonly zone?: ZoneId;
  readonly level?: number;
  readonly sourceStats?: Float32Array;
  readonly target?: EntityId;
  /** Default `parent.depth + 1`; status pulses start a new chain in a later tick (depth 0). */
  readonly depth?: number;
}

/** A child context caused by `origin` (a trigger proc or a status pulse): the trace grows by one step. */
export function deriveContext(parent: EffectContext, origin: TraceStep, o: DeriveOptions = {}): EffectContext {
  return {
    ...parent,
    ...(o.source !== undefined ? { source: o.source } : {}),
    ...(o.team !== undefined ? { team: o.team } : {}),
    ...(o.zone !== undefined ? { zone: o.zone } : {}),
    ...(o.level !== undefined ? { level: o.level } : {}),
    ...(o.sourceStats !== undefined ? { sourceStats: o.sourceStats } : {}),
    ...(o.target !== undefined ? { target: o.target } : {}),
    origin,
    trace: [...parent.trace, origin],
    depth: o.depth ?? parent.depth + 1,
  };
}

/** `kind:id` of one step (event payloads, debug panel). */
export function formatOrigin(s: TraceStep): string {
  return `${s.kind}:${s.id}`;
}

/** The whole chain, root first: `ability:ability.arc-bolt > trigger:item.cinder-codex > status:status.cinder-burn`. */
export function formatTrace(trace: readonly TraceStep[]): string {
  return trace.map(formatOrigin).join(' > ');
}
