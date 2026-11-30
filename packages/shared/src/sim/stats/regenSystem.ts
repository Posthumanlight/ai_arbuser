import type { System } from '../context';
import { Health, Mana } from '../components/core';

/** Phase `stats`, after recompute: hp/mp regenerate per second, never above their max. */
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
      for (const e of world.query(Mana).entities) {
        const m = world.getOrThrow(e, Mana);
        const max = stats.get(e, 'maxMana');
        if (m.mp < max) m.mp = Math.min(max, m.mp + stats.get(e, 'manaRegen') * ctx.dt);
      }
    },
  };
}
