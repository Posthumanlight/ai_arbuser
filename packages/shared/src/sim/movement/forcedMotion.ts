import { defineComponent, type EntityId, type World } from '../../ecs';
import type { ZoneId } from '../../data/maps/types';
import { Collider, Facing, Motion, PathState, Position, Zone, type TeamId } from '../components/core';
import type { System } from '../context';
import { isActive, isAliveNow } from '../combat/life';
import type { EffectContext } from '../effects/context';
import type { DashEffect } from '../effects/types';
import { findFreeSpot } from '../spawn/findFreeSpot';
import { selectTargets, type TargetQuery } from '../targeting/selectTargets';
import { createDashStep, DASH_ARRIVE_EPS, stepDash } from './kernel/dash';
import type { MovementEnv } from './kernel/env';
import { createWorldEnv } from './kernel/worldEnv';

/**
 * A unit moved by an effect instead of its steering (movement.md, forced motion). M7 has one kind, the
 * dash. Server only (it holds the cast context); clients get `DashView`.
 * - While it exists the unit counts as phasing (CcFlagsSystem folds it into `CcFlags.phasing`), its steering
 *   and auto-attack swings are suspended (its move goal and attack target are kept, unless
 *   the dash has `cancelOrders`: those were dropped when it started, and orders given later are kept; see `OrderView`) and casts are rejected
 *   as `busy`. Death removes it.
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
 * sees phasing go true → false (CcFlagsSystem's free-spot check), even for a one-step dash.
 */
export const DASH_LEAD_TICKS = 2;

/**
 * Effect `dash`: starts a forced motion of `ctx.source` toward `ctx.point`, clamped to `range`, in tick
 * `tick` (a new dash replaces the current one). No point, a source that is dead or dying, or a point on
 * the source itself (a zero-length dash) starts nothing: such a dash is over at once and hits nothing.
 * Returns whether a dash started (the caller drops the caster's orders for `def.cancelOrders`).
 */
export function startDash(world: World, ctx: EffectContext, def: DashEffect, range: number, tick: number): boolean {
  const e = ctx.source;
  const point = ctx.point;
  if (point === undefined || !isAliveNow(world, e)) return false;
  const p = world.get(e, Position);
  if (!p) return false;
  const dx = point.x - p.x;
  const dy = point.y - p.y;
  const dist = Math.hypot(dx, dy);
  const k = dist > 0 ? Math.min(1, Math.max(0, range) / dist) : 0;
  if (!(dist * k > DASH_ARRIVE_EPS)) return false;
  const toX = p.x + dx * k;
  const toY = p.y + dy * k;
  const startTick = tick + DASH_LEAD_TICKS;
  world.add(e, ForcedMotion, { fromX: p.x, fromY: p.y, toX, toY, speed: def.speed, startTick, hit: [], ctx, def });
  world.add(e, DashView, { toX, toY, speed: def.speed, startTick });
  const f = world.get(e, Facing);
  if (f) f.angle = Math.atan2(dy, dx);
  return true;
}

/**
 * Ends any forced motion of `e` in tick `tick` (arrival, a stop, death). A kept move goal is planned again
 * from where the unit stands now.
 */
export function endForcedMotion(world: World, e: EntityId, tick: number): void {
  if (!world.has(e, ForcedMotion)) return;
  world.remove(e, ForcedMotion);
  world.remove(e, DashView);
  const m = world.get(e, Motion);
  if (!m) return;
  m.vx = 0;
  m.vy = 0;
  m.lastDist = Infinity;
  m.stuckTicks = 0;
  const path = world.get(e, PathState);
  const goal = m.goal;
  if (path && (goal?.kind === 'point' || goal?.kind === 'follow')) {
    path.points = [];
    path.index = 0;
    path.pending = true;
    path.requestedAt = tick;
  }
}

/**
 * Phase `movement`, after planning and before steering: advances every forced motion by one `stepDash`
 * (static geometry only: pillars and the zone edge stop it, units never do) and runs the dash's `onPass`
 * once per unit its swept path touches this tick: `selectTargets` with a line from the old to the new
 * position, `def.width` wide, `def.filter` (canInteract: alive, same zone, targetable); the `hit` list
 * dedupes. `onPass` runs with the dash's cast context and the passed unit as the target (as a projectile's
 * `onHit` does), so its trace root, vampirism and item procs are the ability's. The dash ends on arrival or
 * on contact with a pillar or the edge; a unit whose dash ends inside others then moves to the free spot that
 * continues along the dash, past those bodies (`findFreeSpot` with the dash direction; movement.md, forced
 * motion). The client's own-hero prediction places it the same way, so a dash onto a unit never hops back.
 */
export function createForcedMotionSystem(): System {
  const step = createDashStep();
  const found: EntityId[] = [];
  const done: EntityId[] = [];
  // Scratch query, refilled per dash (no allocation per unit per tick).
  const seeker: { self: EntityId | null; team: TeamId; zone: ZoneId } = { self: null, team: 'team1', zone: 'arena' };
  const line = { kind: 'line' as const, x: 0, y: 0, dirX: 1, dirY: 0, length: 0, width: 0 };
  const query: { -readonly [K in keyof TargetQuery]: TargetQuery[K] } = { seeker, filter: { team: 'enemy' }, shape: line };
  const dir = { x: 0, y: 0 };
  // The ending unit still phases this tick: it must see the solid units it ends on (built once per world).
  let placeEnv: MovementEnv | null = null;
  let envWorld: World | null = null;
  return {
    name: 'ForcedMotionSystem',
    phase: 'movement',
    run(world, ctx) {
      const dashes = world.query(ForcedMotion, Position).entities;
      if (dashes.length === 0) return;
      done.length = 0;
      const services = ctx.services;
      for (const e of dashes) {
        const fm = world.getOrThrow(e, ForcedMotion);
        if (!isActive(world, e)) {
          done.push(e);
          continue;
        }
        if (ctx.tick < fm.startTick) continue;
        const p = world.getOrThrow(e, Position);
        const zone = world.getOrThrow(e, Zone).zone;
        stepDash(p.x, p.y, fm.toX, fm.toY, fm.speed, ctx.dt, world.getOrThrow(e, Collider).radius, services.zones.get(zone), services.obstacles, step);
        const dx = step.x - p.x;
        const dy = step.y - p.y;
        const len = Math.hypot(dx, dy);
        if (len > DASH_ARRIVE_EPS) {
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
        if (!step.done) continue;
        if (envWorld !== world || !placeEnv) {
          placeEnv = createWorldEnv(world, services, { solidSelf: true });
          envWorld = world;
        }
        dir.x = fm.toX - fm.fromX;
        dir.y = fm.toY - fm.fromY;
        const spot = findFreeSpot(world, services, placeEnv, p, world.getOrThrow(e, Collider).radius, zone, e, dir);
        p.x = spot.x;
        p.y = spot.y;
        done.push(e);
      }
      for (const e of done) endForcedMotion(world, e, ctx.tick);
    },
  };
}
