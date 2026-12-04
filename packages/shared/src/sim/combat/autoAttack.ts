import { defineComponent, type EntityId, type World } from '../../ecs';
import type { Vec2 } from '../../math/vec2';
import { Collider, Facing, Motion, Position, Team, Zone, type TeamId } from '../components/core';
import type { SimContext, System } from '../context';
import { createEffectContext, unitLevel } from '../effects/context';
import type { DamageEffect } from '../effects/types';
import { issueFollow, issueMoveTo, stopMoving } from '../intents/goals';
import { TICK_RATE } from '../phases';
import { ForcedMotion } from '../movement/forcedMotion';
import { canInteract } from '../targeting/canInteract';
import { selectTargets, type TargetQuery } from '../targeting/selectTargets';
import type { ZoneId } from '../../data/maps/types';
import type { TargetFilter } from '../targeting/types';
import { isActive } from './life';
import { attackStyleIndex } from '../../data/combat';
import { Statuses } from '../status/statuses';
import { clearAttackAction, setAttackAction } from './actionView';

/** From the unit def (`attack`): melee only in M4. */
export const AutoAttack = defineComponent<{ windupFrac: number }>('autoAttack');

export interface AttackStateData {
  /** Current target (focus, AI order or auto-acquired). */
  target: EntityId | null;
  /** Walk into range when the target is out of range (player focus, attack-move engage). AI orders never move. */
  chase: boolean;
  /** Picked by idle auto-acquire (not ordered): dropped as soon as it leaves range, so the unit re-acquires. */
  auto: boolean;
  phase: 'idle' | 'windup' | 'recovery';
  /** Fractional tick at which the current phase ends. */
  phaseEndsAt: number;
  /** Fractional tick the current swing started at. */
  swingStart: number;
  /** `ATTACK_STYLES` index the current swing's view shows (set at swing start, updated when the style changes mid-windup). */
  swingStyle: number;
  /** Fractional tick the next swing may start (end of the last recovery): carries sub-tick time between attacks. */
  readyAt: number;
  /** Attack-move destination; engagements interrupt the walk, which resumes when the target is gone. */
  moveTo: Vec2 | null;
}

export const AttackState = defineComponent<AttackStateData>('attackState');

/**
 * The `ATTACK_STYLES` index of the swing `e` starts now: the first held status, in application order (the
 * unit's `Statuses.list` order, deterministic), whose def declares an `attackStyle`; 0 (`default`) when none.
 */
export function attackStyleOf(world: World, ctx: SimContext, e: EntityId): number {
  const list = world.get(e, Statuses)?.list;
  if (!list) return 0;
  for (const inst of list) {
    const style = ctx.data.status(inst.statusId).attackStyle;
    if (style !== undefined) return attackStyleIndex(style);
  }
  return 0;
}

export function createAttackState(): AttackStateData {
  return { target: null, chase: false, auto: false, phase: 'idle', phaseEndsAt: 0, swingStart: 0, swingStyle: 0, readyAt: 0, moveTo: null };
}

/** A move/stop order (or death): drop the target and any attack-move; a windup is cancelled, recovery is not. */
export function cancelAttack(world: World, e: EntityId, s: AttackStateData): void {
  s.target = null;
  s.chase = false;
  s.auto = false;
  s.moveTo = null;
  if (s.phase === 'windup') {
    s.phase = 'idle';
    clearAttackAction(world, e);
  }
}

/**
 * Synced to clients (the own hero's predictor reads it): `droppedAt` is the sim tick of the unit's most recent
 * `dropOrders`. Durable (never removed), so a client that missed the dash itself still learns of the drop.
 */
export const OrderView = defineComponent<{ droppedAt: number }>('orderView', { sync: { fields: { droppedAt: 'u32' } } });

/**
 * Drops every standing movement order of `e` in tick `tick`: the move goal, an attack-move, the attack target
 * and chase (`stopMoving` + `cancelAttack`), and records the tick in `OrderView`. A cast `ActionView` survives
 * (only an attack action is cleared).
 */
