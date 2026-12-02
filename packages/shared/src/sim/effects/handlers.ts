import type { EntityId } from '../../ecs';
import { evaluateScalar, type Scalar } from '../../data/scalar';
import type { Vec2 } from '../../math/vec2';
import { statIndex, type StatKey } from '../stats/stats';
import type { TargetQuery } from '../targeting/selectTargets';
import type { TargetSelector } from '../targeting/types';
import type { EffectContext } from './context';
import type {
  ApplyStatusEffect,
  DamageEffect,
  DashEffect,
  EffectDef,
  HealEffect,
  ReduceCooldownEffect,
  RemoveStatusEffect,
  SpawnProjectileEffect,
} from './types';

/** What effect handlers may do (ISP): they never touch the World directly. */
export interface EffectApi {
  /** Applies a damage effect to `target`; returns the HP removed. */
  damage(ctx: EffectContext, target: EntityId, def: DamageEffect): number;
  /** Applies a heal effect to `target`; returns the HP restored. */
  heal(ctx: EffectContext, target: EntityId, def: HealEffect): number;
  /** Units chosen by a selector, written into `out`; returns the count. */
  select(ctx: EffectContext, selector: TargetSelector, out: EntityId[]): number;
  spawnProjectile(ctx: EffectContext, def: SpawnProjectileEffect): void;
  /** Puts `def.status` on `ctx.target` or `ctx.source` (per `def.to`). */
  applyStatus(ctx: EffectContext, def: ApplyStatusEffect): void;
  /** Removes one instance of `def.status` from `ctx.target` or `ctx.source` (per `def.to`). */
  removeStatus(ctx: EffectContext, def: RemoveStatusEffect): void;
  /** Shortens the cooldown of `def.slot` on `ctx.source` (the one cooldown accessor, clamped at now). */
  reduceCooldown(ctx: EffectContext, def: ReduceCooldownEffect): void;
  /** Ends the source's swing recovery: its next auto-attack may start at once. */
  resetAttack(ctx: EffectContext): void;
  /** Starts a forced motion of `ctx.source` toward `ctx.point`, clamped to the dash range. */
  dash(ctx: EffectContext, def: DashEffect): void;
  enqueue(def: EffectDef, ctx: EffectContext): void;
}

/** A Scalar evaluated with the context's level and source-stat snapshot (and the target's live stats for `targetRatios`). */
export function scalarIn(ctx: EffectContext, s: Scalar, targetStat?: (k: StatKey) => number): number {
  return evaluateScalar(s, ctx.level, (k: StatKey) => ctx.sourceStats[statIndex(k)]!, targetStat);
}

/** The context's aim direction, or (1, 0) when none (callers that need a facing pass `dir`). */
export function dirOf(ctx: EffectContext): Vec2 {
  return ctx.dir ?? { x: 1, y: 0 };
}

/** Selector (data) → numeric query, or null for the `self`/`target` kinds. */
export function toQuery(ctx: EffectContext, s: TargetSelector, origin: (which: 'source' | 'target' | 'point') => Vec2 | undefined): TargetQuery | null {
  const seeker = { self: ctx.source, team: ctx.team, zone: ctx.zone };
  if (s.kind === 'circle') {
    const c = origin(s.center);
    if (!c) return null;
    return { seeker, filter: s.filter, shape: { kind: 'circle', x: c.x, y: c.y, r: scalarIn(ctx, s.radius) }, sort: s.sort, max: s.max };
  }
  if (s.kind === 'cone' || s.kind === 'line') {
    const p = origin('source');
    if (!p) return null;
    const d = dirOf(ctx);
    if (s.kind === 'cone') {
      return { seeker, filter: s.filter, shape: { kind: 'cone', x: p.x, y: p.y, dirX: d.x, dirY: d.y, halfAngle: (s.angleDeg * Math.PI) / 360, range: scalarIn(ctx, s.range) }, sort: s.sort, max: s.max };
    }
    return { seeker, filter: s.filter, shape: { kind: 'line', x: p.x, y: p.y, dirX: d.x, dirY: d.y, length: scalarIn(ctx, s.length), width: s.width }, sort: s.sort, max: s.max };
  }
  return null;
}

type Handler<K extends EffectDef['type']> = (def: Extract<EffectDef, { type: K }>, ctx: EffectContext, api: EffectApi) => void;

const selected: EntityId[] = [];

/** One handler per effect type; the mapped type makes a missing handler a compile error (ADR 0005). */
export const EFFECT_HANDLERS: { readonly [K in EffectDef['type']]: Handler<K> } = {
  damage(def, ctx, api) {
    if (ctx.target !== undefined) api.damage(ctx, ctx.target, def);
  },
  heal(def, ctx, api) {
    const target = def.to === 'source' ? ctx.source : ctx.target;
    if (target !== undefined) api.heal(ctx, target, def);
  },
  spawnProjectile(def, ctx, api) {
    api.spawnProjectile(ctx, def);
  },
  applyStatus(def, ctx, api) {
    api.applyStatus(ctx, def);
  },
  removeStatus(def, ctx, api) {
    api.removeStatus(ctx, def);
  },
  reduceCooldown(def, ctx, api) {
    api.reduceCooldown(ctx, def);
  },
  resetAttack(_def, ctx, api) {
    api.resetAttack(ctx);
  },
  dash(def, ctx, api) {
    api.dash(ctx, def);
  },
  select(def, ctx, api) {
    const n = api.select(ctx, def.selector, selected);
    // Copy out before enqueueing: `selected` is shared scratch.
    for (let i = 0; i < n; i++) {
      const target = selected[i]!;
      const child: EffectContext = { ...ctx, target, depth: ctx.depth + 1 };
      for (const e of def.effects) api.enqueue(e, child);
    }
  },
};
