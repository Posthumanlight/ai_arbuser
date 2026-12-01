import type { System } from '../context';
import { Health } from '../components/core';

/** Phase `stats`, after recompute: hp and the hero resource (if any) regenerate per second, never above their max. */
export function createRegenSystem(): System {
  return {
    name: 'RegenSystem',
    phase: 'stats',
    run(world, ctx) {
      const stats = ctx.services.stats;
      for (const e of world.query(Health).entities) {
        const h = world.getOrThrow(e, Health);
        const max = stats.get(e, 'maxHp');
        if (h.hp < max) h.hp = Math.min(max, h.hp + stats.get(e, 'hpRegen') * ctx.dt);
      }
      ctx.services.resources.regen(ctx.dt);
    },
  };
}