export function dropOrders(world: World, e: EntityId, tick: number): void {
  const v = world.get(e, OrderView);
  if (v) v.droppedAt = tick;
  else world.add(e, OrderView, { droppedAt: tick });
  stopMoving(world, e);
  const s = world.get(e, AttackState);
  if (s) cancelAttack(world, e, s);
}

/**
 * Effect `resetAttack` (resolved in `effects`, after `combat`): a swing in recovery ends now and the next
 * swing may start at the next combat phase. A windup in progress is that next swing already, so it is kept.
 */
export function resetAttack(s: AttackStateData, tick: number): void {
  if (s.phase === 'recovery') s.phase = 'idle';
  if (s.readyAt > tick) s.readyAt = tick;
}

const ENEMY: TargetFilter = { team: 'enemy' };
const MELEE_HIT: DamageEffect = { type: 'damage', damageType: 'physical', amount: { ratios: { attackDamage: 1 } }, isAttack: true };
/** Attack-move counts as arrived within this distance of its point. */
const ATTACK_MOVE_ARRIVE = 0.6;
/** Chasing a focus target follows it with this fraction of attack range as stand-off. */
const CHASE_RANGE_FRAC = 0.8;

/** Surface-to-surface distance (centre distance minus both radii). */
function gap(world: World, a: EntityId, b: EntityId): number {
  const pa = world.getOrThrow(a, Position);
  const pb = world.getOrThrow(b, Position);
  return Math.hypot(pb.x - pa.x, pb.y - pa.y) - world.getOrThrow(a, Collider).radius - world.getOrThrow(b, Collider).radius;
}

/**
 * Phase `combat`: auto-attacks (combat.md).
 * - A swing is `period = TICK_RATE / attackSpeed` ticks: windup (`windupFrac` of it), then the hit, then recovery.
 *   Swings chain from `readyAt` (fractional), so attack speeds that are not whole ticks keep their exact rate.
 * - Out of range: a chasing attacker follows the target; a windup is cancelled.
 * - Idle units (no movement goal) acquire the nearest enemy already in range, without moving.
 * - Attack-move walks to its point, engaging the first enemy that comes into range, then walks on.
 */
