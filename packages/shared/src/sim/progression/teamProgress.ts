import { defineComponent } from '../../ecs';

/** Shared team XP and level, on the singleton match entity (progression.md). Synced to every client. */
export const TeamProgress = defineComponent<{ xp: number; level: number; xpToNext: number }>('teamProgress', {
  sync: { fields: { xp: 'u32', level: 'u32', xpToNext: 'u32' } },
});
