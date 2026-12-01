import { defineComponent, type EntityId, type World } from '../../ecs';
import type { ZoneId } from '../../data/maps/types';
import { Collider, Facing, Motion, PathState, Position, Zone, type TeamId } from '../components/core';
import type { System } from '../context';
import { isActive } from '../combat/life';
import type { EffectContext } from '../effects/context';
import type { DashEffect } from '../effects/types';
import { selectTargets, type TargetQuery } from '../targeting/selectTargets';
import { createDashStep, stepDash } from './kernel/dash';

/**
 * A unit moved by an effect instead of its steering (movement.md, forced motion). M7 has one kind, the
 * dash. Server only (it holds the cast context); clients get `DashView`.
 * - While it exists the unit counts as phasing (CcFlagsSystem folds it into `CcFlags.phasing`), its steering
 *   and auto-attack swings are suspended (its move goal is kept) and casts are rejected as `busy`.
 * - `startTick` is the first tick that moves (see DASH_LEAD_TICKS); `hit` lists the units already passed.
 */
export interface ForcedMotionData {
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly speed: number;
  readonly startTick: number;
  readonly hit: EntityId[];
  readonly ctx: EffectContext;
  readonly def: DashEffect;
}

export const ForcedMotion = defineComponent<ForcedMotionData>('forcedMotion');

/** What clients need to predict a dash with the same `stepDash` (synced while the dash lasts). */
export interface DashViewData {
  toX: number;
  toY: number;
  speed: number;
  startTick: number;
}

export const DashView = defineComponent<DashViewData>('dashView', {
  sync: { fields: { toX: 'f32', toY: 'f32', speed: 'f32', startTick: 'u32' } },
});

/**
 * Ticks from the tick a dash starts (its effect resolves in the `effects` phase) to its first step. The
 * next tick's `status` phase folds it into `CcFlags.phasing`, after that tick's `movement` phase, so the
 * first step waits one tick: every step is then taken while the unit already phases, and its end always
 * sees phasing go true → false (CcFlagsSystem's free-spot placement), even for a one-step dash.
 */
export const DASH_LEAD_TICKS = 2;

/**
 * Starts a dash of `e` to (toX, toY) in tick `tick` (a new one replaces the current one). The caller
 * clamps the point to the range and skips zero-length dashes.
 */
export function startDash(world: World, e: EntityId, ctx: EffectContext, def: DashEffect, toX: number, toY: number, tick: number): void {
  const p = world.getOrThrow(e, Position);
  const startTick = tick + DASH_LEAD_TICKS;
  world.add(e, ForcedMotion, { fromX: p.x, fromY: p.y, toX, toY, speed: def.speed, startTick, hit: [], ctx, def });
  world.add(e, DashView, { toX, toY, speed: def.speed, startTick });
  const f = world.get(e, Facing);
  if (f && (toX !== p.x || toY !== p.y)) f.angle = Math.atan2(toY - p.y, toX - p.x);
}

/** Ends any forced motion of `e` in tick `tick` (arrival, a stop, death). Its kept move goal is planned again from here. */
export function endForcedMotion(world: World, e: EntityId, tick: number): void {
  if (!world.has(e, ForcedMotion)) return;
  world.remove(e, ForcedMotion);
  world.remove(e, DashView);
  const m = world.get(e, Motion);
  const path = world.get(e, PathState);
  if (!m) return;
  m.vx = 0;
  m.vy = 0;
  m.lastDist = Infinity;
  m.stuckTicks = 0;
  const goal = m.goal;
  if (path && (goal?.kind === 'point' || goal?.kind === 'follow')) {
    path.points = [];
    path.index = 0;
    path.pending = true;
    path.requestedAt = tick;
  }
}

/**
 * Phase `movement`, before steering: advances every forced motion by one `stepDash` (static geometry
 * only) and runs the dash's `onPass` once per unit its swept body touches this tick (`selectTargets`
 * with a line from the old to the new position, `filter`, `canInteract`; the `hit` list dedupes).
 * `onPass` runs with the dash's own cast context (as a projectile's `onHit` does), so its trace root,
 * origin, vampirism and item procs are the ability's. The dash ends on arrival or on contact.
 */
export function createForcedMotionSystem(): System {
  const step = createDashStep();
  const found: EntityId[] = [];
  const done: EntityId[] = [];
  // Scratch query, refilled per dash (no allocation per unit per tick).
  const seeker: { self: EntityId | null; team: TeamId; zone: ZoneId } = { self: null, team: 'team1', zone: 'arena' };
  const line = { kind: 'line' as const, x: 0, y: 0, dirX: 1, dirY: 0, length: 0, width: 0 };
  const query: { -readonly [K in keyof TargetQuery]: TargetQuery[K] } = { seeker, filter: { team: 'enemy' }, shape: line };
  return {
    name: 'ForcedMotionSystem',
    phase: 'movement',
    run(world, ctx) {
      done.length = 0;
      const services = ctx.services;
      for (const e of world.query(ForcedMotion, Position).entities) {
        const fm = world.getOrThrow(e, ForcedMotion);
        if (!isActive(world, e)) {
          done.push(e);
          continue;
        }
        if (ctx.tick < fm.startTick) continue;
        const p = world.getOrThrow(e, Position);
        const zone = world.getOrThrow(e, Zone).zone;
        const radius = world.getOrThrow(e, Collider).radius;
        stepDash(p.x, p.y, fm.toX, fm.toY, fm.speed, ctx.dt, radius, services.zones.get(zone), services.obstacles, step);
        const dx = step.x - p.x;
        const dy = step.y - p.y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-9) {
          seeker.self = e;
          seeker.team = fm.ctx.team;
          seeker.zone = zone;
          query.filter = fm.def.filter;
          line.x = p.x;
          line.y = p.y;
          line.dirX = dx / len;
          line.dirY = dy / len;
          line.length = len;
          line.width = fm.def.width;
          const n = selectTargets(services.targets, query, found);
          for (let i = 0; i < n; i++) {
            const target = found[i]!;
            if (fm.hit.includes(target)) continue;
            fm.hit.push(target);
            const onPass: EffectContext = { ...fm.ctx, target, depth: fm.ctx.depth + 1 };
            for (const eff of fm.def.onPass) services.effects.enqueue(eff, onPass);
          }
          p.x = step.x;
          p.y = step.y;
        }
        if (step.done) done.push(e);
      }
      for (const e of done) endForcedMotion(world, e, ctx.tick);
    },
  };
}