export function createAutoAttackSystem(): System {
  const found: EntityId[] = [];
  // Scratch, refilled per unit (no allocation per entity per tick; principles.md §3).
  const seeker: { self: EntityId | null; team: TeamId; zone: ZoneId } = { self: null, team: 'team1', zone: 'arena' };
  const circle = { kind: 'circle' as const, x: 0, y: 0, r: 0 };
  const query: TargetQuery = { seeker, filter: ENEMY, shape: circle, sort: 'nearest', max: 1 };

  const seekerFor = (world: World, e: EntityId): typeof seeker => {
    seeker.self = e;
    seeker.team = world.getOrThrow(e, Team).team;
    seeker.zone = world.getOrThrow(e, Zone).zone;
    return seeker;
  };

  /** A kept target must still pass canInteract (alive, same zone, enemy, targetable): else it is dropped. */
  const valid = (world: World, ctx: SimContext, e: EntityId, target: EntityId): boolean => canInteract(ctx.services.targets, seekerFor(world, e), target, ENEMY);

  const acquire = (world: World, ctx: SimContext, e: EntityId, range: number): EntityId | null => {
    const p = world.getOrThrow(e, Position);
    seekerFor(world, e);
    circle.x = p.x;
    circle.y = p.y;
    circle.r = range + world.getOrThrow(e, Collider).radius;
    return selectTargets(ctx.services.targets, query, found) > 0 ? found[0]! : null;
  };

  return {
    name: 'AutoAttackSystem',
    phase: 'combat',
    run(world, ctx) {
      const tick = ctx.tick;
      const anyForced = world.query(ForcedMotion).entities.length > 0;
      for (const e of world.query(AutoAttack, AttackState, Position).entities) {
        const s = world.getOrThrow(e, AttackState);
        if (!isActive(world, e)) continue;
        if (anyForced && world.has(e, ForcedMotion)) {
          // Swings are suspended during forced motion; the target and orders are kept for after it.
          if (s.phase === 'windup') {
            s.phase = 'idle';
            clearAttackAction(world, e);
          }
          continue;
        }
        if (s.phase === 'recovery' && tick >= s.phaseEndsAt) s.phase = 'idle';
        if (s.target !== null && !valid(world, ctx, e, s.target)) {
          s.target = null;
          s.chase = false;
          s.auto = false;
          if (s.phase === 'windup') {
            s.phase = 'idle';
            clearAttackAction(world, e);
          }
        }
        const range = ctx.services.stats.get(e, 'attackRange');
        const motion = world.get(e, Motion);

        if (s.target === null && s.moveTo) {
          const t = acquire(world, ctx, e, range);
          if (t !== null) {
            s.target = t;
            s.chase = true;
            s.auto = false;
            stopMoving(world, e);
          } else if (motion && motion.goal === null) {
            const p = world.getOrThrow(e, Position);
            if (Math.hypot(s.moveTo.x - p.x, s.moveTo.y - p.y) <= ATTACK_MOVE_ARRIVE || !issueMoveTo(world, ctx, e, s.moveTo.x, s.moveTo.y)) s.moveTo = null;
          }
        } else if (s.target === null && motion && motion.goal === null) {
          s.target = acquire(world, ctx, e, range);
          s.chase = false;
          s.auto = s.target !== null;
        }
        if (s.target === null) continue;

        if (gap(world, e, s.target) > range) {
          if (s.phase === 'windup') {
            s.phase = 'idle';
            clearAttackAction(world, e);
          }
          if (s.auto) {
            // An auto-acquired target walked away: drop it and pick whoever is in range now (next tick).
            s.target = null;
            s.auto = false;
            continue;
          }
          const goal = motion?.goal;
          if (s.chase && !(goal?.kind === 'follow' && goal.target === s.target)) issueFollow(world, ctx, e, s.target, range * CHASE_RANGE_FRAC);
          continue;
        }
        if (s.chase && motion?.goal) stopMoving(world, e);

        const period = TICK_RATE / Math.max(1e-6, ctx.services.stats.get(e, 'attackSpeed'));
        if (s.phase === 'idle' && tick >= s.readyAt) {
          // Chain from readyAt when it is less than a tick old (keeps the cadence exact); otherwise start now.
          s.swingStart = tick - s.readyAt < 1 ? s.readyAt : tick;
          s.phase = 'windup';
          s.phaseEndsAt = s.swingStart + period * world.getOrThrow(e, AutoAttack).windupFrac;
          s.swingStyle = attackStyleOf(world, ctx, e);
          setAttackAction(world, e, tick, s.swingStart, s.phaseEndsAt, s.swingStyle);
          const p = world.getOrThrow(e, Position);
          const tp = world.getOrThrow(s.target, Position);
          const facing = world.get(e, Facing);
          if (facing && (tp.x !== p.x || tp.y !== p.y)) facing.angle = Math.atan2(tp.y - p.y, tp.x - p.x);
          ctx.events.emit({ type: 'attackStarted', unit: e, target: s.target });
        }
        if (s.phase === 'windup') {
          // The style changed mid-windup (E's Flay): show the swing again, same timing, new style (also on the hit
          // tick, before the hit below consumes it). Only a style change re-asserts, so a cast of another kind keeps
          // its view. The writer keeps a same-tick cast and `swingStyle` advances only when it wrote, so the change
          // is then taken up on the next combat phase.
          const style = attackStyleOf(world, ctx, e);
          if (style !== s.swingStyle && setAttackAction(world, e, tick, s.swingStart, s.phaseEndsAt, style)) s.swingStyle = style;
        }
        if (s.phase === 'windup' && tick >= s.phaseEndsAt) {
          const level = unitLevel(world, ctx.services.progress, e);
          ctx.services.effects.enqueue(
            MELEE_HIT,
            createEffectContext(world, ctx.services.stats, e, { kind: 'attack', id: 'melee' }, level, { target: s.target }),
          );
          s.phase = 'recovery';
          s.phaseEndsAt = s.swingStart + period;
          s.readyAt = s.phaseEndsAt;
        }
      }
    },
  };
}

