import { defineComponent } from '../../ecs';

/** One team's XP and level, on that team's entity (progression.md, ADR 0013). Synced to every client. */
export const TeamProgress = defineComponent<{ team: string; xp: number; level: number; xpToNext: number }>('teamProgress', {
  sync: { fields: { team: 'str', xp: 'u32', level: 'u32', xpToNext: 'u32' } },
});
