import type { World } from '../../../ecs';
import type { System } from '../../context';
import { Collider, Facing, Motion, Position, Zone } from '../../components/core';
import { createStepResult, integrateStep, type MovementEnv } from '../kernel';
import { createWorldEnv } from '../kernel/worldEnv';

/** Moves each unit by its velocity via the kernel (slide or stay, never push); applies facing. */
export function createIntegrateSystem(): System {
  const step = createStepResult();
  let env: MovementEnv | null = null;
  let envWorld: World | null = null;
  return {
    name: 'IntegrateSystem',
    phase: 'movement',
    run(world, ctx) {
      if (envWorld !== world || !env) {
        env = createWorldEnv(world, ctx.services);
        envWorld = world;
      }
      for (const e of world.query(Motion, Position, Collider, Zone).entities) {
        const m = world.getOrThrow(e, Motion);
        if (m.vx === 0 && m.vy === 0) continue;
        const p = world.getOrThrow(e, Position);
        integrateStep(env, e, world.getOrThrow(e, Zone).zone, world.getOrThrow(e, Collider).radius, p, m.vx, m.vy, ctx.dt, step);
        p.x = step.x;
        p.y = step.y;
        if (step.faced) {
          const f = world.get(e, Facing);
          if (f) f.angle = step.facing;
        }
      }
    },
  };
}
