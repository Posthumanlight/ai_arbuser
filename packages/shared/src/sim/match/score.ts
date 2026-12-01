import { defineComponent } from '../../ecs';

/** A hero's own contribution (the MVP breakdown): raw damage to enemies, kill points, total points. */
export const Score = defineComponent<{ damage: number; kills: number; total: number }>('score', {
  sync: { fields: { damage: 'u32', kills: 'u32', total: 'u32' } },
});

/**
 * A team's score (match-flow.md#score), on the team entity. `total` = Σ its heroes' totals + rounds + bosses.
 * `place` is the final placing (0 until the match ends).
 */
export const TeamScore = defineComponent<{ damage: number; kills: number; rounds: number; bosses: number; total: number; lastClearAt: number; place: number }>(
  'teamScore',
  { sync: { fields: { damage: 'u32', kills: 'u32', rounds: 'u32', bosses: 'u32', total: 'u32', place: 'u8' } } },
);

export const emptyTeamScore = () => ({ damage: 0, kills: 0, rounds: 0, bosses: 0, total: 0, lastClearAt: 0, place: 0 });
