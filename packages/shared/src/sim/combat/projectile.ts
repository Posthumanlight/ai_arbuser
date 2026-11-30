import { defineComponent, type EntityId, type World } from '../../ecs';
import { Collider, Facing, Position, Visual, Zone } from '../components/core';
import type { SimServices, System } from '../context';
import type { EffectContext } from '../effects/context';
import { scalarIn } from '../effects/handlers';
import type { EffectDef, SpawnProjectileEffect } from '../effects/types';
import { firstOnRay, type RayHit, type RayQuery } from '../targeting/firstOnRay';
import type { ZoneId } from '../../data/maps/types';
import type { TeamId } from '../components/core';
import type { TargetFilter } from '../targeting/types';

/** A straight skillshot in flight. It is never a unit: no Collider, Motion or UnitKind. */
export interface ProjectileData {
  /** The firing context (snapshotted source stats); the hit runs `onHit` with it and the hit unit as target. */
  readonly ctx: EffectContext;
  readonly filter: TargetFilter;
  readonly dirX: number;
  readonly dirY: number;
  readonly speed: number;
  readonly radius: number;
  travelled: number;
  readonly maxDistance: number;
  readonly onHit: readonly EffectDef[];
}

export const Projectile = defineComponent<ProjectileData>('projectile');
/** Synced render data for projectiles (position, facing and visual come from their own components). */
export const ProjectileView = defineComponent<{ radius: number }>('projectileView', { sync: { fields: { radius: 'f32' } } });

/**
 * Effect `spawnProjectile`: starts just outside the source's body along `ctx.dir` and flies up to the
 * evaluated `range`. Skipped when the source has no position (it left the world).
 */
export function spawnProjectile(world: World, ctx: EffectContext, def: SpawnProjectileEffect): EntityId | null {
  const p = world.get(ctx.source, Position);
  if (!p) return null;
  const dx = ctx.dir?.x ?? 1;
  const dy = ctx.dir?.y ?? 0;
  const len = Math.hypot(dx, dy);
  const dirX = len > 0 ? dx / len : 1;
  const dirY = len > 0 ? dy / len : 0;
  const offset = (world.get(ctx.source, Collider)?.radius ?? 0) + def.radius;
  const e = world.create();
  world.add(e, Position, { x: p.x + dirX * offset, y: p.y + dirY * offset });
  world.add(e, Facing, { angle: Math.atan2(dirY, dirX) });
  world.add(e, Zone, { zone: ctx.zone });
  world.add(e, Visual, { visualId: def.visual });
  world.add(e, ProjectileView, { radius: def.radius });
  world.add(e, Projectile, {
    ctx,
    filter: def.filter,
    dirX,
    dirY,
    speed: def.speed,
    radius: def.radius,
    travelled: 0,
    maxDistance: scalarIn(ctx, def.range),
    onHit: def.onHit,
  });
  return e;
}

/**
 * Phase `combat`: each projectile sweeps its step for the first unit it may hit (`firstOnRay`, so a fast
 * bolt cannot tunnel through a body between ticks). A hit enqueues `onHit` with that unit as the target;
 * a pillar, the zone edge or the end of the range removes it.
 */
export function createProjectileSystem(): System {
  const hit: RayHit = { target: null, distance: 0, blocked: false };
  const done: EntityId[] = [];
  // Scratch ray, refilled per projectile (no allocation per projectile per tick).
  const seeker: { self: EntityId | null; team: TeamId; zone: ZoneId } = { self: null, team: 'heroes', zone: 'arena' };
  const ray: { -readonly [K in keyof RayQuery]: RayQuery[K] } = { seeker, filter: { team: 'enemy' }, x: 0, y: 0, dirX: 1, dirY: 0, length: 0, radius: 0 };
  return {
    name: 'ProjectileSystem',
    phase: 'combat',
    run(world, ctx) {
      const services: SimServices = ctx.services;
      done.length = 0;
      for (const e of world.query(Projectile, Position).entities) {
        const pr = world.getOrThrow(e, Projectile);
        const p = world.getOrThrow(e, Position);
        const step = Math.min(pr.speed * ctx.dt, pr.maxDistance - pr.travelled);
        seeker.self = pr.ctx.source;
        seeker.team = pr.ctx.team;
        seeker.zone = pr.ctx.zone;
        ray.filter = pr.filter;
        ray.x = p.x;
        ray.y = p.y;
        ray.dirX = pr.dirX;
        ray.dirY = pr.dirY;
        ray.length = step;
        ray.radius = pr.radius;
        firstOnRay(services.targets, ray, hit);
        if (hit.target !== null) {
          const onHit: EffectContext = { ...pr.ctx, target: hit.target, depth: pr.ctx.depth + 1 };
          for (const eff of pr.onHit) services.effects.enqueue(eff, onHit);
          done.push(e);
          continue;
        }
        p.x += pr.dirX * hit.distance;
        p.y += pr.dirY * hit.distance;
        pr.travelled += hit.distance;
        if (hit.blocked || pr.travelled >= pr.maxDistance - 1e-9) done.push(e);
      }
      for (const e of done) world.destroy(e);
    },
  };
}
